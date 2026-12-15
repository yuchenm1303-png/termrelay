import { ADMIN, USER, expect, test } from './support/mock-api'

const PROMO = { id: 9, code: 'WELCOME5', bonus_amount: 5, max_uses: 100, used_count: 2, status: 'active', expires_at: null, notes: 'launch', created_at: '2026-12-01T00:00:00Z' }

test('admin creates a promo code', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  api.on('GET', '/admin/settings', { promo_code_enabled: true })
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/admin/promo-codes', (_route, body) => {
    sent = body as Record<string, unknown>
    return { ...PROMO, id: 10, code: 'SPRING', bonus_amount: 8, max_uses: 50, used_count: 0 }
  })
  await page.goto('/admin/promo-codes')
  await expect(page.getByText('优惠码已开启')).toBeVisible()

  await page.getByRole('button', { name: '新建优惠码' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('input[type="text"]').first().fill('spring')
  await dialog.locator('input[type="number"]').nth(0).fill('8')
  await dialog.locator('input[type="number"]').nth(1).fill('50')
  await dialog.getByRole('button', { name: '保存' }).click()

  await expect(page.getByRole('status')).toContainText('SPRING')
  expect(sent).toMatchObject({ code: 'spring', bonus_amount: 8, max_uses: 50 })
  expect(sent).not.toHaveProperty('expires_at')
})

test('signup sends a promo code that checks out', async ({ page, api, session, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  api.on('GET', '/settings/public', { promo_code_enabled: true })
  api.on('POST', '/auth/validate-promo-code', { valid: true, bonus_amount: 5 })
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/auth/register', (_route, body) => {
    sent = body as Record<string, unknown>
    session.user = USER
    return { access_token: 'token-2', refresh_token: 'refresh-2', expires_in: 3600, user: USER }
  })

  await page.goto('/register?promo=WELCOME5')
  await expect(page.locator('#auth-promo')).toHaveValue('WELCOME5')
  await expect(page.getByText('优惠码有效，注册后赠送 $5.00 余额')).toBeVisible()
  await page.locator('#auth-email').fill(USER.email)
  await page.locator('#auth-password').fill('correct horse battery 9')
  await page.locator('#auth-confirm-password').fill('correct horse battery 9')
  await page.locator('button[type="submit"]').click()

  await expect(page).toHaveURL((url) => url.pathname === '/dashboard')
  expect(sent).toMatchObject({ email: USER.email, promo_code: 'WELCOME5' })
})

test('signup stops on an invalid promo code', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  api.on('GET', '/settings/public', { promo_code_enabled: true })
  api.on('POST', '/auth/validate-promo-code', { valid: false, error_code: 'PROMO_CODE_EXPIRED' })

  await page.goto('/register')
  await page.locator('#auth-email').fill(USER.email)
  await page.locator('#auth-password').fill('correct horse battery 9')
  await page.locator('#auth-confirm-password').fill('correct horse battery 9')
  await page.locator('#auth-promo').fill('OLDCODE')
  await page.locator('button[type="submit"]').click()

  await expect(page.getByRole('alert')).toContainText('优惠码已过期')
  expect(api.calls).not.toContain('POST /auth/register')
})

test('the promo field stays hidden while the feature is off', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  api.on('GET', '/settings/public', { promo_code_enabled: false })
  await page.goto('/register?promo=WELCOME5')
  await expect(page.locator('#auth-email')).toBeVisible()
  await expect(page.locator('#auth-promo')).toHaveCount(0)
})
