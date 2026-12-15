import { ADMIN, expect, test } from './support/mock-api'

const STATUS = {
  enabled: true, risk_control_enabled: true, mode: 'pre_block', worker_count: 4, active_workers: 1, queue_size: 32768, queue_length: 0,
  queue_usage_percent: 0, processed: 120, errors: 2, dropped: 0, pre_block_checked: 80, pre_block_blocked: 3,
  pre_block_avg_latency_ms: 210, flagged_hash_count: 7,
}

const LOG = {
  id: 9, user_id: 42, user_email: 'bad@example.test', group_name: 'default', endpoint: '/v1/chat/completions',
  model: 'gpt-4o', mode: 'pre_block', action: 'block', flagged: true, highest_category: 'violence',
  highest_score: 0.91, matched_keyword: '', input_excerpt: 'some excerpt', error: '', violation_count: 10,
  auto_banned: true, user_status: 'disabled', created_at: '2026-12-01T08:00:00Z',
}

const THRESHOLDS = Object.fromEntries([
  'harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent',
  'self-harm', 'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic',
].map((category) => [category, 0.5]))

const CONFIG = {
  enabled: true, mode: 'observe', base_url: 'https://api.openai.com', model: 'omni-moderation-latest', proxy_id: null,
  api_key_configured: true,
  api_key_statuses: [
    { index: 0, key_hash: 'h1', masked: 'sk-a…1111', status: 'ok', failure_count: 0, success_count: 5, last_error: '', last_latency_ms: 100, last_http_status: 200 },
    { index: 1, key_hash: 'h2', masked: 'sk-b…2222', status: 'error', failure_count: 3, success_count: 0, last_error: 'invalid key', last_latency_ms: 0, last_http_status: 401 },
  ],
  timeout_ms: 3000, sample_rate: 100, all_groups: true, group_ids: [], record_non_hits: false, thresholds: THRESHOLDS,
  worker_count: 4, queue_size: 32768, block_status: 403, block_message: 'blocked', email_on_hit: false,
  auto_ban_enabled: true, ban_threshold: 10, violation_window_hours: 720, retry_count: 2, hit_retention_days: 180,
  non_hit_retention_days: 3, pre_hash_check_enabled: true, blocked_keywords: ['foo'], keyword_blocking_mode: 'keyword_and_api',
  model_filter: { type: 'all', models: [] }, cyber_policy_exclude_from_ban_count: false,
}

test('the moderation log shows blocks and can unban a suspended user', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/risk-control/status', STATUS)
  api.on('GET', '/admin/risk-control/logs', { items: [LOG], total: 1, page: 1, page_size: 50, pages: 1 })
  api.on('POST', '/admin/risk-control/users/42/unban', { user_id: 42, status: 'active' })
  await page.goto('/admin/risk-control')
  await expect(page.getByRole('heading', { name: '风控' })).toBeVisible()
  await expect(page.getByText('前置拦截').first()).toBeVisible()
  const row = page.getByRole('row', { name: /bad@example\.test/ })
  await expect(row).toContainText('拦截')
  await expect(row).toContainText('暴力 · 0.910')
  await expect(row).toContainText('已自动封禁')
  page.once('dialog', (dialog) => void dialog.accept())
  await row.getByRole('button', { name: '解封' }).click()
  await expect(page.getByRole('status')).toContainText('已解封 bad@example.test')
  expect(api.calls).toContain('POST /admin/risk-control/users/42/unban')
})

test('saving settings removes and appends keys without resending saved ones', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/risk-control/status', STATUS)
  api.on('GET', '/admin/risk-control/config', CONFIG)
  let sent: Record<string, unknown> = {}
  api.handle('PUT', '/admin/risk-control/config', (_route, body) => {
    sent = body as Record<string, unknown>
    return CONFIG
  })
  await page.goto('/admin/risk-control')
  await page.getByRole('tab', { name: '设置' }).click()
  const save = page.getByRole('button', { name: '保存' })
  await expect(save).toBeDisabled()

  await page.getByRole('combobox', { name: '模式' }).selectOption('pre_block')
  await page.locator('li', { hasText: 'sk-b…2222' }).getByRole('button', { name: '移除' }).click()
  await page.getByRole('textbox', { name: '添加 Key' }).fill('sk-new-1\n\n sk-new-2 ')
  await page.getByRole('spinbutton', { name: '暴力 / 血腥' }).fill('0.3')
  await save.click()
  await expect(page.getByRole('status')).toContainText('风控设置已保存')

  expect(sent).toMatchObject({
    mode: 'pre_block',
    proxy_id: 0,
    api_keys_mode: 'append',
    delete_api_key_hashes: ['h2'],
    api_keys: ['sk-new-1', 'sk-new-2'],
    blocked_keywords: ['foo'],
    model_filter: { type: 'all', models: [] },
  })
  expect((sent.thresholds as Record<string, number>)['violence/graphic']).toBe(0.3)
  expect(sent).not.toHaveProperty('clear_api_key')
})

test('clearing fingerprints asks first and reports the count', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/risk-control/status', STATUS)
  api.on('DELETE', '/admin/risk-control/hashes/all', { deleted: 7 })
  await page.goto('/admin/risk-control')
  page.once('dialog', (dialog) => void dialog.dismiss())
  await page.getByRole('button', { name: '清空' }).click()
  expect(api.calls).not.toContain('DELETE /admin/risk-control/hashes/all')
  page.once('dialog', (dialog) => void dialog.accept())
  await page.getByRole('button', { name: '清空' }).click()
  await expect(page.getByRole('status')).toContainText('已清空 7 条指纹')
})

test('the risk control master switch can be turned on from the risk page', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  let masterOn = false
  api.handle('GET', '/admin/risk-control/status', () => ({ ...STATUS, risk_control_enabled: masterOn }))
  api.on('GET', '/admin/risk-control/logs', { items: [], total: 0, page: 1, page_size: 50, pages: 1 })
  let sent: Record<string, unknown> = {}
  api.handle('PUT', '/admin/settings', (_route, body) => {
    sent = body as Record<string, unknown>
    masterOn = true
    return {}
  })
  await page.goto('/admin/risk-control')
  await expect(page.getByText('风控总开关已关闭')).toBeVisible()
  await expect(page.locator('.ct-stat').first()).toContainText('总开关已关闭')
  await page.getByRole('button', { name: '开启总开关' }).click()
  await expect(page.getByRole('status')).toContainText('已开启风控总开关')
  await expect(page.getByText('风控总开关已开启')).toBeVisible()
  expect(sent).toEqual({ risk_control_enabled: true })
})
