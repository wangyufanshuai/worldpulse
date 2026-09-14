<template>
  <section class="war-room-lifecycle-map" data-testid="war-room-lifecycle-map">
    <header>
      <div>
        <span class="section-kicker">WORLD ATLAS / 模拟投影</span>
        <h2>世界如何相互影响</h2>
      </div>
      <div class="map-tools">
        <span>D+{{ activeReplayDay }}</span>
        <div class="atlas-zoom-controls" role="group" aria-label="地图缩放">
          <button type="button" aria-label="缩小地图" data-testid="atlas-zoom-out" :disabled="zoom <= 1" @click="zoom = clampAtlasZoom(zoom - .25)">−</button>
          <button type="button" aria-label="重置地图缩放" data-testid="atlas-zoom-reset" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button>
          <button type="button" aria-label="放大地图" data-testid="atlas-zoom-in" :disabled="zoom >= 2.5" @click="zoom = clampAtlasZoom(zoom + .25)">+</button>
        </div>
        <button type="button" data-testid="war-room-causal-toggle" @click="$emit('show-causal')">显示因果链</button>
      </div>
    </header>

    <div class="lifecycle-map-stage">
      <div class="lifecycle-tickbar" data-testid="war-room-lifecycle-ticks">
        <button
          type="button"
          v-for="tick in ticks"
          :key="tick.day"
          :data-testid="`war-room-map-tick-${tick.day}`"
          :class="{ active: tick.day === nearestTick }"
          :aria-pressed="tick.day === nearestTick"
          @click="$emit('select-day', tick.day)"
        >
          <strong>D+{{ tick.day }}</strong>
          <span>{{ tick.label }}</span>
        </button>
      </div>

      <div class="lifecycle-map-canvas">
        <div v-if="!hasResult" class="atlas-awaiting">等待首次推演<span>运行后显示当前场景的风险与传播链路</span></div>
        <svg :viewBox="atlasViewBox(zoom)" preserveAspectRatio="xMidYMid meet" aria-label="国家风险、供应链与因果关系的模拟投影">
          <g class="atlas-geography" aria-hidden="true">
            <path class="atlas-graticule" :d="graticulePath" />
            <path v-for="(land, index) in landPaths" :key="index" class="atlas-land" :d="land" />
            <text x="657" y="364" class="atlas-ocean">PACIFIC OCEAN</text>
            <text x="230" y="388" class="atlas-ocean">INDIAN OCEAN</text>
          </g>
          <defs>
            <marker id="lifecycleArrow" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
              <path d="M0,0 L8,3.5 L0,7 Z" class="atlas-route-arrow" />
            </marker>
            <marker id="lifecycleHotArrow" markerWidth="8" markerHeight="8" refX="7" refY="3.5" orient="auto">
              <path d="M0,0 L8,3.5 L0,7 Z" class="atlas-hot-arrow" />
            </marker>
          </defs>
          <g class="lifecycle-routes">
            <g
              v-for="route in atlasRoutes"
              :key="route.key"
              data-testid="war-room-map-route"
              role="button"
              tabindex="0"
              :aria-label="`查看供应链 ${route.label || route.key}`"
              @click="$emit('select-supply-chain', route.chain || route)"
              @keydown.enter="$emit('select-supply-chain', route.chain || route)"
              @keydown.space.prevent="$emit('select-supply-chain', route.chain || route)"
            >
              <path class="route-hitbox" :d="route.path" />
              <path :d="route.path" marker-end="url(#lifecycleArrow)" />
              <circle
                v-if="route.mid"
                class="route-hotspot"
                :cx="route.mid.x"
                :cy="route.mid.y"
                r="7"
              />
            </g>
            <g
              v-for="edge in atlasCausalEdges"
              :key="edge.id"
              class="hot"
              data-testid="war-room-map-causal-edge"
              role="button"
              tabindex="0"
              :aria-label="`查看因果链 ${edge.label || edge.id}`"
              @click="$emit('select-causal-edge', edge.edge || edge, edge.id)"
              @keydown.enter="$emit('select-causal-edge', edge.edge || edge, edge.id)"
              @keydown.space.prevent="$emit('select-causal-edge', edge.edge || edge, edge.id)"
            >
              <path class="route-hitbox" :d="edge.path" />
              <path :d="edge.path" marker-end="url(#lifecycleHotArrow)" />
            </g>
          </g>
          <g class="lifecycle-countries">
            <g
              v-for="country in atlasCountries"
              :key="country.code"
              :transform="`translate(${country.x}, ${country.y})`"
              :class="{ hot: Number(country.risk || 0) >= 70 }"
              data-testid="war-room-map-country"
              role="button"
              tabindex="0"
              :aria-label="`查看 ${country.country_name || country.code} 的模拟风险`"
              @click="$emit('select-country', country)"
              @keydown.enter="$emit('select-country', country)"
              @keydown.space.prevent="$emit('select-country', country)"
              @dblclick="$emit('open-country-analysis', country.code)"
            >
              <circle class="aura" :r="country.radius + 12" />
              <circle class="core" :r="country.radius" />
              <text :x="country.labelX" :y="country.labelY">{{ country.code }}</text>
              <text :x="country.labelX" :y="country.labelY + 13" class="atlas-risk-value">{{ Math.round(country.risk || 0) }}</text>
            </g>
          </g>
          <g class="lifecycle-events">
            <g
              v-for="event in atlasEvents"
              :key="event.key"
              :transform="`translate(${event.x}, ${event.y})`"
              data-testid="war-room-map-event"
              role="button"
              tabindex="0"
              :aria-label="`查看事件 ${event.label}`"
              @click="$emit('select-event', event)"
              @keydown.enter="$emit('select-event', event)"
              @keydown.space.prevent="$emit('select-event', event)"
            >
              <circle r="7" />
              <path d="M0 -3 L3 3 H-3 Z" />
              <title>{{ event.label }}</title>
            </g>
          </g>
        </svg>
      </div>

      <footer class="lifecycle-map-footer">
        <span>模拟时间：{{ currentReplayTime }}</span>
        <span>已处理事件：{{ processedEvents }}</span>
        <span>活跃 Agent：{{ activeAgents }}</span>
        <span>推演速率：{{ replaySpeed }}.0x</span>
      </footer>
      <div class="atlas-legend"><span><i></i>模拟风险</span><span><i class="atlas-legend-hot"></i>高压力节点</span><small>Natural Earth · 国家级示意定位，不代表实际航路</small></div>
      <div v-if="hasResult" class="atlas-country-list" aria-label="国家模拟风险列表">
        <button v-for="country in atlasCountries" :key="country.code" type="button" @click="$emit('select-country', country)">{{ country.code }} <strong>{{ Math.round(country.risk || 0) }}</strong></button>
      </div>
      <div v-if="hasResult && causalEdges.length" class="atlas-causal-index" aria-label="因果链索引">
        <button v-for="edge in causalEdges.slice(0, 8)" :key="edge.id" type="button" @click="$emit('select-causal-edge', edge.edge || edge, edge.id)">{{ edge.edge?.relation || edge.label || '因果链' }}</button>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue'
import { geoEquirectangular, geoGraticule10, geoPath } from 'd3'
import { atlasViewBox, clampAtlasZoom } from '../../composables/atlasView'
import worldLand from '../../assets/war-room/world-land-110m.json'

const props = defineProps({
  hasResult: { type: Boolean, default: true },
  activeAgents: { type: String, default: '--' },
  activeReplayDay: { type: Number, default: 0 },
  causalEdges: { type: Array, default: () => [] },
  countries: { type: Array, default: () => [] },
  currentReplayTime: { type: String, default: 'D+0' },
  events: { type: Array, default: () => [] },
  imageSrc: { type: String, required: true },
  processedEvents: { type: Number, default: 0 },
  replaySpeed: { type: Number, default: 1 },
  routes: { type: Array, default: () => [] }
})
const zoom = ref(1)

defineEmits(['open-country-analysis', 'select-causal-edge', 'select-country', 'select-day', 'select-event', 'select-supply-chain', 'show-causal'])

const ticks = [
  { day: 0, label: '初始态势' },
  { day: 3, label: '局势升温' },
  { day: 7, label: '冲突扩散' },
  { day: 14, label: '多域对抗' },
  { day: 30, label: '长期影响' },
]

const nearestTick = computed(() => {
  return ticks.reduce((best, tick) => Math.abs(tick.day - props.activeReplayDay) < Math.abs(best.day - props.activeReplayDay) ? tick : best, ticks[0]).day
})

// Natural Earth public-domain 1:110m land; markers are country-level display
// anchors, not measured locations. Numeric risk and action authority are untouched.
const projection = geoEquirectangular().rotate([-150, 0]).scale(158).translate([500, 282])
const path = geoPath(projection)
const landPaths = worldLand.features.map(feature => path(feature))
const graticulePath = path(geoGraticule10())
const anchors = {
  USA: [-100, 39], CHN: [104, 35], JPN: [138, 37], KOR: [128, 36],
  TWN: [121, 23.7], IND: [78, 22], EU: [13, 50], RUS: [95, 60], SAU: [45, 24], BRA: [-52, -10],
}
const chainAnchors = { energy: ['SAU', 'JPN'], food: ['BRA', 'IND'], chips: ['TWN', 'USA'], shipping: ['CHN', 'EU'], settlement: ['USA', 'EU'] }
const labelOffsets = { CHN: [-28, -14], TWN: [8, 35], KOR: [-17, -37], JPN: [33, -13] }
const atlasCountries = computed(() => (props.hasResult ? props.countries : []).slice(0, 10).map(country => {
  const point = anchors[country.code] && projection(anchors[country.code])
  const [labelX, labelY] = labelOffsets[country.code] || [0, -23]
  return point ? { ...country, x: point[0], y: point[1], radius: 6, labelX, labelY } : { ...country, labelX, labelY }
}))
const atlasRoutes = computed(() => (props.hasResult ? props.routes : []).slice(0, 5).map(route => {
  const chain = route.chain || route
  const affected = chain.affected_countries || chain.affected_country_codes || []
  const codes = affected.length >= 2 ? [affected[0], affected[affected.length - 1]] : chainAnchors[route.key]
  if (!codes || !anchors[codes[0]] || !anchors[codes[1]]) return route
  const start = projection(anchors[codes[0]]), end = projection(anchors[codes[1]])
  const mx = (start[0] + end[0]) / 2, my = (start[1] + end[1]) / 2 - Math.abs(end[0] - start[0]) * .18
  return { ...route, path: `M ${start[0]} ${start[1]} Q ${mx} ${my} ${end[0]} ${end[1]}`, mid: { x: mx, y: (start[1] + end[1] + 2 * my) / 4 } }
}))
function entityCode(entity) {
  const text = String(typeof entity === 'object' ? entity?.id || entity?.code || '' : entity || '').toUpperCase()
  return Object.keys(anchors).find(code => text === code || text.endsWith(`:${code}`))
}
const atlasCausalEdges = computed(() => (props.hasResult ? props.causalEdges : []).flatMap(item => {
  const edge = item.edge || item.entity || item
  const related = (edge.related_countries || []).filter(code => anchors[code])
  const a = entityCode(edge.source) || related[0], b = entityCode(edge.target) || related[related.length - 1]
  if (!a || !b || a === b) return []
  const start = projection(anchors[a]), end = projection(anchors[b])
  return [{ ...item, path: `M ${start[0]} ${start[1]} Q ${(start[0] + end[0]) / 2} ${Math.min(start[1], end[1]) - 25} ${end[0]} ${end[1]}` }]
}).slice(0, 8))
const atlasEvents = computed(() => (props.hasResult ? props.events : []).slice(0, 5).flatMap(event => {
  const code = event.country_code || event.relatedCountries?.[0] || event.related_countries?.[0]
  if (!anchors[code]) return []
  const point = projection(anchors[code])
  return [{ ...event, x: point[0] + 12, y: point[1] + 12 }]
}))
</script>
