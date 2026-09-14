import { expect, test } from '@playwright/test'

const API = process.env.WORLDPULSE_E2E_API_BASE

async function projectFor(page, title, run = false) {
  const login = await page.request.post(`${API}/v3/auth/login`, { data: { username: 'e2e-admin', password: 'e2e administrator secret' } })
  expect(login.ok()).toBeTruthy()
  const headers = { 'X-CSRF-Token': (await login.json()).csrf_token }
  const response = await page.request.post(`${API}/projects`, { headers, data: {
    title, question: '隔离工程测试：检查加载恢复与复盘操作，不用于现实研判。', mode: 'war_room',
    scenario_config: { scenario_key: 'energy_export_cut', duration_days: 30, intensity: .65, propagation: .45 },
  } })
  expect(response.ok()).toBeTruthy()
  const project = await response.json()
  if (run) {
    const result = await page.request.post(`${API}/projects/${project.project_id}/war-room/run`, { headers, data: project.scenario_config })
    expect(result.ok()).toBeTruthy()
  }
  return project
}

test('workspace recovers from a failed load and missing projects have a clear exit', async ({ page }) => {
  const project = await projectFor(page, 'Recovery fixture')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route(`**/api/projects/${project.project_id}`, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"test outage"}' }), { times: 1 })
  await page.goto(`projects/${project.project_id}/war-room/overview`)
  await expect(page.getByTestId('workspace-recovery')).toContainText('服务暂时不可用')
  await expect(page.getByTestId('workspace-recovery')).toHaveAttribute('aria-busy', 'false')
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: 'output/workspace-reliability/recovery-mobile.png', fullPage: true })
  await page.getByRole('button', { name: '重新加载工作台' }).click()
  await expect(page.getByTestId('war-room-lifecycle-map')).toBeVisible()
  await page.goto('projects/not-a-real-project/war-room/overview')
  await expect(page.getByRole('alert')).toContainText('未找到此项目或运行')
  await page.getByRole('link', { name: '返回项目列表' }).click()
  await expect(page.getByTestId('project-filter')).toBeVisible()
  expect(errors).toEqual([])
})

test('replay export errors are recoverable and its preview is a keyboard modal', async ({ page }) => {
  const project = await projectFor(page, 'Replay recovery fixture', true)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`projects/${project.project_id}/war-room/replay`)
  const exportButton = page.getByRole('button', { name: '导出复盘包', exact: true })
  await expect(exportButton).toBeEnabled()
  // Legacy report buttons must use the paper-theme foreground, not pale ink.
  await expect(page.locator('.report-panel li button').first()).toHaveCSS('color', 'rgb(32, 35, 31)')
  await page.route(`**/api/projects/${project.project_id}/war-room/replay-pack?*`, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }), { times: 1 })
  await exportButton.click()
  await expect(page.getByTestId('replay-pack-error')).toContainText('服务暂时不可用')
  await exportButton.click()
  const dialog = page.getByRole('dialog', { name: '复盘包预览' })
  await expect(dialog).toBeVisible()
  const close = dialog.getByRole('button', { name: '关闭' })
  await expect(close).toBeFocused()
  await close.press('Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(exportButton).toBeFocused()
  await expect(page.getByRole('link', { name: '下载 JSON 清单' })).toHaveAttribute('href', /^blob:/)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: '打开预览' }).click()
  await expect(dialog).toBeVisible()
  const bounds = await dialog.boundingBox()
  expect(bounds.x).toBeGreaterThanOrEqual(-1)
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(376)
  await page.screenshot({ path: 'output/workspace-reliability/replay-mobile.png', fullPage: false })
  expect(errors).toEqual([])
})
