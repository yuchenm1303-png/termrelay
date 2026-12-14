import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import UserAffiliatePage from '../pages/UserAffiliatePage.vue'
import AdminAffiliateRecordsPage from '../pages/AdminAffiliateRecordsPage.vue'
import { api } from '../core/api'
import { captureReferral, clearReferral, inviteLink, storedReferral } from '../core/referral'
import { featureVisible, publicFlags } from '../core/feature-flags'

vi.mock('../core/api', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))
vi.mock('../core/session', () => ({ restoreSession: vi.fn() }))

const get = vi.mocked(api.get)
const post = vi.mocked(api.post)
const put = vi.mocked(api.put)

const detail = {
  aff_code: 'ALICE42', aff_count: 2, aff_quota: 12.5, aff_frozen_quota: 3, aff_history_quota: 20,
  effective_rebate_rate_percent: 10,
  invitees: [{ user_id: 9, email: 'bob@example.test', created_at: '2026-11-01T00:00:00Z', total_rebate: 8 }],
}

describe('referral capture', () => {
  beforeEach(() => { localStorage.clear() })

  it('remembers a well-formed code from ?aff= and ignores junk', () => {
    captureReferral({ aff: 'not a code!' })
    expect(storedReferral()).toBe('')
    captureReferral({ aff: 'alice42' })
    expect(storedReferral()).toBe('ALICE42')
    clearReferral()
    expect(storedReferral()).toBe('')
    expect(inviteLink('ALICE42', 'https://relay.example')).toBe('https://relay.example/register?aff=ALICE42')
  })

  it('expires the remembered code after 30 days', () => {
    localStorage.setItem('smirel:aff_code', JSON.stringify({ code: 'OLD', at: Date.now() - 31 * 86_400_000 }))
    expect(storedReferral()).toBe('')
    expect(localStorage.getItem('smirel:aff_code')).toBeNull()
  })

  it('hides the sidebar entry until the public switch is on', () => {
    publicFlags.affiliate_enabled = false
    expect(featureVisible('affiliate')).toBe(false)
    expect(featureVisible('orders')).toBe(true)
    publicFlags.affiliate_enabled = true
    expect(featureVisible('affiliate')).toBe(true)
  })
})

describe('user affiliate page', () => {
  beforeEach(() => { get.mockReset(); post.mockReset() })
  afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })

  it('says the feature is closed without calling /user/aff', async () => {
    get.mockResolvedValue({ data: { affiliate_enabled: false } } as never)
    const wrapper = mount(UserAffiliatePage)
    await flushPromises()
    expect(wrapper.text()).toContain('邀请返利暂未开放')
    expect(get).toHaveBeenCalledTimes(1)
  })

  it('shows the invite link and transfers the available rebate', async () => {
    get.mockImplementation(async (url: string) => {
      if (url === '/settings/public') return { data: { affiliate_enabled: true } } as never
      if (url === '/user/aff') return { data: detail } as never
      throw new Error('unexpected ' + url)
    })
    post.mockResolvedValue({ data: { transferred_quota: 12.5, balance: 40 } } as never)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const wrapper = mount(UserAffiliatePage)
    await flushPromises()
    expect((wrapper.find('.invite-row input').element as HTMLInputElement).value).toMatch(/\/register\?aff=ALICE42$/)
    expect(wrapper.text()).toContain('10% 的返利')
    expect(wrapper.find('.invitees-table').text()).toContain('bob@example.test')

    await wrapper.findAll('.ct-stat button').find((b) => b.text() === '转入余额')!.trigger('click')
    await flushPromises()
    expect(post).toHaveBeenCalledWith('/user/aff/transfer')
    expect(wrapper.find('.ct-notice').text()).toContain('已转入 $12.50')
  })
})

describe('admin affiliate page', () => {
  const settings = {
    affiliate_enabled: false, affiliate_rebate_rate: 20, affiliate_rebate_freeze_hours: 0,
    affiliate_rebate_duration_days: 0, affiliate_rebate_per_invitee_cap: 0, site_name: 'untouched',
  }

  function mountAt(path: string) {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/admin/affiliates/invites', '/admin/affiliates/rebates', '/admin/affiliates/transfers']
        .map((p) => ({ path: p, component: AdminAffiliateRecordsPage })),
    })
    void router.push(path)
    return router.isReady().then(() => ({ router, wrapper: mount(AdminAffiliateRecordsPage, { global: { plugins: [router] } }) }))
  }

  beforeEach(() => {
    get.mockReset(); put.mockReset()
    get.mockImplementation(async (url: string) => {
      if (url === '/admin/settings') return { data: settings } as never
      if (url.startsWith('/admin/affiliates/')) {
        const item = url.endsWith('rebates')
          ? { inviter_email: 'alice@example.test', invitee_email: 'bob@example.test', out_trade_no: 'T-1', payment_type: 'alipay', order_status: 'paid', pay_amount: 100, rebate_amount: 10, created_at: '2026-11-02T00:00:00Z' }
          : { inviter_email: 'alice@example.test', invitee_id: 9, aff_code: 'ALICE42', total_rebate: 8, created_at: '2026-11-01T00:00:00Z' }
        return { data: { items: [item], total: 1, page: 1, page_size: 50, pages: 1 } } as never
      }
      throw new Error('unexpected ' + url)
    })
    put.mockResolvedValue({ data: {} } as never)
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('loads the tab from the route and switches tabs', async () => {
    const { router, wrapper } = await mountAt('/admin/affiliates/invites')
    await flushPromises()
    expect(get).toHaveBeenCalledWith('/admin/affiliates/invites', { params: { page: 1, page_size: 50 } })
    expect(wrapper.find('.affiliate-table tbody').text()).toContain('用户 #9')

    await router.push('/admin/affiliates/rebates')
    await flushPromises()
    expect(get).toHaveBeenLastCalledWith('/admin/affiliates/rebates', { params: { page: 1, page_size: 50 } })
    expect(wrapper.find('.affiliate-table tbody').text()).toContain('T-1')
    expect(wrapper.find('.affiliate-table tbody').text()).toContain('$10.00')
  })

  it('saves only the affiliate settings and rejects out-of-range values', async () => {
    const { wrapper } = await mountAt('/admin/affiliates/invites')
    await flushPromises()
    const form = wrapper.find('form.affiliate-settings')
    const inputs = form.findAll('input')
    await inputs[0].setValue(true)
    await inputs[1].setValue('150')
    await form.trigger('submit')
    await flushPromises()
    expect(put).not.toHaveBeenCalled()
    expect(wrapper.find('.ct-error').text()).toContain('0–100')

    await inputs[1].setValue('15')
    await inputs[3].setValue('90')
    await form.trigger('submit')
    await flushPromises()
    expect(put).toHaveBeenCalledWith('/admin/settings', {
      affiliate_enabled: true,
      affiliate_rebate_rate: 15,
      affiliate_rebate_freeze_hours: 0,
      affiliate_rebate_duration_days: 90,
      affiliate_rebate_per_invitee_cap: 0,
    })
    expect(publicFlags.affiliate_enabled).toBe(true)
    expect(wrapper.find('.ct-notice').text()).toContain('已保存')
  })
})
