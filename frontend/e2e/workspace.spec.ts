import { GROUP, USER, expect, reply, test } from './support/mock-api'

test('switching to English relabels the console and survives a reload', async ({ page, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER, 'zh-CN')
  await page.goto('/keys')
  await expect(page.locator('.workspace-sidebar')).toContainText('API 密钥')

  await page.locator('.workspace-language-button').click()
  await page.locator('.workspace-choice-row', { hasText: 'English' }).click()

  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('.workspace-sidebar')).toContainText('API Keys')
  await expect(page).toHaveTitle(/^API Keys ·/)

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
  await expect(page.locator('.workspace-sidebar')).toContainText('API Keys')
})

test('creating an API key sends the chosen group and shows the secret once', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER, 'en-US')
  let created: Record<string, unknown> = {}
  api.on('GET', '/keys', { items: [], total: 0 })
  api.on('GET', '/groups/available', [GROUP])
  api.handle('POST', '/keys', (_route, body) => {
    created = body as Record<string, unknown>
    return { id: 77, name: created.name, key: 'sk-e2e-0123456789abcdef', status: 'active', group_id: GROUP.id, group: GROUP, quota: 0, quota_used: 0 }
  })

  await page.goto('/keys')
  await page.getByRole('button', { name: 'Create API Key' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create API Key' })
  await dialog.getByPlaceholder('e.g. Production, Cursor, Claude Code').fill('CI smoke key')
  await dialog.locator('[aria-haspopup="listbox"]').first().click()
  await page.getByRole('option', { name: new RegExp(GROUP.name) }).click()
  await dialog.locator('.keys-modal-footer').getByRole('button', { name: 'Create API Key' }).click()

  await expect(dialog.locator('code')).toHaveText('sk-e2e-0123456789abcdef')
  expect(created).toMatchObject({ name: 'CI smoke key', group_id: GROUP.id })
})

test('the model marketplace is hidden and explains itself while it is switched off', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER, 'zh-CN')
  api.on('GET', '/settings/public', { model_plaza_enabled: false })
  api.on('GET', '/model-plaza', reply(404, { code: 404, message: 'Model plaza is not enabled' }))
  await page.goto('/model-plaza')
  await expect(page.getByText('模型广场未开启')).toBeVisible()
  await expect(page.getByText('Model plaza is not enabled')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '重新加载' })).toHaveCount(0)
  await expect(page.locator('.workspace-sidebar')).not.toContainText('模型广场')
})

test('the model marketplace appears in the sidebar once it is switched on', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER, 'zh-CN')
  api.on('GET', '/settings/public', { model_plaza_enabled: true, api_base_url: 'https://gw.example.test/api/v1' })
  api.on('GET', '/model-plaza', { description: '', groups: [] })
  await page.goto('/model-plaza')
  await expect(page.locator('.workspace-sidebar')).toContainText('模型广场')
  await expect(page.locator('main')).toContainText('https://gw.example.test/v1')
})
