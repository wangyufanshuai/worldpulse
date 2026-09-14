import { describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'
import { buildLifecycleProjection } from '../src/composables/useWarRoomData'
import { useWarRoomMapProjection } from '../src/composables/useWarRoomMapProjection'
import { atlasViewBox, clampAtlasZoom } from '../src/composables/atlasView'

describe('honest lifecycle presentation', () => {
  it('does not invent events, timers, checkpoints or completed stages before a run', () => {
    const view = buildLifecycleProjection({ project: { title: 'New project' } }, null, null, null)
    expect(view.events).toEqual([])
    expect(view.stages.every(stage => stage.status === 'pending')).toBe(true)
    expect(view.control).toMatchObject({ checkpointId: '--', elapsed: '--', eta: '--', startedAt: '--' })
    expect(view.kpis.find(item => item.key === 'global_risk').value).toBe('--')
  })

  it('uses stored global terminal risk, not the maximum country risk', () => {
    const view = buildLifecycleProjection({ latest_run: {
      run_id: 'stored-run', started_at: '2026-09-01T10:00:00Z', completed_at: '2026-09-01T10:02:00Z',
      simulation_snapshot: { timeline: [{ day: 30, global_risk: 31.2 }], risk_heatmap: [{ risk: 96 }], supply_chains: [{ pressure_score: 62 }] },
    } }, null, null, null)
    expect(view.kpis.find(item => item.key === 'global_risk').value).toBe('31.2')
    expect(view.kpis.find(item => item.key === 'chain_pressure')).toMatchObject({ value: '62.0', label: '最高供应链压力' })
    expect(view.events.every(event => event.time === '10:02:00')).toBe(true)
    expect(view.stages.find(stage => stage.key === 'consistency').status).toBe('pending')
    expect(view.stages.some(stage => stage.status === 'current')).toBe(false)
  })

  it('keeps a real zero distinguishable from missing data', () => {
    const project = { latest_run: { simulation_snapshot: { timeline: [{ global_risk: 0 }], supply_chains: [{ pressure_score: 0 }] } } }
    const view = buildLifecycleProjection(project, null, null, null)
    expect(view.kpis.find(item => item.key === 'global_risk').value).toBe('0.0')
    expect(view.kpis.find(item => item.key === 'chain_pressure').value).toBe('0.0')
    project.latest_run.simulation_snapshot.timeline = []
    expect(buildLifecycleProjection(project, null, null, null).kpis[0].value).toBe('--')
  })
})

describe('map display boundaries', () => {
  it('has no fabricated geography-linked events or country risks without stored data', () => {
    const scope = effectScope()
    scope.run(() => {
      const world = ref(null)
      const ui = ref(null)
      const projection = useWarRoomMapProjection({
        warRoomUi: ui, warRoom: world, detail: ref(null), fallbackChains: [{ key: 'energy' }],
        countryNameShort: code => code, localizeText: text => text, normalizeRiskValue: Number,
        averageRisk: () => 0, countryDelta: () => null, edgeKey: edge => `${edge.source}:${edge.target}`,
      })
      for (const key of ['mapCountries', 'militaryUnits', 'supplyRoutes', 'mapEvents', 'mapCausalEdges', 'timelineEvents']) expect(projection[key].value).toEqual([])
      world.value = { risk_heatmap: [{ country_code: 'USA', risk: 0 }], timeline: [{ day: 0, global_risk: 0 }] }
      expect(projection.mapCountries.value[0].risk).toBe(0)
      expect(projection.timelineEvents.value[0]).toMatchObject({ day: 0, globalRisk: 0, relatedCountries: [], eventKeys: [] })
    })
    scope.stop()
  })

  it('bounds zoom and returns a centered finite viewport', () => {
    expect(clampAtlasZoom(-3)).toBe(1)
    expect(clampAtlasZoom(100)).toBe(2.5)
    expect(clampAtlasZoom(NaN)).toBe(1)
    expect(atlasViewBox(1)).toBe('0 0 1000 560')
    expect(atlasViewBox(2)).toBe('250 140 500 280')
  })
})
