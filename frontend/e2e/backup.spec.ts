import { ADMIN, expect, test } from './support/mock-api'

const S3 = { endpoint: 'https://acct.r2.cloudflarestorage.com', region: 'auto', bucket: 'muxway-backups', access_key_id: 'AKIA', prefix: 'backups/', force_path_style: false }
const DONE = { id: 'b1', status: 'completed', backup_type: 'postgres', file_name: 'muxway-20261214.sql.gz', s3_key: 'backups/b1', size_bytes: 52428800, triggered_by: 'scheduled', started_at: '2026-12-14T02:00:00Z', finished_at: '2026-12-14T02:03:00Z', expires_at: '2026-12-28T02:00:00Z' }

test('creating a backup sends the retention and refreshes the list', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/backups/s3-config', S3)
  api.on('GET', '/admin/backups/schedule', { enabled: true, cron_expr: '0 2 * * *', retain_days: 14, retain_count: 0 })
  let records: unknown[] = []
  api.handle('GET', '/admin/backups', () => ({ items: records }))
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/admin/backups', (_route, body) => {
    sent = body as Record<string, unknown>
    records = [{ ...DONE, id: 'b2', triggered_by: 'manual' }]
    return records[0]
  })
  await page.goto('/admin/backup')
  await expect(page.getByText('还没有备份')).toBeVisible()
  await page.getByRole('combobox', { name: '保留' }).selectOption('30')
  await page.getByRole('button', { name: '立即备份' }).click()

  await expect(page.getByRole('status')).toContainText('备份已开始')
  await expect(page.getByText('muxway-20261214.sql.gz')).toBeVisible()
  expect(sent).toEqual({ expire_days: 30 })
})

test('restoring requires the confirmation word and the password', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/backups/s3-config', S3)
  api.on('GET', '/admin/backups', { items: [DONE] })
  let sent: Record<string, unknown> | null = null
  api.handle('POST', '/admin/backups/b1/restore', (_route, body) => {
    sent = body as Record<string, unknown>
    return { ...DONE, restore_status: 'running' }
  })
  await page.goto('/admin/backup')
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: /输入 RESTORE 确认/ }).fill('restore')
  await dialog.getByLabel('管理员登录密码').fill('hunter2')
  await dialog.getByRole('button', { name: '覆盖并恢复' }).click()
  await expect(dialog.getByRole('alert')).toContainText('请输入 RESTORE')
  expect(sent).toBeNull()

  await dialog.getByRole('textbox', { name: /输入 RESTORE 确认/ }).fill('RESTORE')
  await dialog.getByLabel('管理员登录密码').fill('hunter2')
  await dialog.getByRole('button', { name: '覆盖并恢复' }).click()
  await expect(page.getByRole('status')).toContainText('恢复已开始')
  expect(sent).toEqual({ password: 'hunter2' })
})

test('storage settings keep the saved secret unless a new one is typed', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/backups/s3-config', S3)
  let sent: Record<string, unknown> = {}
  api.handle('PUT', '/admin/backups/s3-config', (_route, body) => {
    sent = body as Record<string, unknown>
    return S3
  })
  await page.goto('/admin/backup')
  await page.getByRole('textbox', { name: 'Bucket' }).fill('muxway-prod')
  await page.locator('.backup-grid form').first().getByRole('button', { name: '保存' }).click()
  await expect(page.getByRole('status').first()).toContainText('对象存储配置已保存')
  expect(sent).toMatchObject({ bucket: 'muxway-prod', access_key_id: 'AKIA' })
  expect(sent).not.toHaveProperty('secret_access_key')
})
