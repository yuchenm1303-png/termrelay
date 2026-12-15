import { ADMIN, expect, test } from './support/mock-api'

const PROXY = {
  id: 2, name: 'HK-1', protocol: 'socks5', host: 'hk.example.net', port: 1080, username: 'u1', status: 'active',
  expires_at: '2027-03-01T00:00:00Z', fallback_mode: 'direct', backup_proxy_id: null, expiry_warn_days: 5,
  account_count: 3, latency_ms: 120, latency_status: 'success', ip_address: '203.0.113.7', country: 'Hong Kong',
}

test('disabling a proxy keeps its expiry and fallback settings', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/proxies', { items: [PROXY], total: 1, page: 1, page_size: 50, pages: 1 })
  let sent: Record<string, unknown> = {}
  api.handle('PUT', '/admin/proxies/2', (_route, body) => {
    sent = body as Record<string, unknown>
    return { ...PROXY, status: 'inactive' }
  })
  await page.goto('/admin/proxies')
  await page.getByRole('button', { name: '停用' }).click()
  await expect(page.getByRole('status')).toContainText('已停用代理 HK-1')
  expect(sent).toEqual({
    status: 'inactive',
    expires_at: Math.floor(Date.parse('2027-03-01T00:00:00Z') / 1000),
    fallback_mode: 'direct',
    backup_proxy_id: null,
    expiry_warn_days: 5,
  })
})

test('a proxy still used by accounts is not deleted', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/proxies', { items: [PROXY], total: 1, page: 1, page_size: 50, pages: 1 })
  await page.goto('/admin/proxies')
  await page.getByRole('button', { name: '删除' }).click()
  await expect(page.getByRole('alert')).toContainText('仍被 3 个上游账户使用')
  expect(api.calls).not.toContain('DELETE /admin/proxies/2')
})

test('bulk add parses proxy URLs and reports bad lines', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/admin/proxies/batch', (_route, body) => {
    sent = body as Record<string, unknown>
    return { created: 2, skipped: 0 }
  })
  await page.goto('/admin/proxies')
  await page.getByRole('button', { name: '批量添加' }).click()
  const dialog = page.getByRole('dialog')
  const box = dialog.getByRole('textbox')
  await box.fill('http://user:p%40ss@1.2.3.4:8080\nnot a proxy')
  await dialog.getByRole('button', { name: '添加' }).click()
  await expect(dialog.getByRole('alert')).toContainText('第 2 行')

  await box.fill('http://user:p%40ss@1.2.3.4:8080\n\nsocks5://5.6.7.8:1080')
  await dialog.getByRole('button', { name: '添加' }).click()
  await expect(page.getByRole('status')).toContainText('已添加 2 个')
  expect(sent).toEqual({
    proxies: [
      { protocol: 'http', host: '1.2.3.4', port: 8080, username: 'user', password: 'p@ss' },
      { protocol: 'socks5', host: '5.6.7.8', port: 1080, username: '', password: '' },
    ],
  })
})

test('a failed proxy test keeps its error visible after the list reloads', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/proxies', { items: [PROXY], total: 1, page: 1, page_size: 50, pages: 1 })
  api.on('POST', '/admin/proxies/2/test', { success: false, message: 'connection refused' })
  await page.goto('/admin/proxies')
  await page.getByRole('button', { name: '测试', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('HK-1 测试失败：connection refused')
})
