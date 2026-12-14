import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminRedeemCodesPage from '../pages/AdminRedeemCodesPage.vue'
import { api } from '../core/api'

vi.mock('../core/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)
const del = vi.mocked(api.delete)

const unused = { id: 5, code: 'TR-AAAA-1111', type: 'balance', value: 20, status: 'unused', created_at: '2026-12-14T08:00:00Z' }
const used = { id: 4, code: 'TR-BBBB-2222', type: 'subscription', value: 0, status: 'used', validity_days: 30, used_by: 9, used_at: '2026-12-13T08:00:00Z', created_at: '2026-12-10T08:00:00Z', user: { id: 9, email: 'bob@example.test' }, group: { id: 2, name: 'Pro 月卡' } }

describe('admin redeem codes', () => {
  beforeEach(() => {
    get.mockReset(); post.mockReset(); del.mockReset()
    get.mockImplementation(async (url: string) => {
      if (url === '/admin/redeem-codes') return { data: { items: [unused, used], total: 2, page: 1, page_size: 50, pages: 1 } } as never
      if (url === '/admin/groups/all') return { data: [{ id: 2, name: 'Pro 月卡', platform: 'openai' }] } as never
      throw new Error('unexpected ' + url)
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

  it('renders codes with type-specific values and only offers expire on unused codes', async () => {
    const wrapper = mount(AdminRedeemCodesPage, { attachTo: document.body })
    await flushPromises()
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0].text()).toContain('$20.00')
    expect(rows[0].text()).toContain('设为过期')
    expect(rows[1].text()).toContain('Pro 月卡 · 30 天')
    expect(rows[1].text()).toContain('bob@example.test')
    expect(rows[1].text()).not.toContain('设为过期')
  })

  it('generates with one idempotency key per dialog and validates subscription input', async () => {
    post.mockResolvedValue({ data: [{ ...unused, id: 6, code: 'TR-NEW-1' }, { ...unused, id: 7, code: 'TR-NEW-2' }] } as never)
    const wrapper = mount(AdminRedeemCodesPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.find('.ct-heading-actions .primary').trigger('click')
    await flushPromises()
    const modal = () => document.querySelector('.redeem-generate') as HTMLElement
    const typeSelect = modal().querySelector('select') as HTMLSelectElement
    typeSelect.value = 'subscription'
    typeSelect.dispatchEvent(new Event('change'))
    await flushPromises()
    ;(modal().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(modal().textContent).toContain('请选择订阅分组')
    expect(post).not.toHaveBeenCalled()

    const groupSelect = modal().querySelectorAll('select')[1] as HTMLSelectElement
    groupSelect.value = '2'
    groupSelect.dispatchEvent(new Event('change'))
    await flushPromises()
    ;(modal().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()

    expect(post).toHaveBeenCalledTimes(1)
    const [url, body, config] = post.mock.calls[0] as [string, Record<string, unknown>, { headers: Record<string, string> }]
    expect(url).toBe('/admin/redeem-codes/generate')
    expect(body).toMatchObject({ count: 10, type: 'subscription', group_id: 2, validity_days: 30, value: 0 })
    expect(config.headers['Idempotency-Key']).toMatch(/^redeem-generate-/)
    expect(modal().textContent).toContain('TR-NEW-1')
    expect(modal().textContent).toContain('已生成 2 个兑换码')
  })

  it('expires and deletes after confirmation', async () => {
    post.mockResolvedValue({ data: {} } as never)
    del.mockResolvedValue({ data: {} } as never)
    const wrapper = mount(AdminRedeemCodesPage, { attachTo: document.body })
    await flushPromises()

    const firstRow = wrapper.findAll('tbody tr')[0]
    await firstRow.findAll('button').find((b) => b.text() === '设为过期')!.trigger('click')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/admin/redeem-codes/5/expire')

    await firstRow.findAll('button').find((b) => b.text() === '删除')!.trigger('click')
    await flushPromises()
    expect(del).toHaveBeenCalledWith('/admin/redeem-codes/5')
  })
})
