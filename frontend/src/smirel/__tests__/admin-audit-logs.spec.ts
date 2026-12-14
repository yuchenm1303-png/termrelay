import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminAuditLogsPage from '../pages/AdminAuditLogsPage.vue'
import { api } from '../core/api'

vi.mock('../core/api', () => ({
  api: { get: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))

const get = vi.mocked(api.get)

const entry = {
  id: 41,
  created_at: '2026-12-14T08:30:00Z',
  actor_user_id: 1,
  actor_email: 'admin@example.test',
  actor_role: 'admin',
  auth_method: 'jwt',
  credential_masked: '',
  action: 'admin.payment.orders.simulate_paid',
  method: 'POST',
  path: '/api/v1/admin/payment/orders/:id/simulate-paid',
  request_id: 'req-1',
  client_ip: '203.0.113.9',
  user_agent: 'Mozilla/5.0',
  status_code: 200,
  latency_ms: 12,
}

describe('admin audit log viewer', () => {
  beforeEach(() => {
    get.mockReset()
    get.mockImplementation(async (url: string) => {
      if (url === '/admin/audit-logs') {
        return { data: { items: [entry], total: 51, page: 1, page_size: 50, pages: 2 } } as never
      }
      return { data: { ...entry, request_body: '{"reason":"offline transfer #A1","password":"***"}', extra: { deleted_rows: 3 } } } as never
    })
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('lists entries and maps filters to the backend query', async () => {
    const wrapper = mount(AdminAuditLogsPage, { attachTo: document.body })
    await flushPromises()

    expect(get).toHaveBeenCalledWith('/admin/audit-logs', { params: { page: 1, page_size: 50 } })
    expect(wrapper.text()).toContain('admin.payment.orders.simulate_paid')
    expect(wrapper.text()).toContain('共 51 条 · 第 1 / 2 页')

    await wrapper.find('input[type="search"]').setValue('  simulate  ')
    const selects = wrapper.findAll('select')
    await selects[0].setValue('POST')
    await selects[1].setValue('false')
    await selects[2].setValue('admin_api_key')
    const dates = wrapper.findAll('input[type="date"]')
    await dates[0].setValue('2026-12-01')
    await dates[1].setValue('2026-12-14')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    const params = get.mock.calls.at(-1)![1]!.params as Record<string, string | number>
    expect(params).toMatchObject({ page: 1, page_size: 50, q: 'simulate', method: 'POST', success: 'false', auth_method: 'admin_api_key' })
    expect(new Date(String(params.start_time)).getTime()).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).getTime())
    expect(new Date(String(params.end_time)).getTime()).toBe(new Date(2026, 11, 14, 23, 59, 59, 999).getTime())

    const next = wrapper.findAll('.audit-pager button')[1]
    await next.trigger('click')
    await flushPromises()
    expect((get.mock.calls.at(-1)![1]!.params as Record<string, unknown>).page).toBe(2)
    wrapper.unmount()
  })

  it('opens a detail drawer with the redacted request body', async () => {
    const wrapper = mount(AdminAuditLogsPage, { attachTo: document.body })
    await flushPromises()
    await wrapper.find('tbody tr').trigger('click')
    await flushPromises()

    expect(get).toHaveBeenCalledWith('/admin/audit-logs/41')
    const drawer = document.querySelector('.audit-drawer')
    expect(drawer).not.toBeNull()
    expect(drawer!.textContent).toContain('offline transfer #A1')
    expect(drawer!.textContent).toContain('"deleted_rows": 3')
    expect(drawer!.textContent).toContain('203.0.113.9')
    wrapper.unmount()
  })
})
