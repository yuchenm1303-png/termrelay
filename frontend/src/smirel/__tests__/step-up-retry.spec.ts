import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AxiosError, type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'
import { api, getErrorMessage } from '../core/api'
import { settleStepUp, stepUpState } from '../core/step-up'

type Reply = { status: number; data: unknown }

function adapterFrom(replies: Reply[], seen: InternalAxiosRequestConfig[]): AxiosAdapter {
  return async (config) => {
    seen.push(config)
    const reply = replies.shift() ?? { status: 200, data: { code: 0, data: 'ok' } }
    const response = { data: reply.data, status: reply.status, statusText: '', headers: {}, config }
    if (reply.status >= 400) {
      throw new AxiosError('failed', String(reply.status), config, null, response)
    }
    return response
  }
}

async function waitForDialog() {
  for (let i = 0; i < 20 && !stepUpState.open; i++) await Promise.resolve()
  expect(stepUpState.open).toBe(true)
}

describe('step-up 2FA retry', () => {
  const originalAdapter = api.defaults.adapter
  let seen: InternalAxiosRequestConfig[]

  beforeEach(() => { seen = [] })
  afterEach(() => {
    api.defaults.adapter = originalAdapter
    if (stepUpState.open) settleStepUp(false)
  })

  it('prompts once and replays the original request after verification', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'This operation requires recent two-factor verification' } },
      { status: 200, data: { code: 0, data: { balance: 42 } } },
    ], seen)

    const pending = api.post('/admin/users/7/balance', { amount: 5 })
    await waitForDialog()
    expect(stepUpState.mode).toBe('verify')
    settleStepUp(true)

    const { data } = await pending
    expect(data).toEqual({ balance: 42 })
    expect(seen).toHaveLength(2)
    expect(seen[1].url).toBe('/admin/users/7/balance')
    expect(seen[1].method).toBe('post')
    expect(JSON.parse(String(seen[1].data))).toEqual({ amount: 5 })
  })

  it('rejects without replaying when the user cancels', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
    ], seen)

    const pending = api.put('/admin/settings', {})
    await waitForDialog()
    settleStepUp(false)

    await expect(pending).rejects.toBeInstanceOf(AxiosError)
    expect(seen).toHaveLength(1)
  })

  it('does not loop when the replay is rejected again', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
    ], seen)

    const pending = api.delete('/admin/users/3')
    await waitForDialog()
    settleStepUp(true)

    const error = await pending.catch((caught: unknown) => caught)
    expect(getErrorMessage(error)).toBe('此操作需要先完成两步验证。')
    expect(seen).toHaveLength(2)
    expect(stepUpState.open).toBe(false)
  })

  it('shares one prompt between concurrent requests', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
    ], seen)

    const first = api.post('/admin/payment/orders/1/refund', {})
    const second = api.post('/admin/payment/orders/2/refund', {})
    await waitForDialog()
    settleStepUp(true)

    await Promise.all([first, second])
    expect(seen).toHaveLength(4)
  })

  it('offers enrollment when TOTP is not enabled, reading the reason field', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 403, reason: 'STEP_UP_TOTP_NOT_ENABLED', message: 'please enable TOTP first' } },
    ], seen)

    const pending = api.post('/admin/backups', {})
    await waitForDialog()
    expect(stepUpState.mode).toBe('enroll')
    settleStepUp(false)

    const error = await pending.catch((caught: unknown) => caught)
    expect(getErrorMessage(error)).toContain('请先在「账户设置」中启用 TOTP')
    expect(seen).toHaveLength(1)
  })

  it('never intercepts the verification endpoint itself', async () => {
    api.defaults.adapter = adapterFrom([
      { status: 403, data: { code: 'STEP_UP_REQUIRED', message: 'x' } },
    ], seen)
    const spy = vi.fn()
    const pending = api.post('/user/totp/step-up', { code: '123456' }).catch(spy)
    await pending
    expect(spy).toHaveBeenCalledTimes(1)
    expect(stepUpState.open).toBe(false)
  })
})
