import { USER, expect, reply, test } from './support/mock-api'

test('password login stores the session and opens the console', async ({ page, api, session, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  let sent: Record<string, unknown> = {}
  api.handle('POST', '/auth/login', (_route, body) => {
    sent = body as Record<string, unknown>
    session.user = USER
    return { access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600, user: USER }
  })
  await page.goto('/login?redirect=/keys')
  await page.locator('input[type="email"]').fill(USER.email)
  await page.locator('input[type="password"]').fill('correct horse battery')
  await page.locator('button[type="submit"]').click()

  await expect(page).toHaveURL((url) => url.pathname === '/keys')
  expect(sent).toMatchObject({ email: USER.email, password: 'correct horse battery' })
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBe('token-1')
})

test('a rejected login shows the error and stays on the form', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  api.on('POST', '/auth/login', reply(401, { code: 401, message: 'invalid email or password' }))
  await page.goto('/login')
  await page.locator('input[type="email"]').fill(USER.email)
  await page.locator('input[type="password"]').fill('wrong password')
  await page.locator('button[type="submit"]').click()

  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL((url) => url.pathname === '/login')
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBeNull()
})
