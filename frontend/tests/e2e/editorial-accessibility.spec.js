import { expect, test } from '@playwright/test'

const API = process.env.WORLDPULSE_E2E_API_BASE || 'http://127.0.0.1:8010/api'

async function loginAndCreate(page, title) {
  const login = await page.request.post(`${API}/v3/auth/login`, { data: { username: 'e2e-admin', password: 'e2e administrator secret' } })
  expect(login.ok()).toBeTruthy()
  const response = await page.request.post(`${API}/projects`, {
    headers: { 'X-CSRF-Token': (await login.json()).csrf_token },
    data: { title, question: '隔离测试：检查未运行项目的真实空状态与键盘操作。', mode: 'war_room', scenario_config: { scenario_key: 'energy_export_cut', duration_days: 30, intensity: .65, propagation: .45 } },
  })
  expect(response.ok()).toBeTruthy()
  return response.json()
}

test('workspace dialogs, zoom and empty states are usable with keyboard and narrow screens', async ({ page }) => {
  const project = await loginAndCreate(page, 'UI-accessibility-fixture')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`projects/${project.project_id}/war-room/overview`)
  const map = page.getByTestId('war-room-lifecycle-map')
  await expect(map).toBeVisible()
  await expect(map).toContainText('等待首次推演')
  await expect(page.getByTestId('war-room-map-country')).toHaveCount(0)
  await expect(page.getByTestId('war-room-event-stream')).toContainText('尚无运行事件')
  await page.getByTestId('atlas-zoom-in').click()
  await expect(page.getByTestId('atlas-zoom-reset')).toHaveText('125%')
  await page.getByTestId('atlas-zoom-reset').click()
  await expect(page.getByTestId('atlas-zoom-reset')).toHaveText('100%')

  const trigger = page.getByTestId('war-room-command-search-trigger')
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '指挥搜索' })
  const input = page.getByTestId('war-room-command-search-input')
  await expect(dialog).toBeVisible()
  await expect(input).toBeFocused()
  await input.fill('不存在的测试实体')
  await expect(dialog).toContainText('没有匹配结果')
  await input.press('Tab')
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(input).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  for (const width of [320, 375, 414, 768]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(map).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await trigger.click()
    await expect(dialog).toBeVisible()
    const box = await dialog.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(-1)
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  expect(errors).toEqual([])
})

test('project filter and whitespace validation preserve the existing creation flow', async ({ page }) => {
  await loginAndCreate(page, 'Searchable-ui-fixture')
  await page.goto('')
  const filter = page.getByTestId('project-filter')
  await filter.fill('Searchable-ui-fixture')
  await expect(page.locator('.project-card')).toHaveCount(1)
  await filter.fill('no-matching-fixture-name')
  await expect(page.locator('.project-card')).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('没有匹配项目')
  await page.getByLabel('项目标题', { exact: true }).fill('   ')
  await page.getByLabel('研判问题', { exact: true }).fill('real question')
  await expect(page.getByRole('button', { name: '创建并进入工作台' })).toBeDisabled()
})
