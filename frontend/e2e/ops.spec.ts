import { ADMIN, expect, test } from './support/mock-api'

const ERROR = {
  id: 34, created_at: '2026-12-15T06:14:17Z', severity: 'P2', status_code: 403, platform: 'openai', model: 'gpt-4o-mini',
  message: '内容审计命中风险规则', resolved: false, user_email: 'alice@example.test', account_name: '',
}

test('an error can be opened, read and marked resolved', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/ops/request-errors', { items: [ERROR], total: 1, page: 1, page_size: 20, pages: 1 })
  api.on('GET', '/admin/ops/request-errors/34', { ...ERROR, error_body: '{"error":{"type":"content_policy_violation"}}', request_id: 'req-34' })
  api.on('GET', '/admin/ops/request-errors/34/upstream-errors', { items: [], total: 0, page: 1, page_size: 20, pages: 1 })
  let sent: unknown = null
  api.handle('PUT', '/admin/ops/request-errors/34/resolve', (_route, body) => {
    sent = body
    return { ok: true }
  })
  await page.goto('/admin/ops/errors')
  await page.getByRole('row', { name: /内容审计命中风险规则/ }).click()
  const drawer = page.getByRole('dialog', { name: '错误 #34' })
  await expect(drawer).toContainText('req-34')
  await expect(drawer).toContainText('"type": "content_policy_violation"')
  await drawer.getByRole('button', { name: '标记为已处理' }).click()
  await expect(page.getByRole('status')).toContainText('已标记为已处理')
  expect(sent).toEqual({ resolved: true })
})

const RULE = {
  id: 5, name: 'OpenAI 错误率', description: '', enabled: true, severity: 'P1', metric_type: 'error_rate', operator: '>',
  threshold: 5, window_minutes: 5, sustained_minutes: 2, cooldown_minutes: 10, notify_email: false,
  filters: { platform: 'openai', group_id: 7 },
}
const LEGACY_RULE = { ...RULE, id: 6, name: 'P95延迟过高', metric_type: 'p95_latency_ms', threshold: 2000, filters: undefined }

test('editing an alert rule keeps its scope filters', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/ops/alert-events', [])
  api.on('GET', '/admin/ops/alert-rules', [RULE, LEGACY_RULE])
  let sent: Record<string, unknown> = {}
  api.handle('PUT', '/admin/ops/alert-rules/5', (_route, body) => {
    sent = body as Record<string, unknown>
    return { ...RULE, ...sent }
  })
  await page.goto('/admin/ops/alerts')
  await expect(page.getByRole('checkbox', { name: /P95延迟过高/ })).toBeDisabled()
  await expect(page.getByRole('row', { name: /P95延迟过高/ })).toContainText('已不支持')

  await page.getByRole('row', { name: /OpenAI 错误率/ }).getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('阈值').fill('8')
  await page.getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status')).toContainText('规则已保存')
  expect(sent).toMatchObject({ threshold: 8, metric_type: 'error_rate', filters: { platform: 'openai', group_id: 7 } })
})

test('only platform-scoped alerts offer a silence', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/ops/alert-rules', [RULE])
  api.on('GET', '/admin/ops/alert-events', [
    { id: 1, rule_id: 5, severity: 'P1', status: 'firing', title: 'OpenAI 错误率过高', metric_value: 9, threshold_value: 5, fired_at: '2026-12-15T06:19:08Z', email_sent: false, dimensions: { platform: 'openai', group_id: 7 } },
    { id: 2, rule_id: 9, severity: 'P0', status: 'firing', title: '全局成功率过低', metric_value: 80, threshold_value: 95, fired_at: '2026-12-15T06:19:08Z', email_sent: false },
  ])
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/admin/ops/alert-silences', (_route, body) => {
    sent = body as Record<string, unknown>
    return { id: 1 }
  })
  await page.goto('/admin/ops/alerts')
  await expect(page.getByRole('row', { name: /全局成功率过低/ }).getByRole('button', { name: /静默/ })).toHaveCount(0)
  await page.getByRole('row', { name: /OpenAI 错误率过高/ }).getByRole('button', { name: '静默 1 小时' }).click()
  await expect(page.getByRole('status')).toContainText('已静默该规则 1 小时')
  expect(sent).toMatchObject({ rule_id: 5, platform: 'openai', group_id: 7 })
  expect(typeof sent.until).toBe('string')
})

test('system log details show the structured fields', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/ops/system-logs', {
    items: [{ id: 1, created_at: '2026-12-15T07:16:39Z', level: 'warn', component: 'http.access', message: 'slow request', request_id: 'req-1', extra: { latency_ms: 4200, path: '/v1/chat/completions' } }],
    total: 1, page: 1, page_size: 50, pages: 1,
  })
  await page.goto('/admin/ops/logs')
  await page.getByRole('button', { name: '详情' }).click()
  await expect(page.getByText('"latency_ms": 4200')).toBeVisible()
  await expect(page.getByText('"request_id": "req-1"')).toBeVisible()
})

test('operations tabs link the overview and detail pages', async ({ page, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  await page.goto('/admin/ops')
  await page.getByRole('link', { name: '实时' }).click()
  await expect(page).toHaveURL(/\/admin\/ops\/realtime$/)
  await expect(page.getByRole('heading', { name: '实时状态' })).toBeVisible()
})
