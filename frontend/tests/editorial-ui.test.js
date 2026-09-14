import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { geoEquirectangular, geoPath } from 'd3'

const read = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

describe('editorial UI compatibility', () => {
  it.each([
    'App.vue', 'views/ProjectHomeView.vue', 'views/research-workspace/ResearchWorkspacePage.vue',
    'components/war-room/WarRoomLifecycleMap.vue', 'components/war-room/WarRoomOverviewConsole.vue',
    'components/war-room/WarRoomTopNav.vue',
    'components/war-room/WorkspaceDialog.vue', 'components/war-room/WarRoomWorkspaceOverlays.vue',
    'components/war-room/WarRoomEventStream.vue',
  ])('compiles %s without altering its component contract', filename => {
    const { descriptor, errors } = parse(read(filename))
    expect(errors).toEqual([])
    const script = compileScript(descriptor, { id: 'editorial-test' })
    const template = compileTemplate({ source: descriptor.template.content, filename, id: 'editorial-test', compilerOptions: { bindingMetadata: script.bindings } })
    expect(template.errors).toEqual([])
  })

  it('preserves the lifecycle controls, project modes and role gates', () => {
    const source = read('components/war-room/WarRoomLifecycleControl.vue')
    for (const action of ['run', 'pause', 'cancel', 'resume', 'retry', 'clone', 'compare', 'replay', 'delta']) {
      expect(source).toContain(`data-testid="war-room-${action}-action"`)
    }
    const home = read('views/ProjectHomeView.vue')
    expect(home).toContain('auth.permissions.value.canWrite')
    expect(home).toContain('createProject(payload)')
    expect(home).toContain("form.mode === 'war_room'")
    expect(read('App.vue')).toContain('data-testid="organization-select"')
  })

  it('keeps map data interactions and avoids unrun numeric placeholder markers', () => {
    const source = read('components/war-room/WarRoomLifecycleMap.vue')
    for (const marker of ['country', 'event', 'route', 'causal-edge']) {
      expect(source).toContain(`data-testid="war-room-map-${marker}"`)
    }
    expect(source).toContain('type="button"')
    expect(source).toContain('@keydown.enter=')
    expect(source).toContain(':aria-pressed="tick.day === nearestTick"')
    expect(source).toContain('props.hasResult ? props.countries : []')
    expect(source).not.toContain('<img')
    expect(read('components/war-room/WarRoomOverviewConsole.vue')).toContain(':has-result="Boolean(control.resultRunId)"')
  })

  it('projects a complete sourced basemap to finite geographic paths', () => {
    const geo = JSON.parse(read('assets/war-room/world-land-110m.json'))
    expect(geo.type).toBe('FeatureCollection')
    expect(geo.features).toHaveLength(127)
    const path = geoPath(geoEquirectangular().rotate([-150, 0]).scale(158).translate([500, 282]))
    const paths = geo.features.map(path)
    expect(paths.every(value => value && !/NaN|Infinity/.test(value))).toBe(true)
    expect(read('assets/war-room/SOURCES.md')).toContain('naturalearthdata.com')
  })

  it('loads the scoped visual layer after legacy styles and supports reduced motion', () => {
    const main = read('main.js')
    expect(main.indexOf("import './editorial.css'")).toBeGreaterThan(main.indexOf("import './styles.css'"))
    const style = read('editorial.css')
    expect(style).toContain('prefers-reduced-motion: reduce')
    expect(style).toContain(':focus-visible')
    expect(style).toContain('@media (max-width: 600px)')
  })
})
