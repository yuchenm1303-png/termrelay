import { ADMIN, USER, expect, test } from './support/mock-api'

test('signed-out visitors are sent to login with a return path', async ({ page, signIn, pageErrors }) => {
  void pageErrors
  await signIn(null)
  await page.goto('/keys')
  await expect(page).toHaveURL((url) => url.pathname === '/login' && url.searchParams.get('redirect') === '/keys')
})

test('regular users cannot open admin pages', async ({ page, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER)
  await page.goto('/admin/users')
  await expect(page).toHaveURL((url) => url.pathname === '/dashboard')
})

test('signed-in users skip the login page', async ({ page, signIn, pageErrors }) => {
  void pageErrors
  await signIn(ADMIN)
  await page.goto('/login')
  await expect(page).toHaveURL((url) => url.pathname === '/admin/dashboard')
})

for (const [from, to, user] of [
  ['/wallet', '/subscriptions', USER],
  ['/available-channels', '/model-plaza', USER],
  ['/tickets', '/dashboard', USER],
  ['/admin/backup', '/admin/dashboard', ADMIN],
] as const) {
  test(`unbuilt module ${from} redirects to ${to}`, async ({ page, signIn, pageErrors }) => {
    void pageErrors
    await signIn(user)
    await page.goto(from)
    await expect(page).toHaveURL((url) => url.pathname === to)
  })
}
