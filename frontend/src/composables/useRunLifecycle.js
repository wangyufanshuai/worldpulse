import { getCurrentScope, onScopeDispose, ref } from 'vue'
import { requestErrorMessage } from './requestError'
import {
  cancelLifecycleRun,
  createLifecycleRun,
  getLifecycleAudit,
  getLifecycleEvents,
  getLifecycleRun,
  lifecycleEventStreamUrl,
  pauseLifecycleRun,
  resumeLifecycleRun,
  retryLifecycleRun,
} from '../api'

const TERMINAL = new Set(['completed', 'cancelled', 'failed'])

export function mergeLifecycleEvents(current = [], nextEvents = []) {
  const bySeq = new Map(current.map((event) => [Number(event.seq), event]))
  nextEvents.forEach((event) => bySeq.set(Number(event.seq), event))
  return [...bySeq.values()].sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0))
}

export function useRunLifecycle(projectId) {
  const activeRun = ref(null)
  const events = ref([])
  const audit = ref(null)
  const loading = ref(false)
  const error = ref('')
  let eventSource = null
  let pollTimer = null
  let generation = 0
  let inFlight = null
  let disposed = false

  const projectIdValue = () => (typeof projectId === 'function' ? projectId() : projectId)

  function lastSeq() {
    return events.value.reduce((max, event) => Math.max(max, Number(event.seq || 0)), 0)
  }

  function mergeEvents(nextEvents = []) {
    events.value = mergeLifecycleEvents(events.value, nextEvents)
  }

  function refresh(runId = activeRun.value?.run_id) {
    if (!runId || disposed) return Promise.resolve(null)
    if (inFlight?.runId === runId && inFlight.generation === generation) return inFlight.promise
    const version = generation
    const sameRun = activeRun.value?.run_id === runId
    const request = { runId, generation: version, promise: null }
    request.promise = Promise.all([
      getLifecycleRun(runId), getLifecycleEvents(runId, sameRun ? lastSeq() : 0), getLifecycleAudit(runId),
    ]).then(([run, nextEvents, nextAudit]) => {
      if (disposed || version !== generation || inFlight !== request) return null
      if (activeRun.value?.run_id !== runId) events.value = []
      activeRun.value = run
      mergeEvents(nextEvents)
      audit.value = nextAudit
      error.value = ''
      return run
    }).finally(() => { if (inFlight === request) inFlight = null })
    inFlight = request
    return request.promise
  }

  function stop() {
    generation += 1
    inFlight = null
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }
    if (pollTimer) {
      window.clearInterval(pollTimer)
      pollTimer = null
    }
  }

  function startPolling(runId) {
    if (typeof window === 'undefined' || disposed) return
    const version = generation
    if (pollTimer) window.clearInterval(pollTimer)
    pollTimer = window.setInterval(async () => {
      try {
        const run = await refresh(runId)
        if (version === generation && run && TERMINAL.has(run.status)) stop()
      } catch (err) {
        if (version === generation) error.value = requestErrorMessage(err, '运行状态暂未刷新，将自动重试；此提示不代表任务失败。')
      }
    }, 1400)
  }

  function subscribe(runId) {
    stop()
    if (disposed || !runId) return
    if (activeRun.value?.run_id !== runId) {
      activeRun.value = null
      events.value = []
      audit.value = null
    }
    const version = generation
    const current = () => !disposed && version === generation
    if (!runId || typeof window === 'undefined' || !window.EventSource) {
      if (runId) startPolling(runId)
      return
    }
    eventSource = new window.EventSource(lifecycleEventStreamUrl(runId, lastSeq()))
    eventSource.onmessage = (message) => {
      if (!current() || !message.data) return
      try {
        mergeEvents([JSON.parse(message.data)])
      } catch {
        // ignore malformed keepalive/event payloads
      }
    }
    ;['WORKER', 'ENGINE', 'AGENT', 'CONSISTENCY', 'SNAPSHOT'].forEach((type) => {
      eventSource.addEventListener(type, (message) => {
        if (!current()) return
        try {
          mergeEvents([JSON.parse(message.data)])
        } catch {
          // ignore malformed event payloads
        }
      })
    })
    eventSource.onerror = () => {
      if (!current()) return
      if (eventSource) eventSource.close()
      eventSource = null
      startPolling(runId)
    }
    startPolling(runId)
  }

  async function create(payload) {
    if (loading.value || disposed) return null
    stop()
    const version = generation
    loading.value = true
    error.value = ''
    try {
      const run = await createLifecycleRun(projectIdValue(), payload)
      if (disposed || version !== generation) return null
      activeRun.value = run
      events.value = []
      audit.value = null
      // Once accepted, a failed history read must not suggest resubmitting POST.
      try { await refresh(run.run_id) }
      catch { if (version === generation) error.value = '任务已创建；状态暂未同步，将自动重试。请勿重复提交。' }
      if (version === generation && !disposed && !TERMINAL.has(activeRun.value?.status)) subscribe(run.run_id)
      return run
    } catch (err) {
      if (version === generation) error.value = requestErrorMessage(err, '任务请求未完成，请先确认运行状态再重试。')
      throw err
    } finally {
      loading.value = false
    }
  }

  async function control(action) {
    if (!activeRun.value?.run_id || loading.value || disposed) return null
    const runId = activeRun.value.run_id
    const fn = { pause: pauseLifecycleRun, resume: resumeLifecycleRun, cancel: cancelLifecycleRun, retry: retryLifecycleRun }[action]
    if (!fn) return null
    stop()
    const version = generation
    loading.value = true
    error.value = ''
    try {
      const response = await fn(runId)
      if (version !== generation || disposed) return null
      activeRun.value = response.run
      if (response.run.run_id !== runId) events.value = []
      mergeEvents(response.events || [])
      audit.value = null
      try {
        const nextAudit = await getLifecycleAudit(response.run.run_id)
        if (version === generation) audit.value = nextAudit
      } catch {
        if (version === generation) error.value = '运行操作已受理，审计信息暂未同步。'
      }
      return response.run
    } catch (err) {
      if (version === generation) error.value = requestErrorMessage(err, '运行操作未完成，请检查当前状态后重试。')
      throw err
    } finally {
      loading.value = false
      if (!disposed && version === generation && activeRun.value && !TERMINAL.has(activeRun.value.status)) subscribe(activeRun.value.run_id)
    }
  }

  if (getCurrentScope()) onScopeDispose(() => { disposed = true; stop() })

  return {
    activeRun,
    audit,
    cancel: () => control('cancel'),
    create,
    error,
    events,
    loading,
    pause: () => control('pause'),
    refresh,
    resume: () => control('resume'),
    retry: () => control('retry'),
    stop,
    subscribe,
  }
}
