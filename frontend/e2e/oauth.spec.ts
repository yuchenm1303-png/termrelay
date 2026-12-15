import { ADMIN, expect, test } from './support/mock-api'

const OPENAI_GROUP = { id: 3, name: 'openai-default', platform: 'openai', status: 'active' }
const CLAUDE_GROUP = { id: 8, name: 'claude-pool', platform: 'anthropic', status: 'active' }

test('an OpenAI account can be connected through OAuth', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/accounts', { items: [], total: 0, page: 1, page_size: 20, pages: 1 })
  api.on('GET', '/admin/groups/all', [OPENAI_GROUP, CLAUDE_GROUP])
  api.on('GET', '/admin/proxies/all', [{ id: 4, name: 'HK-1' }])
  let generated: Record<string, unknown> = {}
  api.handle('POST', '/admin/openai/generate-auth-url', (_route, body) => {
    generated = body as Record<string, unknown>
    return { auth_url: 'https://auth.openai.com/oauth/authorize?client_id=c&state=st-1', session_id: 'sess-1' }
  })
  let exchanged: Record<string, unknown> = {}
  api.handle('POST', '/admin/openai/exchange-code', (_route, body) => {
    exchanged = body as Record<string, unknown>
    return { access_token: 'at', refresh_token: 'rt', email: 'owner@example.test', plan_type: 'pro', expires_at: 1900000000 }
  })
  let created: Record<string, unknown> = {}
  api.handle('POST', '/admin/accounts', (_route, body) => {
    created = body as Record<string, unknown>
    return { id: 50 }
  })

  await page.goto('/admin/accounts')
  await page.getByRole('button', { name: 'OAuth 授权接入' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('radio', { name: /^OpenAI Codex/ }).click()
  await dialog.getByLabel('代理').selectOption({ label: 'HK-1' })
  await dialog.getByRole('button', { name: 'openai-default' }).click()
  await dialog.getByRole('button', { name: '生成授权链接' }).click()
  await expect(dialog.getByRole('link', { name: '打开授权页面' })).toHaveAttribute('href', /auth\.openai\.com/)
  await dialog.getByRole('textbox', { name: /粘贴授权结果/ }).fill('http://localhost:1455/auth/callback?code=code-9&state=st-1')
  await dialog.getByRole('button', { name: '完成授权并创建账户' }).click()
  await expect(dialog).toHaveCount(0)

  expect(generated).toEqual({ proxy_id: 4 })
  expect(exchanged).toEqual({ session_id: 'sess-1', code: 'code-9', state: 'st-1', proxy_id: 4 })
  expect(created).toMatchObject({
    name: 'owner@example.test',
    platform: 'openai',
    type: 'oauth',
    credentials: { access_token: 'at', refresh_token: 'rt', email: 'owner@example.test', plan_type: 'pro', expires_at: 1900000000 },
    extra: { email: 'owner@example.test' },
    proxy_id: 4,
    group_ids: [3],
  })
})

test('an expired Claude account can be re-authorized without losing its settings', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  const account = {
    id: 21, name: 'Claude Pool', platform: 'anthropic', type: 'oauth', status: 'error', schedulable: false,
    group_ids: [8], credentials: { model_mapping: { 'claude-sonnet-4-5': 'claude-sonnet-4-5' }, access_token: '****' },
    error_message: 'token revoked',
  }
  api.on('GET', '/admin/accounts', { items: [account], total: 1, page: 1, page_size: 20, pages: 1 })
  api.on('GET', '/admin/groups/all', [CLAUDE_GROUP])
  api.on('GET', '/admin/proxies/all', [])
  api.on('POST', '/admin/accounts/generate-auth-url', { auth_url: 'https://claude.ai/oauth/authorize?code=true', session_id: 'c-sess' })
  let exchanged: Record<string, unknown> = {}
  api.handle('POST', '/admin/accounts/exchange-code', (_route, body) => {
    exchanged = body as Record<string, unknown>
    return { access_token: 'new-at', refresh_token: 'new-rt', org_uuid: 'org-1', email_address: 'c@example.test' }
  })
  let applied: Record<string, unknown> = {}
  api.handle('POST', '/admin/accounts/21/apply-oauth-credentials', (_route, body) => {
    applied = body as Record<string, unknown>
    return { ...account, status: 'active' }
  })

  await page.goto('/admin/accounts')
  await page.locator('.expand-button').first().click()
  await page.getByRole('button', { name: '重新授权' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('重新授权 Claude Pool')
  await expect(dialog.getByRole('radio')).toHaveCount(0)
  await dialog.getByRole('button', { name: '生成授权链接' }).click()
  await dialog.getByRole('textbox', { name: /粘贴授权结果/ }).fill('auth-code#state-1')
  await dialog.getByRole('button', { name: '完成重新授权' }).click()
  await expect(dialog).toHaveCount(0)

  expect(exchanged).toEqual({ session_id: 'c-sess', code: 'auth-code#state-1' })
  expect(applied).toEqual({
    type: 'oauth',
    credentials: {
      model_mapping: { 'claude-sonnet-4-5': 'claude-sonnet-4-5' },
      access_token: 'new-at', refresh_token: 'new-rt', org_uuid: 'org-1', email_address: 'c@example.test',
    },
    extra: { org_uuid: 'org-1', email_address: 'c@example.test' },
  })
})
