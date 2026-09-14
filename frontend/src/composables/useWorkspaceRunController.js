import { getCurrentScope, nextTick, onScopeDispose, ref } from 'vue'
import { researchWorkspaceClient } from '../api/researchWorkspaceClient'
import { requestErrorMessage } from './requestError'

export function useWorkspaceRunController(ctx) {
  const workspaceLoading = ref(false)
  const loadError = ref('')
  const supplementaryError = ref('')
  const actionError = ref('')
  let loadVersion = 0
  let requestedRunId = ''
  let disposed = false
  if (getCurrentScope()) onScopeDispose(() => { disposed = true; loadVersion += 1 })

  async function loadWorkspaceState(runId = ctx.selectedRunId.value) {
    if (!ctx.isWarRoom.value) {
      ctx.workspaceState.value = null
      return
    }
    const version = loadVersion
    const project = ctx.projectId()
    try {
      const state = await ctx.warRoomData.loadWorkspace(runId)
      if (!disposed && version === loadVersion && project === ctx.projectId()) ctx.workspaceState.value = state
    } catch {
      if (!disposed && version === loadVersion && project === ctx.projectId()) {
        ctx.workspaceState.value = null
        supplementaryError.value = '工作台扩展数据暂未加载，当前仅展示已保存的运行快照。'
      }
    }
  }
  async function loadPresets() {
    if (!ctx.isWarRoom.value || ctx.presets.value) return
    const version = loadVersion
    try {
      const presets = await ctx.warRoomData.loadPresets()
      if (disposed || version !== loadVersion) return
      ctx.presets.value = presets
      if (!ctx.scenarioDraft.target_countries.length || !ctx.scenarioDraft.target_chains.length) {
        const scenario = ctx.presets.value.scenarios?.find(item => item.key === ctx.scenarioDraft.scenario_key)
        if (scenario) {
          ctx.scenarioDraft.target_countries = [...(scenario.target_countries || [])]
          ctx.scenarioDraft.target_chains = [...(scenario.target_chains || [])]
        }
      }
    } catch { if (!disposed && version === loadVersion) ctx.presets.value = null }
  }
  async function load(runId = ctx.selectedRunId.value) {
    if (disposed) return false
    requestedRunId = runId
    const version = ++loadVersion
    const project = ctx.projectId()
    const current = () => !disposed && version === loadVersion && project === ctx.projectId()
    workspaceLoading.value = true
    loadError.value = ''
    supplementaryError.value = ''
    try {
      const detail = runId
        ? await researchWorkspaceClient.getProjectRun(project, runId)
        : await researchWorkspaceClient.getProject(project)
      if (!current()) return false
      ctx.resetReplayArtifacts()
      ctx.workspaceState.value = null
      ctx.detail.value = detail
      ctx.selectedRunId.value = detail?.latest_run?.run_id || ''
      ctx.syncScenarioDraft()
      await Promise.all([loadWorkspaceState(ctx.selectedRunId.value), loadPresets()])
      if (!current()) return false
      ctx.prepareCompareDefaults()
      workspaceLoading.value = false
      await nextTick()
      if (!current()) return false
      ctx.renderGraph()

      // Independent panels should not delay the saved research view. Ingestion
      // must resolve first for organization-scoped intelligence and evaluation.
      const loaders = [ctx.loadRunDiff, ctx.loadTrustSummary, ctx.loadEvidenceSummary, ctx.loadScenarioCompiler, ctx.loadOperationsCenter,
        async () => {
          await ctx.loadIngestionGovernance()
          if (current()) await Promise.all([ctx.loadContinuousIntelligence(), ctx.loadEvaluationCenter()])
        },
      ]
      if (!ctx.isWarRoom.value && ctx.loadGuidedGovernance) loaders.push(ctx.loadGuidedGovernance)
      if (ctx.activeSection.value === 'negotiation') loaders.push(() => ctx.negotiation.load())
      const results = await Promise.allSettled(loaders.map(loader => Promise.resolve().then(loader)))
      if (!current()) return false
      if (results.some(result => result.status === 'rejected')) supplementaryError.value = '部分辅助面板未能加载；已保存的研究内容仍可查看，可重试或进入对应模块查看详情。'
      return true
    } catch (error) {
      if (current()) {
        loadError.value = requestErrorMessage(error)
        // A failed historical selection must not relabel the still-visible run.
        ctx.selectedRunId.value = ctx.detail.value?.latest_run?.run_id || ''
      }
      return false
    } finally {
      if (current()) workspaceLoading.value = false
    }
  }
  async function run() {
    if (ctx.running.value || ctx.runLifecycle.loading?.value || workspaceLoading.value || disposed) return
    if (['queued', 'preparing', 'running', 'pausing', 'cancelling'].includes(ctx.runLifecycle.activeRun?.value?.status)) return
    if (!ctx.auth.permissions.value.canRun) return ctx.showToast('当前角色无运行权限')
    ctx.running.value = true
    actionError.value = ''
    try {
      if (ctx.isWarRoom.value) {
        const job = await ctx.runLifecycle.create({ engine_mode: ctx.lifecycleEngineMode.value, scenario: ctx.scenarioPayload(), seed: ctx.scenarioDraft.seed ?? 42 })
        if (job && !disposed) ctx.showToast('生命周期任务已排队；请启动或保持 worker 运行')
        return
      }
      const detail = await researchWorkspaceClient.runProject(ctx.projectId(), ctx.runMode.value)
      if (disposed) return
      ctx.detail.value = detail
      ctx.selectedRunId.value = ctx.detail.value?.latest_run?.run_id || ''
      await loadWorkspaceState(ctx.selectedRunId.value)
      ctx.resetReplayArtifacts()
      ctx.syncScenarioDraft()
      ctx.prepareCompareDefaults(true)
      await ctx.loadRunDiff()
      if (ctx.loadGuidedGovernance) await ctx.loadGuidedGovernance()
      await nextTick()
      ctx.renderGraph()
    } catch (error) {
      if (!disposed) actionError.value = requestErrorMessage(error, '运行请求未完成，请检查运行状态后再试，避免重复创建任务。')
    } finally { ctx.running.value = false }
  }
  async function send() {
    const message = ctx.message.value.trim()
    if (!message || ctx.chatting.value || disposed) return
    ctx.chatting.value = true
    actionError.value = ''
    try {
      await researchWorkspaceClient.chatWithProject(ctx.projectId(), message)
      if (disposed) return
      if (ctx.message.value.trim() === message) ctx.message.value = ''
      await load(ctx.selectedRunId.value)
    } catch (error) {
      if (!disposed) actionError.value = requestErrorMessage(error, '追问未完成，已保留输入内容；请确认服务状态后重试。')
    } finally { ctx.chatting.value = false }
  }
  return { load, retryLoad: () => load(requestedRunId), loadWorkspaceState, loadPresets, run, send, workspaceLoading, loadError, supplementaryError, actionError }
}
