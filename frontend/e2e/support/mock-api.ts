import { test as base, expect, type Page, type Route } from '@playwright/test'

export type Role = 'admin' | 'user'
export type SessionUser = { id: number; email: string; username: string; role: Role; balance: number; status: string }

export const USER: SessionUser = { id: 5, email: 'alice@example.test', username: 'alice', role: 'user', balance: 12.5, status: 'active' }
export const ADMIN: SessionUser = { id: 1, email: 'admin@example.test', username: 'admin', role: 'admin', balance: 100, status: 'active' }

export const GROUP = { id: 3, name: 'openai-default', platform: 'openai', rate_multiplier: 1, status: 'active', subscription_type: 'standard' }

type Handler = (route: Route, body: unknown) => unknown | Promise<unknown>

// Returned from a handler (or passed as data) to answer with a non-success status.
export class Reply {
  constructor(readonly status: number, readonly body: unknown) {}
}
export const reply = (status: number, body: unknown) => new Reply(status, body)

interface MockApi {
  // Answer METHOD path (relative to /api/v1) with fixed data, or a reply(...).
  on(method: string, path: string, data: unknown): void
  // Answer METHOD path with whatever the handler returns for each request.
  handle(method: string, path: string, handler: Handler): void
  // Requests the app made, as "METHOD /path".
  calls: string[]
}

interface Session { user: SessionUser | null }

interface Fixtures {
  session: Session
  api: MockApi
  pageErrors: string[]
  signIn: (user: SessionUser | null, locale?: 'zh-CN' | 'en-US') => Promise<void>
}

// Endpoints whose empty answer is an object, not a list. Without these the
// pages would render against the wrong shape and fail for reasons that have
// nothing to do with the code under test.
const DEFAULTS: Record<string, unknown> = {
  'GET /admin/usage': { items: [], total: 0, page: 1, page_size: 50, pages: 1 },
  'GET /admin/usage/stats': { total_requests: 0, total_tokens: 0, total_cost: 0, total_actual_cost: 0, average_duration_ms: 0 },
  'GET /admin/payment/revenue-split/config': { config: { enabled: false, base_mode: 'gross', channel_fee_percent: 0 }, rules: [] },
  'GET /admin/payment/revenue-split/rules': { rules: [] },
}

const envelope = (data: unknown) => JSON.stringify({ code: 0, message: 'success', data })

async function installApi(page: Page, overrides: Map<string, { data?: unknown; handler?: Handler }>, calls: string[], current: { user: SessionUser | null }) {
  // Never let a smoke test reach the network.
  await page.route(/^https?:\/\/(?!localhost)/, (route) => route.abort())
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '')
    const key = `${request.method()} ${path}`
    calls.push(key)
    let body: unknown = null
    try { body = request.postDataJSON() } catch { body = request.postData() }

    if (overrides.has(key)) {
      const entry = overrides.get(key)!
      const data = entry.handler ? await entry.handler(route, body) : entry.data
      if (data instanceof Reply) return route.fulfill({ status: data.status, contentType: 'application/json', body: JSON.stringify(data.body) })
      return route.fulfill({ status: 200, contentType: 'application/json', body: envelope(data) })
    }
    if (path === '/auth/me') {
      return current.user
        ? route.fulfill({ status: 200, contentType: 'application/json', body: envelope(current.user) })
        : route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 401, message: 'unauthorized' }) })
    }
    if (path === '/admin/compliance') return route.fulfill({ status: 200, contentType: 'application/json', body: envelope({ accepted: true, required: false }) })
    // Anything else: an empty, well-formed answer.
    return route.fulfill({ status: 200, contentType: 'application/json', body: envelope(key in DEFAULTS ? DEFAULTS[key] : []) })
  })
}

export const test = base.extend<Fixtures>({
  pageErrors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    // Vue reports render errors through the console rather than as uncaught
    // exceptions; a component that throws there leaves a blank page. Failed
    // resource loads are expected: the tests block every external host.
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      if (text.startsWith('Failed to load resource')) return
      errors.push(text)
    })
    await use(errors)
    expect(errors, 'page errors').toEqual([])
  },
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  session: async ({}, use) => {
    await use({ user: null })
  },
  api: async ({ page, session }, use) => {
    const overrides = new Map<string, { data?: unknown; handler?: Handler }>()
    const calls: string[] = []
    await installApi(page, overrides, calls, session)
    const key = (method: string, path: string) => `${method.toUpperCase()} ${path}`
    await use({
      on: (method, path, data) => { overrides.set(key(method, path), { data }) },
      handle: (method, path, handler) => { overrides.set(key(method, path), { handler }) },
      calls,
    })
  },
  signIn: async ({ page, api, session }, use) => {
    void api
    await use(async (user, locale = 'zh-CN') => {
      session.user = user
      // Seed storage on the first load only, so reloads keep what the app saved.
      await page.addInitScript(([u, l]) => {
        if (sessionStorage.getItem('e2e:seeded')) return
        sessionStorage.setItem('e2e:seeded', '1')
        localStorage.clear()
        if (u) {
          localStorage.setItem('auth_token', 'e2e-token')
          localStorage.setItem('auth_user', JSON.stringify(u))
        }
        localStorage.setItem('smirel:locale', l)
      }, [user, locale] as const)
    })
  },
})

export { expect }
