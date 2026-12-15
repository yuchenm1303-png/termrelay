import { generateKeyPairSync } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { USER, expect, reply, test } from './support/mock-api'

const CHALLENGE = 'dGVzdC1jaGFsbGVuZ2UtMTIzNDU2Nzg5MA'

async function virtualAuthenticator(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { cdp, authenticatorId }
}

test('adding a passkey runs the browser ceremony and sends the attestation', async ({ page, context, api, signIn, pageErrors }) => {
  void pageErrors
  await virtualAuthenticator(context, page)
  await signIn(USER)
  api.on('GET', '/settings/public', { passkey_enabled: true })
  let passkeys: unknown[] = []
  api.handle('GET', '/user/passkeys', () => passkeys)
  let begin: Record<string, unknown> = {}
  api.handle('POST', '/user/passkeys/register/begin', (_route, body) => {
    begin = body as Record<string, unknown>
    return {
      session_token: 'reg-session',
      options: { publicKey: {
        challenge: CHALLENGE,
        rp: { id: 'localhost', name: 'Muxway' },
        user: { id: 'dXNlci01', name: USER.email, displayName: USER.username },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
        timeout: 60000,
      } },
    }
  })
  let finish: Record<string, unknown> = {}
  api.handle('POST', '/user/passkeys/register/finish', (_route, body) => {
    finish = body as Record<string, unknown>
    passkeys = [{ id: 1, name: finish.name, created_at: '2026-12-15T07:00:00Z', backup: false }]
    return passkeys[0]
  })

  await page.goto('/profile')
  await page.getByRole('button', { name: '添加 Passkey' }).click()
  await page.getByLabel('名称').fill('工作电脑')
  await page.getByLabel('当前登录密码').fill('User-Pass-123')
  await page.getByRole('button', { name: '创建 Passkey' }).click()
  await expect(page.locator('.pk-list')).toContainText('工作电脑')

  expect(begin).toEqual({ password: 'User-Pass-123' })
  expect(finish).toMatchObject({ session_token: 'reg-session', name: '工作电脑', credential: { type: 'public-key' } })
  const credential = finish.credential as { response: { attestationObject: string; clientDataJSON: string } }
  expect(credential.response.attestationObject).toMatch(/^[A-Za-z0-9_-]+$/)
  const clientData = JSON.parse(Buffer.from(credential.response.clientDataJSON, 'base64url').toString())
  expect(clientData).toMatchObject({ type: 'webauthn.create', challenge: CHALLENGE })
})

test('removing a passkey asks for the password', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER)
  api.on('GET', '/settings/public', { passkey_enabled: true })
  api.on('GET', '/user/passkeys', [{ id: 4, name: '旧手机', created_at: '2026-10-01T00:00:00Z', last_used_at: '2026-12-01T00:00:00Z', backup: true }])
  api.handle('DELETE', '/user/passkeys/4', () => reply(400, { code: 400, message: 'current password is incorrect', reason: 'PASSWORD_INCORRECT' }))
  await page.goto('/profile')
  await expect(page.locator('.pk-list')).toContainText('已同步')
  await page.getByRole('button', { name: '删除' }).first().click()
  await page.locator('.pk-list').getByLabel('当前登录密码').fill('nope')
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(page.locator('.pk-card [role=alert]')).toHaveText('当前密码不正确。')
})

test('signing in with a passkey stores the session', async ({ page, context, api, pageErrors }) => {
  void pageErrors
  const { cdp, authenticatorId } = await virtualAuthenticator(context, page)
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  await cdp.send('WebAuthn.addCredential', {
    authenticatorId,
    credential: {
      credentialId: Buffer.from('cred-1').toString('base64'),
      isResidentCredential: true,
      rpId: 'localhost',
      privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      userHandle: Buffer.from('user-5').toString('base64'),
      signCount: 0,
    },
  })
  api.on('GET', '/settings/public', { passkey_enabled: true })
  api.on('POST', '/auth/passkey/login/begin', {
    session_token: 'login-session',
    options: { publicKey: { challenge: CHALLENGE, rpId: 'localhost', userVerification: 'preferred', timeout: 60000 } },
  })
  let finish: Record<string, unknown> = {}
  api.handle('POST', '/auth/passkey/login/finish', (_route, body) => {
    finish = body as Record<string, unknown>
    return { access_token: 'passkey-token', refresh_token: 'r', expires_in: 3600, user: USER }
  })
  await page.goto('/login')
  await page.getByRole('button', { name: '使用 Passkey 登录' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBe('passkey-token')
  const credential = finish.credential as { rawId: string; response: { userHandle: string; signature: string } }
  expect(finish.session_token).toBe('login-session')
  expect(Buffer.from(credential.rawId, 'base64url').toString()).toBe('cred-1')
  expect(Buffer.from(credential.response.userHandle, 'base64url').toString()).toBe('user-5')
  expect(credential.response.signature).toMatch(/^[A-Za-z0-9_-]+$/)
})

test('the passkey button stays hidden when the site has passkeys off', async ({ page, api, pageErrors }) => {
  void pageErrors
  api.on('GET', '/settings/public', { passkey_enabled: false })
  await page.goto('/login')
  await expect(page.getByRole('button', { name: '使用 Google 继续' })).toBeVisible()
  await expect(page.getByRole('button', { name: '使用 Passkey 登录' })).toHaveCount(0)
})

const PROFILE = { ...USER, balance_notify_enabled: true, balance_notify_threshold: 5, balance_notify_extra_emails: [{ email: 'ops@example.test', disabled: false, verified: true }] }

test('an extra alert address is verified before it is added', async ({ page, api, signIn, pageErrors }) => {
  void pageErrors
  await signIn(USER)
  api.on('GET', '/user/profile', PROFILE)
  let sent: unknown = null
  api.handle('POST', '/user/notify-email/send-code', (_route, body) => {
    sent = body
    return { message: 'ok' }
  })
  let verified: unknown = null
  api.handle('POST', '/user/notify-email/verify', (_route, body) => {
    verified = body
    return { ...PROFILE, balance_notify_extra_emails: [...PROFILE.balance_notify_extra_emails, { email: 'team@example.test', disabled: false, verified: true }] }
  })
  let toggled: unknown = null
  api.handle('PUT', '/user/notify-email/toggle', (_route, body) => {
    toggled = body
    return { ...PROFILE, balance_notify_extra_emails: [{ email: 'ops@example.test', disabled: true, verified: true }] }
  })

  await page.goto('/profile')
  const box = page.locator('.notify-emails')
  await box.getByRole('button', { name: '暂停' }).click()
  await expect(box.locator('li', { hasText: 'ops@example.test' })).toContainText('已暂停')
  expect(toggled).toEqual({ email: 'ops@example.test', disabled: true })

  await box.getByRole('button', { name: '添加邮箱' }).click()
  await box.getByLabel('邮箱地址').fill('team@example.test')
  await box.getByRole('button', { name: '发送验证码' }).click()
  await expect(box).toContainText('验证码已发送到 team@example.test')
  await box.getByLabel('验证码').fill('123456')
  await box.getByRole('button', { name: '验证并添加' }).click()
  await expect(box.getByRole('status')).toHaveText('已添加 team@example.test')
  await expect(box.locator('li', { hasText: 'team@example.test' })).toContainText('接收中')
  expect(sent).toEqual({ email: 'team@example.test' })
  expect(verified).toEqual({ email: 'team@example.test', code: '123456' })
})
