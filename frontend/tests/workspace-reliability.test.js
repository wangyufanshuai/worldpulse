import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useWorkspaceRunController } from '../src/composables/useWorkspaceRunController'
import { useWarRoomArtifacts } from '../src/composables/useWarRoomArtifacts'
import { useRunLifecycle } from '../src/composables/useRunLifecycle'
import { useWarRoomReplayControls } from '../src/composables/useWarRoomReplayControls'
import { researchWorkspaceClient } from '../src/api/researchWorkspaceClient'
import * as api from '../src/api'

vi.mock('../src/api/researchWorkspaceClient', () => ({ researchWorkspaceClient: { getProject: vi.fn(), getProjectRun: vi.fn(), runProject: vi.fn(), chatWithProject: vi.fn() } }))
vi.mock('../src/api', () => ({
  cancelLifecycleRun: vi.fn(), createLifecycleRun: vi.fn(), getLifecycleAudit: vi.fn(), getLifecycleEvents: vi.fn(),
  getLifecycleRun: vi.fn(), lifecycleEventStreamUrl: vi.fn(() => '/events'), pauseLifecycleRun: vi.fn(), resumeLifecycleRun: vi.fn(), retryLifecycleRun: vi.fn(),
}))

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function savedRun(id) { return { project: { project_id: 'project-1' }, latest_run: { run_id: id } } }
const scopes = []
function scoped(factory) {
  const scope = effectScope()
  scopes.push(scope)
  return { value: scope.run(factory), scope }
}
function workspace() {
  const ctx = {
    projectId: () => 'project-1', detail: ref(null), selectedRunId: ref(''), workspaceState: ref(null), isWarRoom: ref(true),
    warRoomData: { loadWorkspace: vi.fn(async () => ({})), loadPresets: vi.fn(async () => ({})) }, presets: ref({}),
    scenarioDraft: { target_countries: [], target_chains: [] }, activeSection: ref('overview'), negotiation: { load: vi.fn() },
    auth: { permissions: ref({ canRun: true }) }, running: ref(false), chatting: ref(false), message: ref(''),
    runLifecycle: { create: vi.fn() }, lifecycleEngineMode: ref('deterministic'), scenarioPayload: vi.fn(() => ({})), runMode: ref('fast'),
  }
  for (const name of ['syncScenarioDraft', 'prepareCompareDefaults', 'loadRunDiff', 'loadTrustSummary', 'loadEvidenceSummary', 'loadIngestionGovernance', 'loadContinuousIntelligence', 'loadScenarioCompiler', 'loadOperationsCenter', 'loadEvaluationCenter', 'renderGraph', 'resetReplayArtifacts', 'showToast']) ctx[name] = vi.fn()
  return { ctx, ...scoped(() => useWorkspaceRunController(ctx)) }
}
function artifacts() {
  const ctx = {
    detail: ref(savedRun('run-2')), isWarRoom: ref(true), runVersions: ref([{ run_id: 'run-2' }, { run_id: 'run-1' }]), selectedRunId: ref('run-2'),
    warRoomData: { compareRuns: vi.fn(), exportReplayPack: vi.fn() }, dataJsonPreview: ref('{}'),
  }
  const result = scoped(() => useWarRoomArtifacts(ctx))
  result.value.prepareCompareDefaults()
  return { ctx, ...result }
}

beforeEach(() => { vi.resetAllMocks() })
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('recoverable workspace loading', () => {
  it('turns a failed initial load into a retryable error without a rejected UI handler', async () => {
    const { ctx, value } = workspace()
    researchWorkspaceClient.getProject.mockRejectedValueOnce({ response: { status: 503 } }).mockResolvedValueOnce(savedRun('run-1'))
    expect(await value.load()).toBe(false)
    expect(value.workspaceLoading.value).toBe(false)
    expect(value.loadError.value).toContain('服务暂时不可用')
    expect(ctx.detail.value).toBeNull()
    expect(await value.load()).toBe(true)
    expect(value.loadError.value).toBe('')
    expect(ctx.detail.value.latest_run.run_id).toBe('run-1')
  })

  it('does not let an older selection overwrite a newer run', async () => {
    const { ctx, value } = workspace()
    const first = deferred(), second = deferred()
    researchWorkspaceClient.getProjectRun.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const a = value.load('run-a'), b = value.load('run-b')
    second.resolve(savedRun('run-b'))
    expect(await b).toBe(true)
    first.resolve(savedRun('run-a'))
    expect(await a).toBe(false)
    expect(ctx.selectedRunId.value).toBe('run-b')
    expect(ctx.warRoomData.loadWorkspace).toHaveBeenCalledTimes(1)
  })

  it('keeps the previous selection identity when a historical request fails', async () => {
    const { ctx, value } = workspace()
    ctx.detail.value = savedRun('stored-run')
    ctx.selectedRunId.value = 'unavailable-run'
    researchWorkspaceClient.getProjectRun.mockRejectedValue({ response: { status: 404 } })
    await value.load('unavailable-run')
    expect(ctx.selectedRunId.value).toBe('stored-run')
    expect(ctx.detail.value.latest_run.run_id).toBe('stored-run')
    researchWorkspaceClient.getProjectRun.mockResolvedValueOnce(savedRun('unavailable-run'))
    await value.retryLoad()
    expect(researchWorkspaceClient.getProjectRun).toHaveBeenLastCalledWith('project-1', 'unavailable-run')
    expect(ctx.selectedRunId.value).toBe('unavailable-run')
  })

  it('retains the saved snapshot when the workspace extension fails', async () => {
    const { ctx, value } = workspace()
    researchWorkspaceClient.getProject.mockResolvedValue(savedRun('run-1'))
    ctx.warRoomData.loadWorkspace.mockRejectedValue(new Error('offline'))
    await value.load()
    expect(ctx.detail.value.latest_run.run_id).toBe('run-1')
    expect(ctx.workspaceState.value).toBeNull()
    expect(value.supplementaryError.value).toContain('仅展示已保存')
  })

  it('loads independent panels concurrently but waits for organization context', async () => {
    const { ctx, value } = workspace()
    researchWorkspaceClient.getProject.mockResolvedValue(savedRun('run-1'))
    const ingestion = deferred(), trust = deferred()
    ctx.loadIngestionGovernance.mockReturnValue(ingestion.promise)
    ctx.loadTrustSummary.mockReturnValue(trust.promise)
    const loading = value.load()
    await vi.waitFor(() => expect(ctx.loadEvidenceSummary).toHaveBeenCalled())
    expect(value.workspaceLoading.value).toBe(false)
    expect(ctx.loadContinuousIntelligence).not.toHaveBeenCalled()
    ingestion.resolve()
    await vi.waitFor(() => expect(ctx.loadContinuousIntelligence).toHaveBeenCalled())
    trust.reject(new Error('panel unavailable'))
    expect(await loading).toBe(true)
    expect(value.supplementaryError.value).toContain('部分辅助面板')
  })

  it('ignores a response after the project scope is disposed', async () => {
    const { ctx, value, scope } = workspace()
    const pending = deferred()
    researchWorkspaceClient.getProject.mockReturnValue(pending.promise)
    const loading = value.load()
    scope.stop()
    pending.resolve(savedRun('old-project-run'))
    expect(await loading).toBe(false)
    expect(ctx.detail.value).toBeNull()
    expect(ctx.loadTrustSummary).not.toHaveBeenCalled()
  })

  it('prevents duplicate run submissions and exposes errors', async () => {
    const { ctx, value } = workspace()
    const pending = deferred()
    ctx.runLifecycle.create.mockReturnValue(pending.promise)
    const running = value.run()
    await value.run()
    expect(ctx.runLifecycle.create).toHaveBeenCalledTimes(1)
    pending.reject(new Error('failed'))
    await running
    expect(value.actionError.value).toContain('检查运行状态')
    expect(ctx.running.value).toBe(false)
  })

  it('rejects empty chat and preserves drafts after a failure', async () => {
    const { ctx, value } = workspace()
    ctx.message.value = '  '
    await value.send()
    expect(researchWorkspaceClient.chatWithProject).not.toHaveBeenCalled()
    ctx.message.value = ' keep my question '
    researchWorkspaceClient.chatWithProject.mockRejectedValue(new Error('offline'))
    await value.send()
    expect(ctx.message.value).toBe(' keep my question ')
    expect(value.actionError.value).toContain('保留输入')
  })

  it('does not queue another task while the current run is still running', async () => {
    const { ctx, value } = workspace()
    ctx.runLifecycle.activeRun = ref({ status: 'queued' })
    await value.run()
    expect(ctx.runLifecycle.create).not.toHaveBeenCalled()
  })
})

describe('run-bound comparison and replay artifacts', () => {
  it('discards an obsolete comparison response', async () => {
    const { ctx, value } = artifacts()
    const pending = deferred()
    ctx.warRoomData.compareRuns.mockReturnValue(pending.promise)
    const loading = value.loadRunDiff()
    value.compareTargetRunId.value = 'run-3'
    pending.resolve({ changed_metrics: { war_room: { global_risk_delta: 10 } } })
    await loading
    expect(value.warRoomDiff.value).toBeNull()
    expect(value.runDiffLoading.value).toBe(false)
  })

  it('discards exports when the selected run changes, including pending exports', async () => {
    const { ctx, value } = artifacts()
    const pending = deferred()
    ctx.warRoomData.exportReplayPack.mockReturnValue(pending.promise)
    const exporting = value.exportReplayPack()
    ctx.selectedRunId.value = 'run-3'
    pending.resolve({ run_id: 'run-2', markdown: '# old run' })
    await exporting
    expect(value.replayPack.value).toBeNull()
    expect(value.replayPreviewOpen.value).toBe(false)
    expect(value.replayPackLoading.value).toBe(false)
  })

  it('supports explicit retries without hiding errors or duplicating exports', async () => {
    const { ctx, value } = artifacts()
    ctx.warRoomData.exportReplayPack.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ run_id: 'run-2' })
    await value.exportReplayPack()
    expect(value.replayPackError.value).toContain('生成失败')
    await value.exportReplayPack()
    expect(value.replayPackError.value).toBe('')
    expect(value.replayPack.value.run_id).toBe('run-2')
    const pending = deferred()
    ctx.warRoomData.exportReplayPack.mockReturnValue(pending.promise)
    const exportAgain = value.exportReplayPack()
    await value.exportReplayPack()
    expect(ctx.warRoomData.exportReplayPack).toHaveBeenCalledTimes(3)
    pending.resolve({ run_id: 'run-2' })
    await exportAgain
  })

  it('clears the old difference on failure and never exports a difference still loading', async () => {
    const { ctx, value } = artifacts()
    const pending = deferred()
    ctx.warRoomData.compareRuns.mockReturnValue(pending.promise)
    const comparing = value.loadRunDiff()
    await value.exportReplayPack()
    expect(ctx.warRoomData.exportReplayPack).not.toHaveBeenCalled()
    pending.reject(new Error('failed'))
    await comparing
    expect(value.runDiffError.value).toContain('请重试')
    expect(value.warRoomDiff.value).toBeNull()
  })
})

describe('lifecycle request and subscription ownership', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('window', { setInterval, clearInterval })
    api.getLifecycleEvents.mockResolvedValue([])
    api.getLifecycleAudit.mockResolvedValue({})
  })

  it('coalesces overlapping refreshes and discards data after stop', async () => {
    const { value } = scoped(() => useRunLifecycle('project'))
    const pending = deferred()
    api.getLifecycleRun.mockReturnValue(pending.promise)
    const first = value.refresh('old-run'), second = value.refresh('old-run')
    expect(first).toBe(second)
    expect(api.getLifecycleRun).toHaveBeenCalledTimes(1)
    value.stop()
    pending.resolve({ run_id: 'old-run', status: 'running' })
    expect(await first).toBeNull()
    expect(value.activeRun.value).toBeNull()
  })

  it('does not merge sequence numbers from different runs', async () => {
    const { value } = scoped(() => useRunLifecycle('project'))
    value.activeRun.value = { run_id: 'old' }
    value.events.value = [{ seq: 80, title: 'old-run-event' }]
    api.getLifecycleRun.mockResolvedValue({ run_id: 'new', status: 'running' })
    api.getLifecycleEvents.mockResolvedValue([{ seq: 1, title: 'new-run-event' }])
    await value.refresh('new')
    expect(api.getLifecycleEvents).toHaveBeenCalledWith('new', 0)
    expect(value.events.value).toEqual([{ seq: 1, title: 'new-run-event' }])
  })

  it('has no overlapping poll requests and stops after completion', async () => {
    const { value } = scoped(() => useRunLifecycle('project'))
    const pending = deferred()
    api.getLifecycleRun.mockReturnValue(pending.promise)
    value.subscribe('run')
    await vi.advanceTimersByTimeAsync(5600)
    expect(api.getLifecycleRun).toHaveBeenCalledTimes(1)
    pending.resolve({ run_id: 'run', status: 'completed' })
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not present an accepted POST as failed when initial history is unavailable', async () => {
    const { value } = scoped(() => useRunLifecycle('project'))
    api.createLifecycleRun.mockResolvedValue({ run_id: 'accepted', status: 'queued' })
    api.getLifecycleRun.mockRejectedValue(new Error('temporary history failure'))
    const created = await value.create({})
    expect(created.run_id).toBe('accepted')
    expect(value.activeRun.value.run_id).toBe('accepted')
    expect(value.error.value).toContain('任务已创建')
    expect(vi.getTimerCount()).toBe(1)
  })

  it('serializes controls and cleans up terminal subscriptions immediately', async () => {
    const { value } = scoped(() => useRunLifecycle('project'))
    value.activeRun.value = { run_id: 'run', status: 'running' }
    value.subscribe('run')
    const pending = deferred()
    api.cancelLifecycleRun.mockReturnValue(pending.promise)
    const cancel = value.cancel()
    await value.cancel()
    expect(api.cancelLifecycleRun).toHaveBeenCalledTimes(1)
    pending.resolve({ run: { run_id: 'run', status: 'cancelled' }, events: [] })
    await cancel
    expect(value.loading.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cannot resurrect a subscription after scope disposal', async () => {
    const { value, scope } = scoped(() => useRunLifecycle('project'))
    const pending = deferred()
    api.createLifecycleRun.mockReturnValue(pending.promise)
    const creating = value.create({})
    scope.stop()
    pending.resolve({ run_id: 'late', status: 'queued' })
    expect(await creating).toBeNull()
    expect(value.activeRun.value).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('replay timeline ownership', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { setInterval, clearInterval }) })
  it('reports the actual selected tick and resets when an equal-length timeline changes', () => {
    const timelineEvents = ref([{ day: 0 }, { day: 7 }])
    const selectedMapEntity = ref(null), showToast = vi.fn()
    const { value, scope } = scoped(() => useWarRoomReplayControls({ timelineEvents, selectedMapEntity, showToast }))
    value.selectReplayDay(5)
    expect(showToast).toHaveBeenCalledWith('已切换到 D+7 阶段')
    value.toggleReplay()
    expect(vi.getTimerCount()).toBe(1)
    timelineEvents.value = [{ day: 0 }, { day: 30 }]
    expect(value.activeReplayDay.value).toBe(0)
    expect(value.replayPlaying.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    value.toggleReplay()
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not start an empty replay or claim that an empty day was selected', () => {
    const showToast = vi.fn()
    const { value } = scoped(() => useWarRoomReplayControls({ timelineEvents: ref([]), selectedMapEntity: ref(null), showToast }))
    value.toggleReplay()
    value.selectReplayDay(3)
    expect(value.replayPlaying.value).toBe(false)
    expect(showToast).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})
