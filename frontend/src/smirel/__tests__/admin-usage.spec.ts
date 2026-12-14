import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminUsagePage from '../pages/AdminUsagePage.vue'
import { api } from '../core/api'

vi.mock('../core/api', () => ({
  api: { get: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))

const get = vi.mocked(api.get)

const record = {
  id: 7,
  created_at: '2026-12-14T08:30:00Z',
  user_id: 12,
  api_key_id: 3,
  account_id: 9,
  request_id: 'req-7',
  model: 'gpt-5',
  upstream_model: 'gpt-5-2026',
  request_type: 'stream',
  status: 'failed',
  input_tokens: 1200,
  output_tokens: 300,
  cache_creation_tokens: 0,
  cache_read_tokens: 500,
  total_cost: 0.02,
  actual_cost: 0.03,
  duration_ms: 1500,
  user: { id: 12, email: 'alice@example.test' },
  api_key: { id: 3, name: 'prod key' },
  group: { id: 1, name: 'default' },
  account: { id: 9, name: 'openai-main' },
}

const stats = { total_requests: 1, total_tokens: 2000, total_cost: 0.02, total_actual_cost: 0.03, average_duration_ms: 1500 }

describe('admin usage records', () => {
  beforeEach(() => {
    get.mockReset()
    get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
      if (url === '/admin/usage') return { data: { items: [record], total: 120, page: Number(config?.params?.page || 1), page_size: 50, pages: 3 } } as never
      if (url === '/admin/usage/stats') return { data: stats } as never
      if (url === '/admin/usage/search-users') {
        return { data: [{ id: 12, email: 'alice@example.test' }, { id: 13, email: 'alice2@example.test' }] } as never
      }
      throw new Error('unexpected ' + url)
    })
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('loads the last seven days with stats and renders rows', async () => {
    const wrapper = mount(AdminUsagePage, { attachTo: document.body })
    await flushPromises()

    const listCall = get.mock.calls.find(([url]) => url === '/admin/usage')!
    const params = (listCall[1] as { params: Record<string, string | number> }).params
    expect(params.page).toBe(1)
    expect(params.page_size).toBe(50)
    expect(params.start_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(params.end_date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const days = (Date.parse(String(params.end_date)) - Date.parse(String(params.start_date))) / 86_400_000
    expect(days).toBe(6)

    const text = wrapper.text()
    expect(text).toContain('alice@example.test')
    expect(text).toContain('prod key')
    expect(text).toContain('→ gpt-5-2026')
    expect(text).toContain('$0.0300')
    expect(wrapper.find('.ct-badge.bad').text()).toBe('流式')
    // total tokens = input + output + cache creation + cache read
    expect(wrapper.find('tbody td.num').text()).toContain('2,000')
  })

  it('resolves a user email to user_id and rejects ambiguous matches', async () => {
    const wrapper = mount(AdminUsagePage, { attachTo: document.body })
    await flushPromises()

    await wrapper.find('input[type="search"]').setValue('alice')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.ct-error').text()).toContain('找到 2 个用户')

    get.mockClear()
    await wrapper.find('input[type="search"]').setValue('alice@example.test')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    const listCall = get.mock.calls.find(([url]) => url === '/admin/usage')!
    expect((listCall[1] as { params: Record<string, unknown> }).params.user_id).toBe(12)
  })

  it('paginates without refetching stats', async () => {
    const wrapper = mount(AdminUsagePage, { attachTo: document.body })
    await flushPromises()
    get.mockClear()

    await wrapper.findAll('.usage-pager button')[1].trigger('click')
    await flushPromises()
    expect(get).toHaveBeenCalledTimes(1)
    expect((get.mock.calls[0][1] as { params: Record<string, unknown> }).params.page).toBe(2)
  })
})
