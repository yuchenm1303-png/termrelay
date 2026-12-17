import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import CreativeCanvasPage from '../pages/CreativeCanvasPage.vue'
import { api } from '../core/api'
import { starterProject } from '../core/creative-canvas'

vi.mock('../core/api', () => ({
  previewMode: false,
  api: {
    get: vi.fn(async () => ({ data: [] })),
    post: vi.fn(),
    put: vi.fn(async () => ({ data: { version: 1 } })),
    delete: vi.fn(async () => ({ data: { deleted: true } })),
  },
  getErrorMessage: (error: unknown) => error instanceof Error ? error.message : String(error),
}))
const user = reactive({ id: 99, role: 'admin', email: 'test@example.invalid' })
vi.mock('../core/session', () => ({ useSession: () => ({ state: { user } }) }))

const mediaKey = { id: 47, name: 'Media', key: 'sk-qa-test-only', status: 'active',
  group_id: 30, group: { id: 30, name: 'cangyuan-media-sandbox', platform: 'openai' } }
const chatKey = { id: 48, name: 'Chat', key: 'sk-qa-chat-only', status: 'active',
  group_id: 31, group: { id: 31, name: 'anthropic-default', platform: 'composite' } }
const quote = {
  currency: 'USD', kind: 'image', model: 'gpt-image-2.6', api_key_id: 47, group_id: 30, units: 1,
  unit_sale_price_usd: '0.01', total_sale_usd: '0.01000000', tier: 'image-1', pricing_version: 'v1',
  approved: true, disclaimer: '',
}
const taskId = 'cyjob_' + 'b'.repeat(32)

function mountCanvas() {
  return mount(CreativeCanvasPage, {
    attachTo: document.body,
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } },
  })
}
function routeGets(extra: Record<string, unknown> = {}) {
  vi.mocked(api.get).mockImplementation(async (url) => {
    if (url === '/keys') return { data: [mediaKey, chatKey] } as never
    if (url in extra) return { data: extra[url as string] } as never
    return { data: [] } as never
  })
}
function json(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}
function stored() {
  return JSON.parse(localStorage.getItem('muxway.creation.projects.v1.user-99') || '{}') as {
    projects: Array<{ nodes: Array<Record<string, unknown>> }>
  }
}

describe('creative canvas generation hardening', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(api.post).mockImplementation(async () => ({ data: quote }) as never)
    vi.mocked(api.put).mockImplementation(async () => ({ data: { version: 1 } }) as never)
    vi.stubGlobal('confirm', vi.fn(() => true))
  })
  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('a rate-limited submission is a definite rejection and never locks the node', async () => {
    routeGets()
    const paid = vi.fn(async () => json(429, { error: { type: 'rate_limit_exceeded',
      message: 'group requests-per-minute limit exceeded' } }))
    vi.stubGlobal('fetch', paid)
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await wrapper.find('.cc-run-button').trigger('click')
    await flushPromises()
    expect(paid).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('每分钟请求数限制')
    expect(wrapper.text()).not.toContain('提交结果不确定')
    const run = wrapper.find('.cc-run-button')
    expect(run.attributes('disabled')).toBeUndefined()
    expect(stored().projects[0].nodes[1].status).toBe('idle')
    wrapper.unmount()
  })

  it('treats a pre-acceptance 503 marked submitted:false as safe to retry', async () => {
    routeGets()
    vi.stubGlobal('fetch', vi.fn(async () => json(503, { submitted: false,
      error: { type: 'media_error', message: 'No available media account for this group' } })))
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await wrapper.find('.cc-run-button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('上游账号')
    expect(stored().projects[0].nodes[1].status).toBe('idle')
    wrapper.unmount()
  })

  it('a 5xx without that marker stays locked, and the owner can unlock after checking usage', async () => {
    routeGets()
    vi.stubGlobal('fetch', vi.fn(async () => json(502, {})))
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await wrapper.find('.cc-run-button').trigger('click')
    await flushPromises()
    expect(stored().projects[0].nodes[1].status).toBe('submit_unknown')
    expect(wrapper.find('.cc-run-button').attributes('disabled')).toBeDefined()
    const unlock = wrapper.findAll('button').find(b => b.text().includes('解除锁定'))
    expect(unlock).toBeTruthy()
    await unlock!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.cc-run-button').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows the provider failure reason and refund, then allows generating again', async () => {
    routeGets()
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(202, { task_id: taskId, status: 'queued' })
      expect(url).toBe('/v1/images/generations/' + taskId)
      return json(200, { id: taskId, status: 'failed', refunded: true,
        error: { type: 'generation_failed', message: 'Prompt was blocked by content policy' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await wrapper.find('.cc-run-button').trigger('click')
    await flushPromises()
    const poll = wrapper.findAll('.cc-run-button').find(b => b.text().includes('查询'))
    await poll!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('内容未通过审核')
    expect(wrapper.text()).toContain('已退回')
    expect(wrapper.find('.cc-node-failure').exists()).toBe(true)
    const again = wrapper.find('.cc-run-button')
    expect(again.text()).toContain('重新生成')
    expect(again.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('records result expiry, offers a download link and hides the image once expired', async () => {
    routeGets()
    const expires = Math.floor(Date.now() / 1000) + 3600
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
      ? json(202, { task_id: taskId, status: 'queued' })
      : json(200, { id: taskId, status: 'completed', expires_at: expires,
        data: [{ url: 'https://tmp.example.org/0.png' }] })))
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await wrapper.find('.cc-run-button').trigger('click')
    await flushPromises()
    await wrapper.findAll('.cc-run-button').find(b => b.text().includes('查询'))!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.cc-node img').attributes('src')).toBe('https://tmp.example.org/0.png')
    expect(wrapper.find('.cc-task-info a').attributes('href')).toBe('https://tmp.example.org/0.png')
    expect(wrapper.text()).toContain('失效')
    expect(stored().projects[0].nodes[1].resultExpiresAt).toBe(expires)
    wrapper.unmount()

    const project = stored()
    project.projects[0].nodes[1].resultExpiresAt = 1000
    localStorage.setItem('muxway.creation.projects.v1.user-99', JSON.stringify(project))
    const reopened = mountCanvas()
    await flushPromises()
    expect(reopened.find('.cc-node img').exists()).toBe(false)
    expect(reopened.text()).toContain('结果链接已过期')
    reopened.unmount()
  })

  it('lists approved presets, applies one, and explains an ineligible key', async () => {
    routeGets({ '/creative/media/presets': { key_problem: '', presets: [
      { id: 'img-1', kind: 'image', model: 'gpt-image-2.6', options: { n: 1, size: '1024x1024' },
        needs_reference: false, tier: '1024', units: 1, unit_sale_price_usd: '0.04',
        total_sale_usd: '0.04000000', available: true },
      { id: 'vid-1', kind: 'video', model: 'omni-fast', options: {}, needs_reference: false,
        tier: '5s', units: 1, unit_sale_price_usd: '0.5', total_sale_usd: '0.50000000', available: true },
    ] } })
    const wrapper = mountCanvas()
    await flushPromises()
    await wrapper.findAll('.cc-node')[1].trigger('click')
    await flushPromises()
    const presetSelect = wrapper.findAll('.cc-inspector select')[0]
    expect(presetSelect.text()).toContain('gpt-image-2.6 (size=1024x1024) · $0.04')
    expect(presetSelect.text()).not.toContain('omni-fast')
    await presetSelect.setValue('img-1')
    await flushPromises()
    const options = wrapper.findAll('.cc-inspector textarea').find(t =>
      (t.element as HTMLTextAreaElement).value.includes('size'))
    expect(JSON.parse((options!.element as HTMLTextAreaElement).value)).toEqual({ n: 1, size: '1024x1024' })

    // The non-media key is labelled and explained, not silently unusable.
    const keySelect = wrapper.findAll('.cc-inspector select').at(-1)!
    expect(keySelect.text()).toContain('不支持生成')
    await keySelect.setValue('48')
    await flushPromises()
    expect(wrapper.text()).toContain('不是 OpenAI 平台')
    wrapper.unmount()
  })

  it('remembers the chosen key and resumes polling an in-flight task after reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const project = starterProject()
    project.nodes[2].taskId = taskId
    project.nodes[2].taskKeyId = 47
    project.nodes[2].status = 'in_progress'
    localStorage.setItem('muxway.creation.projects.v1.user-99', JSON.stringify({ activeId: project.id, projects: [project] }))
    localStorage.setItem('muxway.creation.key.v1:99', '48')
    routeGets()
    const polls = vi.fn(async () => json(200, { id: taskId, status: 'completed',
      video_url: 'https://tmp.example.org/v.mp4', expires_at: Math.floor(Date.now() / 1000) + 3600 }))
    vi.stubGlobal('fetch', polls)
    const wrapper = mountCanvas()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(10500)
    await flushPromises()
    expect(polls).toHaveBeenCalledWith('/v1/videos/' + taskId, expect.objectContaining({ method: 'GET' }))
    expect(stored().projects[0].nodes[2].status).toBe('completed')
    await wrapper.findAll('.cc-node')[2].trigger('click')
    expect((wrapper.findAll('.cc-inspector select').at(-1)!.element as HTMLSelectElement).value).toBe('48')
    wrapper.unmount()
  })

  it('places new nodes where they do not cover existing ones', async () => {
    routeGets()
    const wrapper = mountCanvas()
    await flushPromises()
    for (let i = 0; i < 4; i += 1) await wrapper.find('.cc-quick-add button').trigger('click')
    await new Promise(resolve => setTimeout(resolve, 500))
    const placed = stored().projects[0].nodes as Array<{ x: number; y: number }>
    for (let a = 0; a < placed.length; a += 1) {
      for (let b = a + 1; b < placed.length; b += 1) {
        const overlap = Math.abs(placed[a].x - placed[b].x) < 294 && Math.abs(placed[a].y - placed[b].y) < 236
        expect(overlap, `nodes ${a} and ${b} overlap`).toBe(false)
      }
    }
    wrapper.unmount()
  })
})
