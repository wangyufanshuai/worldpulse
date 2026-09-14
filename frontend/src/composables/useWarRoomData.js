import { compareProjectRuns, getWarRoomPresets, getWarRoomReplayPack, getWarRoomWorkspace, runProjectWarRoom } from '../api'

function shortRunId(runId) {
  const text = String(runId || '')
  return text ? text.replace(/^run_/, '#').slice(0, 13) : '--'
}

function maxValue(items, accessor) {
  const values = (items || []).map(accessor).map(Number).filter(Number.isFinite)
  return values.length ? Math.max(...values) : 0
}

function scenarioTitle(detail, warRoom) {
  return warRoom?.scenario?.name || detail?.project?.scenario_config?.name || detail?.project?.title || 'War Room 场景'
}

function buildStages(hasRun, replayReady) {
  return [
    { key: 'compile', index: '01', title: '场景编译', desc: '解析剧本与约束', status: hasRun ? 'done' : 'pending' },
    { key: 'prepare', index: '02', title: '环境准备', desc: '加载数据与初始化', status: hasRun ? 'done' : 'pending' },
    { key: 'deterministic', index: '03', title: '确定性推演', desc: '规则引擎生成权威数值', status: hasRun ? 'done' : 'pending' },
    { key: 'consistency', index: '04', title: '一致性审计', desc: '等待独立审计记录', status: 'pending' },
    { key: 'report', index: '05', title: '报告生成', desc: '汇总洞察与图表', status: hasRun ? 'done' : 'pending' },
    { key: 'archive', index: '06', title: '复盘归档', desc: '固化结果与溯源', status: replayReady ? 'done' : 'pending' },
  ]
}

function buildEvents(detail, workspaceState, warRoom, runDiff, replayPack) {
  const runId = detail?.latest_run?.run_id || workspaceState?.run_id
  if (!runId) return []
  const recordedAt = detail?.latest_run?.completed_at || detail?.latest_run?.started_at
  const time = recordedAt ? String(recordedAt).replace('T', ' ').slice(11, 19) : '--'
  const scenario = warRoom?.scenario || detail?.project?.scenario_config || {}
  const chains = warRoom?.supply_chains || []
  const heatmap = warRoom?.risk_heatmap || []
  return [
    {
      id: 'worker-claimed',
      time,
      type: 'WORKER',
      title: '本地投影任务已装载',
      detail: `运行 ${shortRunId(runId)} · 阶段：混合推演 · 非真实后台 worker`,
      tone: 'blue',
    },
    {
      id: 'engine-envelope',
      time,
      type: 'ENGINE',
      title: '确定性信封已生成',
      detail: `${scenario.name || scenario.scenario_key || '场景'} · 供应链 ${chains.length} 条 · 风险节点 ${heatmap.length} 个`,
      tone: 'green',
    },
    {
      id: 'agent-proposals',
      time,
      type: 'AGENT',
      title: '暂无真实 Agent 提案',
      detail: '历史结果中的 agent_decisions 是确定性规则投影，不计为多 Agent 动作',
      tone: 'cyan',
    },
    {
      id: 'consistency-check',
      time,
      type: 'CONSISTENCY',
      title: '一致性审计状态不可用',
      detail: '历史运行没有 consistency_audit artifact，不推测通过率或拒绝数量',
      tone: 'orange',
    },
    {
      id: 'snapshot',
      time,
      type: 'SNAPSHOT',
      title: replayPack ? '复盘包已归档' : '状态快照已持久化',
      detail: runDiff ? 'Run Diff 可用 · Replay Pack 可导出' : '可从当前确定性结果生成 Replay Pack',
      tone: 'blue',
    },
  ]
}

function buildKpis(detail, workspaceState, warRoom, runDiff, replayPack) {
  const chains = warRoom?.supply_chains || []
  const recordedRisk = warRoom?.timeline?.at(-1)?.global_risk
  const globalRisk = typeof recordedRisk === 'number' && Number.isFinite(recordedRisk) ? recordedRisk : null
  const chainPressure = maxValue(chains, item => item.pressure_score ?? item.pressure ?? item.disruption) || 0
  const replayReady = workspaceState?.replay_ready || !!detail?.latest_run || !!replayPack
  const diff = runDiff?.changed_metrics?.war_room || {}
  return [
    { key: 'global_risk', label: '全球综合风险', value: globalRisk === null ? '--' : globalRisk.toFixed(1), unit: '/100', detail: '已保存时间线的终态值', delta: diff.global_risk_delta, tone: globalRisk >= 70 ? 'risk' : 'neutral' },
    { key: 'chain_pressure', label: '最高供应链压力', value: chains.length ? chainPressure.toFixed(1) : '--', unit: '/100', detail: '五类链路中的最高已保存压力', delta: diff.top_chain_pressure_delta?.delta, tone: chainPressure >= 70 ? 'alert' : 'warning' },
    { key: 'agent_proposals', label: 'Agent 提案总数', value: '0', unit: '', detail: '暂无真实 Agent 动作', delta: null, tone: 'neutral' },
    { key: 'rejected_actions', label: '被拒绝动作数', value: '0', unit: '', detail: '尚未执行 Agent 动作审计', delta: null, tone: 'neutral' },
    { key: 'consistency', label: '一致性审计状态', value: '待评估', unit: '', detail: '历史运行没有审计 artifact', delta: null, tone: 'neutral' },
    { key: 'replay', label: '复盘就绪度', value: replayReady ? '已就绪' : '待运行', unit: '', detail: replayReady ? 'Replay Pack 可从已保存结果生成' : '等待首次运行', delta: null, tone: replayReady ? 'positive' : 'neutral' },
  ]
}

export function buildLifecycleProjection(detail, workspaceState, runDiff, replayPack) {
  const warRoom = detail?.latest_run?.simulation_snapshot || detail?.latest_run?.data_snapshot?.war_room || null
  const runControl = workspaceState?.run_control || warRoom?.ui_state?.run_control || {}
  const hasRun = !!detail?.latest_run
  const replayReady = !!(runControl.replay_ready || workspaceState?.replay_ready || replayPack || hasRun)
  const runId = detail?.latest_run?.run_id || workspaceState?.run_id
  const scenario = warRoom?.scenario || detail?.project?.scenario_config || {}
  const checkpointId = runId ? `SNAP-${String(runId).slice(-8)}` : '--'
  return {
    stages: buildStages(hasRun, replayReady),
    events: buildEvents(detail, workspaceState, warRoom, runDiff, replayPack),
    kpis: buildKpis(detail, workspaceState, warRoom, runDiff, replayPack),
    control: {
      scenarioTitle: scenarioTitle(detail, warRoom),
      scenarioVersion: scenario.key || scenario.scenario_key || 'local-war-room',
      runId,
      runStatus: hasRun ? 'running' : 'ready',
      statusZh: hasRun ? 'running' : 'ready',
      startedAt: detail?.latest_run?.started_at || '--',
      elapsed: '--',
      eta: '--',
      cancellable: false,
      checkpointStatus: hasRun ? 'checkpointed' : 'pending',
      checkpointAt: detail?.latest_run?.completed_at || '--',
      checkpointId,
      replayReady,
      compareReady: !!runControl.compare_ready || (detail?.runs || []).length > 1,
      disclaimer: '当前为本地确定性投影，尚未启用真实异步 worker / SSE / cancel-resume 后端语义。',
    },
  }
}

export function useWarRoomData(projectId) {
  const projectIdValue = () => (typeof projectId === 'function' ? projectId() : projectId)

  return {
    buildLifecycleProjection,
    compareRuns(baseRunId, targetRunId) {
      return compareProjectRuns(projectIdValue(), baseRunId, targetRunId)
    },
    exportReplayPack(params) {
      return getWarRoomReplayPack(projectIdValue(), params)
    },
    loadPresets() {
      return getWarRoomPresets()
    },
    loadWorkspace(runId) {
      return getWarRoomWorkspace(projectIdValue(), runId ? { run_id: runId } : {})
    },
    runScenario(payload) {
      return runProjectWarRoom(projectIdValue(), payload)
    }
  }
}
