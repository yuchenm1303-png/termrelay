import { adminNavigation, userNavigation, userSecondaryRoutes } from '../src/smirel/core/navigation'
import { ADMIN, USER, expect, test } from './support/mock-api'

// Every navigation entry must land on a rendered page: either its own, or the
// page an unbuilt module redirects to. No uncaught errors, no bounce to login.
const userItems = [...userNavigation, ...userSecondaryRoutes]

test.describe('user navigation renders', () => {
  for (const item of userItems) {
    test(`${item.path} (${item.feature})`, async ({ page, signIn, pageErrors }) => {
      void pageErrors
      await signIn(USER)
      await page.goto(item.path)
      await expect(page).not.toHaveURL(/\/login/)
      await expect(page.locator('.workspace-main h1').first()).toBeVisible()
    })
  }
})

test.describe('admin navigation renders', () => {
  for (const item of adminNavigation) {
    test(`${item.path} (${item.feature})`, async ({ page, signIn, pageErrors }) => {
      void pageErrors
      await signIn(ADMIN)
      await page.goto(item.path)
      await expect(page).toHaveURL(/\/admin\//)
      await expect(page.locator('.workspace-main h1').first()).toBeVisible()
    })
  }
})

test.describe('public pages render', () => {
  for (const path of ['/home', '/login', '/register', '/forgot-password', '/key-usage', '/legal/terms']) {
    test(path, async ({ page, signIn, pageErrors }) => {
      void pageErrors
      await signIn(null)
      await page.goto(path)
      await expect(page.locator('h1').first()).toBeVisible()
    })
  }

  test('unknown paths show the not-found page', async ({ page, signIn, pageErrors }) => {
    void pageErrors
    await signIn(null)
    await page.goto('/definitely/not/a/page')
    await expect(page).toHaveTitle(/页面不存在/)
    await expect(page.locator('h1').first()).toBeVisible()
  })
})
