import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AsyncDataReveal from '../components/AsyncDataReveal.vue'

function mountDeferredRegion(initialData: boolean) {
  const dataReady = ref(initialData)
  const Host = defineComponent({
    setup: () => () => h(AsyncDataReveal, { ready: dataReady.value }, {
      loading: () => h('div', { class: 'placeholder' }, 'waiting for response'),
      default: () => h('div', { class: 'real-cards' }, 'server result'),
    }),
  })
  return { wrapper: mount(Host), dataReady }
}

async function expectRealCards(wrapper: ReturnType<typeof mountDeferredRegion>['wrapper']) {
  await vi.waitFor(async () => {
    await nextTick()
    expect(wrapper.find('.real-cards').exists()).toBe(true)
  })
}

describe('async data readiness', () => {
  it('shows the placeholder until data arrives, then reveals at once', async () => {
    const { wrapper, dataReady } = mountDeferredRegion(false)
    expect(wrapper.find('.placeholder').exists()).toBe(true)
    expect(wrapper.find('.real-cards').exists()).toBe(false)
    dataReady.value = true
    await expectRealCards(wrapper)
    expect(wrapper.find('.placeholder').exists()).toBe(false)
  })

  it('never makes ready data wait for the route animation', () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
    expect(read('src/smirel/components/AsyncDataReveal.vue')).not.toContain('inject(')
    expect(read('src/App.vue')).not.toContain('workspaceRouteSettled')
  })

  it('preserves usable content when a refresh starts', async () => {
    const { wrapper, dataReady } = mountDeferredRegion(true)
    await expectRealCards(wrapper)
    dataReady.value = false
    await nextTick()
    expect(wrapper.find('.real-cards').exists()).toBe(true)
    expect(wrapper.find('.placeholder').exists()).toBe(false)
  })

  it('puts all four async card regions behind explicit initial loading state', () => {
    const read = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8')
    for (const name of ['ApiKeysPage', 'UserUsagePage', 'ModelCatalogPage', 'AdminOverviewPage']) {
      const page = read(`src/smirel/pages/${name}.vue`)
      expect(page, name).toContain('<AsyncDataReveal :ready="!loading"')
      expect(page, name).toContain('const loading = ref(true)')
    }
    const dashboard = read('src/smirel/components/UserDashboardPage.vue')
    expect(dashboard).toContain('<AsyncDataReveal :ready="ready" :content-motion="false"')
    const dashboardParent = read('src/smirel/pages/WorkspacePage.vue')
    expect(dashboardParent).toContain(':ready="dashboardReady"')
    const keyPage = read('src/smirel/pages/ApiKeysPage.vue')
    expect(keyPage).toContain('void loadGroupRates(requestId)')
    const keyPageInitialLoad = keyPage.split('async function loadPage()')[1]?.split('async function createKey()')[0]
    expect(keyPageInitialLoad).not.toContain('await api.get<Record<string, number>>(\'/groups/rates\')')
  })

  it('uses composited transitions and respects reduced motion', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/smirel/styles/async-data-motion.css'), 'utf8')
    expect(css).toMatch(/opacity 220ms[\s\S]*transform 280ms/)
    expect(css).not.toMatch(/filter:\s*blur\(/)
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
