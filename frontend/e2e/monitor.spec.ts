import { ADMIN, USER, expect, test } from './support/mock-api'

const MONITOR = {
  id: 4, name: 'OpenAI main', provider: 'openai', api_mode: 'chat_completions', endpoint: 'https://api.openai.com',
  api_key_masked: 'sk-a***', api_key_decrypt_failed: false, primary_model: 'gpt-4o-mini', extra_models: ['gpt-4o'],
  group_name: 'OpenAI', enabled: true, interval_seconds: 300, jitter_seconds: 0, last_checked_at: '2026-12-14T10:00:00Z',
  primary_status: 'operational', primary_latency_ms: 820, availability_7d: 99.4, extra_models_status: [],
}

test('admin creates a channel monitor', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/settings', { channel_monitor_enabled: true })
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/admin/channel-monitors', (_route, body) => {
    sent = body as Record<string, unknown>
    return { ...MONITOR, id: 5 }
  })
  await page.goto('/admin/channels/monitor')
  await page.getByRole('button', { name: '新建监控' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('名称', { exact: true }).fill('Claude main')
  await dialog.getByRole('combobox', { name: '平台', exact: true }).selectOption('anthropic')
  await dialog.getByRole('textbox', { name: /^接口地址/ }).fill('https://api.anthropic.com/v1')
  await dialog.getByLabel('API Key', { exact: true }).fill('sk-ant-test')
  await dialog.getByLabel('主模型', { exact: true }).fill('claude-sonnet-4-5')
  await dialog.getByLabel('附加模型', { exact: true }).fill('claude-haiku-4-5, claude-opus-4-1')
  await dialog.getByRole('button', { name: '保存' }).click()

  // A path on the endpoint is rejected before anything is sent.
  await expect(dialog.getByRole('alert')).toContainText('只填域名')
  expect(api.calls).not.toContain('POST /admin/channel-monitors')

  await dialog.getByRole('textbox', { name: /^接口地址/ }).fill('https://api.anthropic.com')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status')).toContainText('Claude main')
  expect(sent).toMatchObject({
    name: 'Claude main',
    provider: 'anthropic',
    endpoint: 'https://api.anthropic.com',
    api_key: 'sk-ant-test',
    primary_model: 'claude-sonnet-4-5',
    extra_models: ['claude-haiku-4-5', 'claude-opus-4-1'],
    interval_seconds: 300,
  })
  expect(sent).not.toHaveProperty('api_mode')
})

test('admin runs a monitor check on demand', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/channel-monitors', { items: [MONITOR], total: 1, page: 1, page_size: 50, pages: 1 })
  api.on('POST', '/admin/channel-monitors/4/run', {
    results: [{ model: 'gpt-4o-mini', status: 'failed', latency_ms: null, message: 'upstream returned 401', checked_at: '2026-12-14T10:05:00Z' }],
  })
  await page.goto('/admin/channels/monitor')
  await page.getByRole('button', { name: '立即检测' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('upstream returned 401')
  await expect(dialog).toContainText('失败')
})

test('users see the status of monitored channels', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER)
  api.on('GET', '/channel-monitors', {
    items: [{
      id: 4, name: 'OpenAI main', provider: 'openai', group_name: 'OpenAI', primary_model: 'gpt-4o-mini',
      primary_status: 'degraded', primary_latency_ms: 4200, availability_7d: 97.5,
      extra_models: [{ model: 'gpt-4o', status: 'operational', latency_ms: 900 }],
      timeline: [
        { status: 'operational', latency_ms: 800, checked_at: '2026-12-14T09:50:00Z' },
        { status: 'degraded', latency_ms: 4200, checked_at: '2026-12-14T09:55:00Z' },
      ],
    }],
  })
  api.on('GET', '/channel-monitors/4/status', {
    id: 4, name: 'OpenAI main', provider: 'openai', group_name: 'OpenAI',
    models: [{ model: 'gpt-4o-mini', latest_status: 'degraded', latest_latency_ms: 4200, availability_7d: 97.5, availability_15d: 98.2, availability_30d: 99.1, avg_latency_7d_ms: 1300 }],
  })
  await page.goto('/monitor')
  await expect(page.getByText('部分服务响应较慢')).toBeVisible()
  await expect(page.locator('.status-bar')).toHaveCount(2)
  await page.getByRole('button', { name: /OpenAI main/ }).click()
  await expect(page.locator('.status-table')).toContainText('98.2%')
})
