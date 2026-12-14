import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminSubscriptionsPage from '../pages/AdminSubscriptionsPage.vue'
import { api } from '../core/api'

vi.mock('../core/api', () => ({
  api: { get: vi.fn(), post: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
const group = { id: 2, name: 'Pro 月卡', platform: 'openai', subscription_type: 'subscription', daily_limit_usd: 20 }
const active = { id: 11, user_id: 5, group_id: 2, status: 'active', starts_at: inDays(-28), expires_at: inDays(2), daily_usage_usd: 3.5, weekly_usage_usd: 10, monthly_usage_usd: 40, created_at: inDays(-28), user: { id: 5, email: 'alice@example.test' }, group }
const revoked = { ...active, id: 12, status: 'revoked', user: { id: 6, email: 'bob@example.test' } }

describe('admin subscriptions', () => {
  beforeEach(() => {
    get.mockReset(); post.mockReset()
    get.mockImplementation(async (url: string) => {
      if (url === '/admin/subscriptions') return { data: { items: [active, revoked], total: 2, page: 1, page_size: 30, pages: 1 } } as never
      if (url === '/admin/groups/all') return { data: [group, { id: 3, name: '按量', subscription_type: 'standard' }] } as never
      if (url === '/admin/usage/search-users') return { data: [{ id: 5, email: 'alice@example.test' }] } as never
      throw new Error('unexpected ' + url)
    })
    post.mockResolvedValue({ data: {} } as never)
  })
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

  it('shows status, days left and usage against limits; revoked rows only offer restore', async () => {
    const wrapper = mount(AdminSubscriptionsPage, { attachTo: document.body })
    await flushPromises()
    const [first, second] = wrapper.findAll('tbody tr')
    expect(first.find('.ct-badge').classes()).toContain('warn')
    expect(first.text()).toContain('剩余 2 天')
    expect(first.text()).toContain('$3.50 / $20')
    expect(second.findAll('button').map((b) => b.text())).toEqual(['恢复'])
    // only subscription-type groups are offered
    expect(wrapper.findAll('form select')[0].text()).not.toContain('按量')
  })

  it('extends with an idempotency key and validates the day count', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValueOnce('abc').mockReturnValueOnce('-7')
    const wrapper = mount(AdminSubscriptionsPage, { attachTo: document.body })
    await flushPromises()
    const adjust = () => wrapper.findAll('tbody tr')[0].findAll('button').find((b) => b.text() === '调整天数')!.trigger('click')

    await adjust()
    await flushPromises()
    expect(post).not.toHaveBeenCalled()
    expect(wrapper.find('.ct-error').text()).toContain('非 0 的整数')

    await adjust()
    await flushPromises()
    expect(prompt).toHaveBeenCalledTimes(2)
    const [url, body, config] = post.mock.calls[0] as [string, unknown, { headers: Record<string, string> }]
    expect(url).toBe('/admin/subscriptions/11/extend')
    expect(body).toEqual({ days: -7 })
    expect(config.headers['Idempotency-Key']).toMatch(/^subscription-extend-/)
  })

  it('assigns by email and explains an existing active subscription', async () => {
    const wrapper = mount(AdminSubscriptionsPage, { attachTo: document.body })
    await flushPromises()
    await wrapper.find('.ct-heading-actions .primary').trigger('click')
    const modal = () => document.querySelector('.subscription-assign') as HTMLElement
    const userInput = modal().querySelector('input') as HTMLInputElement
    userInput.value = 'alice@example.test'
    userInput.dispatchEvent(new Event('input'))
    const select = modal().querySelector('select') as HTMLSelectElement
    select.value = '2'
    select.dispatchEvent(new Event('change'))
    await flushPromises()

    post.mockRejectedValueOnce({ response: { data: { reason: 'SUBSCRIPTION_ASSIGN_CONFLICT' } } })
    ;(modal().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/admin/subscriptions/assign', { user_id: 5, group_id: 2, validity_days: 30, notes: '' })
    expect(modal().textContent).toContain('请在列表中使用「调整天数」延长')
  })
})
