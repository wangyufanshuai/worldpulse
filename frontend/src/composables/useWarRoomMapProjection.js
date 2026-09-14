import { computed, ref } from 'vue'

const COUNTRY_COORDINATES = {
  USA: { x: 728, y: 216 }, BRA: { x: 830, y: 430 }, EU: { x: 214, y: 232 },
  RUS: { x: 322, y: 140 }, SAU: { x: 322, y: 330 }, IND: { x: 438, y: 322 },
  CHN: { x: 497, y: 276 }, JPN: { x: 603, y: 255 }, KOR: { x: 576, y: 250 }, TWN: { x: 565, y: 304 },
}
const CHAIN_ANCHORS = { energy: ['SAU', 'JPN'], food: ['BRA', 'IND'], chips: ['TWN', 'USA'], shipping: ['CHN', 'EU'], settlement: ['USA', 'EU'] }
const FALLBACK_LAYERS = [
  { key: 'military', label: '军事部署' }, { key: 'economic', label: '经济联系' },
  { key: 'diplomatic', label: '外交关系' }, { key: 'events', label: '事件热点' },
  { key: 'risk', label: '风险区域' },
]

export function useWarRoomMapProjection({ warRoomUi, warRoom, detail, fallbackChains, countryNameShort, localizeText, normalizeRiskValue, averageRisk, countryDelta, edgeKey, showToast }) {
  const visibleMapLayers = ref(['military', 'economic', 'diplomatic', 'events', 'risk', 'causal'])
  const mapZoom = ref(1)
  const layerMenuOpen = ref(true)
  const eventFilterOpen = ref(false)
  const eventFilters = ref([])
  const hoveredMapEntity = ref(null)
  const selectedMapEntity = ref(null)
  const uiMapEntities = computed(() => Array.isArray(warRoomUi.value?.map_entities) ? warRoomUi.value.map_entities : [])

  function coordinateForCode(code, index = 0) {
    const normalized = String(code || '').toUpperCase()
    if (COUNTRY_COORDINATES[normalized]) return COUNTRY_COORDINATES[normalized]
    const angle = (index / 10) * Math.PI * 2
    return { x: 500 + Math.cos(angle) * 260, y: 280 + Math.sin(angle) * 150 }
  }
  function coordinateForEntity(entity, index = 0) {
    const raw = typeof entity === 'object' ? entity.id || entity.code || entity.key || entity.label : entity
    const value = String(raw || '').toUpperCase()
    const countryCode = Object.keys(COUNTRY_COORDINATES).find(code => value.includes(code))
    return countryCode ? COUNTRY_COORDINATES[countryCode] : coordinateForCode('', index)
  }
  function chainRouteEndpoints(chain) {
    const affected = (chain.affected_countries || chain.affected_country_codes || []).filter(Boolean)
    const defaults = CHAIN_ANCHORS[chain.key] || ['USA', 'CHN']
    return [affected[0] || defaults[0], affected[affected.length - 1] || defaults[1] || defaults[0]]
  }
  function arcPath(start, end, direction = 1, lift = 0.28) {
    const dx = end.x - start.x
    const dy = end.y - start.y
    const mx = (start.x + end.x) / 2
    const my = (start.y + end.y) / 2
    return `M ${start.x} ${start.y} Q ${mx - dy * lift * direction} ${my + dx * lift * direction} ${end.x} ${end.y}`
  }

  const mapLayerButtons = computed(() => {
    const layers = Array.isArray(warRoomUi.value?.map_layers) ? warRoomUi.value.map_layers : []
    return layers.length ? layers.map(layer => ({ key: layer.key, label: layer.label_zh || layer.label || layer.key, enabled: layer.enabled !== false })) : FALLBACK_LAYERS
  })
  const militaryUnits = computed(() => {
    const units = uiMapEntities.value.filter(entity => entity.type === 'unit')
    return units.length ? units.map(entity => ({ key: entity.key || entity.id?.replace('unit:', ''), label: entity.label_zh || entity.label, x: entity.x, y: entity.y, ...entity })) : []
  })
  const mapCountries = computed(() => {
    const uiCountries = uiMapEntities.value.filter(entity => entity.type === 'country')
    if (uiCountries.length) {
      return uiCountries.map((entity, index) => {
        const code = entity.key || entity.id?.replace('country:', '') || entity.country_code
        const point = coordinateForCode(code, index)
        return { ...entity, code, country_code: code, country_name: entity.label_zh || countryNameShort(code), x: Number(entity.x ?? point.x), y: Number(entity.y ?? point.y), risk: Number(entity.risk || 0), dominant_channel: entity.dominant_channel, radius: 7 + Math.min(20, Number(entity.risk || 0) / 5), delta: countryDelta(code) }
      })
    }
    const riskRows = warRoom.value?.risk_heatmap || []
    return riskRows.map((cell, index) => {
      const code = cell.country_code || cell.code
      const point = coordinateForCode(code, index)
      return { ...cell, code, x: point.x, y: point.y, risk: Number(cell.risk || 0), radius: 7 + Math.min(20, Number(cell.risk || 0) / 5), delta: countryDelta(code) }
    })
  })
  const supplyRoutes = computed(() => {
    const chains = warRoom.value?.supply_chains || []
    return chains.map((chain, index) => {
      const [startCode, endCode] = chainRouteEndpoints(chain)
      const start = coordinateForCode(startCode, index)
      const end = coordinateForCode(endCode, index + 2)
      return { key: chain.key, chain, start, end, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }, path: arcPath(start, end, index % 2 === 0 ? -1 : 1) }
    })
  })
  const mapCausalEdges = computed(() => {
    const uiEdges = uiMapEntities.value.filter(entity => entity.type === 'causal_edge')
    if (uiEdges.length) {
      return uiEdges.slice(0, 24).map((entity, index) => ({
        id: entity.id || `edge:${entity.source}->${entity.target}`, entity,
        edge: { source: entity.source, target: entity.target, relation: entity.label_zh, mechanism: entity.mechanism_zh, weight: entity.weight, lag_days: entity.lag_days, related_countries: entity.related_countries, related_chains: entity.related_chains },
        path: arcPath(coordinateForEntity(entity.source, index), coordinateForEntity(entity.target, index + 4), index % 2 === 0 ? 1 : -1, 0.18),
      }))
    }
    const edges = warRoom.value?.impact_graph?.edges || detail.value?.graph?.edges || []
    const fallback = edges
    return fallback.slice(0, 12).map((edge, index) => ({ id: `${edgeKey(edge)}-${index}`, edge, path: arcPath(coordinateForEntity(edge.source, index), coordinateForEntity(edge.target, index + 4), index % 2 === 0 ? 1 : -1, 0.18) }))
  })
  const mapEvents = computed(() => {
    const uiEvents = uiMapEntities.value.filter(entity => entity.type === 'event')
    if (uiEvents.length) return uiEvents.map(entity => ({ ...entity, key: entity.key || entity.id?.replace('event:', ''), label: entity.label_zh || entity.label, title: entity.title_zh || entity.title || entity.label_zh, detail: entity.detail_zh || entity.detail, relatedCountries: entity.related_countries || [], relatedChains: entity.related_chains || [] }))
    return []
  })
  const timelineEvents = computed(() => {
    const uiEvents = Array.isArray(warRoomUi.value?.timeline_events) ? warRoomUi.value.timeline_events : []
    if (uiEvents.length) return uiEvents.map((event, index) => ({ key: event.key || `day-${event.day ?? index}`, day: Number(event.day ?? index), time: event.time || `D+${event.day ?? index}`, title: event.title_zh || event.title || '态势更新', detail: event.detail_zh || event.detail || '', tone: event.tone || (event.turning_point ? 'red' : 'blue'), position: Number(event.position ?? Math.min(95, index / Math.max(1, uiEvents.length - 1) * 100)), globalRisk: normalizeRiskValue(event.global_risk ?? averageRisk()), riskDelta: Number(event.global_risk_delta || 0), turning: !!event.turning_point, eventKeys: event.event_keys || event.eventKeys || [], relatedCountries: event.related_countries || event.relatedCountries || [], relatedChains: event.related_chains || event.relatedChains || [] }))
    const timeline = warRoom.value?.timeline || []
    if (!timeline.length) return []
    return timeline.slice(0, 6).map((point, index) => ({ key: `day-${point.day}`, day: Number(point.day ?? index), time: `D+${point.day}`, title: point.turning_point ? '关键拐点' : '态势更新', detail: localizeText(point.key_development), tone: point.turning_point ? 'red' : index % 2 ? 'green' : 'blue', position: Math.min(95, (index / Math.max(1, Math.min(6, timeline.length) - 1)) * 100), globalRisk: normalizeRiskValue(point.global_risk ?? averageRisk()), riskDelta: index ? normalizeRiskValue(point.global_risk || 0) - normalizeRiskValue(timeline[index - 1]?.global_risk || 0) : 0, turning: !!point.turning_point, eventKeys: point.event_keys || [], relatedCountries: point.related_countries || [], relatedChains: point.related_chains || [] }))
  })

  function zoomMap(delta) { mapZoom.value = Math.min(1.35, Math.max(0.78, Number((mapZoom.value + delta).toFixed(2)))) }
  function resetMapView() {
    mapZoom.value = 1
    visibleMapLayers.value = ['military', 'economic', 'diplomatic', 'events', 'risk', 'causal']
    eventFilters.value = []
    selectedMapEntity.value = null
  }
  function layerLabel(key) { return mapLayerButtons.value.find(item => item.key === key)?.label || key }
  function layerActive(key) { return visibleMapLayers.value.includes(key) }
  function toggleMapLayer(key) {
    visibleMapLayers.value = layerActive(key) ? visibleMapLayers.value.filter(item => item !== key) : [...visibleMapLayers.value, key]
    showToast?.(`${layerLabel(key)}${layerActive(key) ? '已显示' : '已隐藏'}`)
  }

  return { visibleMapLayers, mapZoom, layerMenuOpen, eventFilterOpen, eventFilters, hoveredMapEntity, selectedMapEntity, uiMapEntities, mapLayerButtons, militaryUnits, mapCountries, supplyRoutes, mapCausalEdges, mapEvents, timelineEvents, coordinateForCode, coordinateForEntity, chainRouteEndpoints, arcPath, zoomMap, resetMapView, layerLabel, layerActive, toggleMapLayer }
}
