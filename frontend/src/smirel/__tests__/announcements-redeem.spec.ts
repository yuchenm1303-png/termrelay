import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AdminAnnouncementsPage from '../pages/AdminAnnouncementsPage.vue'
import UserAnnouncementsPage from '../pages/UserAnnouncementsPage.vue'
import UserRedeemPage from '../pages/UserRedeemPage.vue'
import { api } from '../core/api'

vi.mock('../core/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))
vi.mock('../core/session', () => ({ restoreSession: vi.fn(async () => undefined) }))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)
const put = vi.mocked(api.put)

beforeEach(() => {
  get.mockReset(); post.mockReset(); put.mockReset()
})
afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('admin announcements', () => {
  const draft = { id: 3, title: '维护通知', content: '周六凌晨维护', status: 'draft', notify_mode: 'silent', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }
  const targeted = { ...draft, id: 4, title: '定向', status: 'active', targeting: { any_of: [{ all_of: [{ type: 'balance' }] }] } }

  beforeEach(() => {
    get.mockResolvedValue({ data: { items: [draft, targeted], total: 2, page: 1, page_size: 20, pages: 1 } } as never)
  })

  it('creates with unix-second times and validates the window', async () => {
    post.mockResolvedValue({ data: {} } as never)
    const wrapper = mount(AdminAnnouncementsPage, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.findAll('tbody tr')[1].text()).toContain('定向用户')

    await wrapper.find('.ct-heading-actions .primary').trigger('click')
    const modal = () => document.querySelector('.announcement-editor') as HTMLElement
    const set = (selector: string, value: string, index = 0) => {
      const el = modal().querySelectorAll(selector)[index] as HTMLInputElement
      el.value = value
      el.dispatchEvent(new Event('input'))
    }
    set('input[type="text"]', '新功能上线')
    set('textarea', '支持批量兑换码')
    set('input[type="datetime-local"]', '2026-12-20T10:00', 0)
    set('input[type="datetime-local"]', '2026-12-19T10:00', 1)
    await flushPromises()
    ;(modal().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(modal().textContent).toContain('结束时间必须晚于开始时间')
    expect(post).not.toHaveBeenCalled()

    set('input[type="datetime-local"]', '', 1)
    await flushPromises()
    ;(modal().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/admin/announcements', {
      title: '新功能上线', content: '支持批量兑换码', status: 'draft', notify_mode: 'silent',
      starts_at: Math.floor(new Date('2026-12-20T10:00').getTime() / 1000), ends_at: 0,
    })
  })

  it('publishes a draft and never sends targeting on edit', async () => {
    put.mockResolvedValue({ data: {} } as never)
    const wrapper = mount(AdminAnnouncementsPage, { attachTo: document.body })
    await flushPromises()
    await wrapper.findAll('tbody tr')[0].findAll('button').find((b) => b.text() === '发布')!.trigger('click')
    await flushPromises()
    expect(put).toHaveBeenCalledWith('/admin/announcements/3', { status: 'active' })

    await wrapper.findAll('tbody tr')[1].findAll('button').find((b) => b.text() === '编辑')!.trigger('click')
    expect(document.querySelector('.announcement-editor')!.textContent).toContain('定向条件，保存时保持不变')
    ;(document.querySelector('.announcement-editor form') as HTMLFormElement).dispatchEvent(new Event('submit'))
    await flushPromises()
    const [, body] = put.mock.calls[1] as [string, Record<string, unknown>]
    expect(body).not.toHaveProperty('targeting')
  })
})

describe('user announcements', () => {
  it('marks an announcement read when opened and renders content as text', async () => {
    get.mockResolvedValue({ data: [
      { id: 1, title: '价格调整', content: '<b>新价格</b>\n明日生效', created_at: '2026-12-10T00:00:00Z' },
      { id: 2, title: '旧公告', content: 'x', read_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' },
    ] } as never)
    post.mockResolvedValue({ data: {} } as never)
    const wrapper = mount(UserAnnouncementsPage, { attachTo: document.body })
    await flushPromises()
    expect(wrapper.findAll('.announcement.unread')).toHaveLength(1)

    await wrapper.find('.announcement-head').trigger('click')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/announcements/1/read')
    expect(wrapper.find('.announcement-body').text()).toContain('<b>新价格</b>')
    expect(wrapper.find('.announcement-body b').exists()).toBe(false)
    expect(wrapper.findAll('.announcement.unread')).toHaveLength(0)
  })
})

describe('user redeem', () => {
  it('redeems, shows what was credited, and maps backend reasons', async () => {
    get.mockResolvedValue({ data: [] } as never)
    post.mockResolvedValueOnce({ data: { id: 1, code: 'TR-1', type: 'balance', value: 25, status: 'used' } } as never)
    const wrapper = mount(UserRedeemPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.find('input').setValue('  TR-1 ')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/redeem', { code: 'TR-1' })
    expect(wrapper.find('.ct-notice').text()).toContain('余额 +$25.00')

    post.mockRejectedValueOnce({ response: { data: { code: 409, reason: 'REDEEM_CODE_USED', message: 'redeem code already used' } } })
    await wrapper.find('input').setValue('TR-1')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.ct-error').text()).toBe('这个兑换码已经被使用过了')
  })
})
