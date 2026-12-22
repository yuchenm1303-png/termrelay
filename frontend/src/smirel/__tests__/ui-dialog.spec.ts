import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import UiDialog from '../components/ui/UiDialog.vue'

const mounted: VueWrapper[] = []
function mountDialog(props: Record<string, unknown> = {}) {
  const open = ref(false)
  const onClose = vi.fn(() => { open.value = false })
  const wrapper = mount(defineComponent({
    setup: () => () => [
      h('button', { class: 'trigger' }, 'open'),
      h(UiDialog, { open: open.value, class: 'backdrop', onClose, ...props }, () =>
        h('section', { role: 'dialog' }, [h('button', { class: 'first' }), h('input'), h('button', { class: 'last' })])),
    ],
  }), { attachTo: document.body, global: { stubs: { transition: false } } })
  mounted.push(wrapper)
  // jsdom has no layout, so every element would count as hidden.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  return { wrapper, open, onClose }
}
const press = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  ;(document.activeElement || document.body).dispatchEvent(event)
}

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  vi.restoreAllMocks()
})

describe('UiDialog', () => {
  it('moves focus in, locks the page, and undoes both on Escape', async () => {
    const { wrapper, open, onClose } = mountDialog()
    const trigger = wrapper.get('.trigger').element as HTMLElement
    trigger.focus()
    open.value = true
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('input').element)
    expect(document.documentElement.style.overflow).toBe('hidden')
    press('Escape')
    await nextTick()
    expect(onClose).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(trigger)
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('keeps Tab inside the panel in both directions', async () => {
    const { wrapper, open } = mountDialog()
    open.value = true
    await nextTick()
    ;(wrapper.get('.last').element as HTMLElement).focus()
    press('Tab')
    expect(document.activeElement).toBe(wrapper.get('.first').element)
    press('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(wrapper.get('.last').element)
  })

  it('sends Escape only to the topmost dialog', async () => {
    const lower = mountDialog()
    const upper = mountDialog()
    lower.open.value = true
    await nextTick()
    upper.open.value = true
    await nextTick()
    press('Escape')
    await nextTick()
    expect(upper.onClose).toHaveBeenCalledOnce()
    expect(lower.onClose).not.toHaveBeenCalled()
    expect(document.documentElement.style.overflow).toBe('hidden')
  })

  it('closes on a backdrop click but not on a drag that began in the panel', async () => {
    const { wrapper, open, onClose } = mountDialog()
    open.value = true
    await nextTick()
    await wrapper.get('input').trigger('mousedown')
    await wrapper.get('.backdrop').trigger('click')
    expect(onClose).not.toHaveBeenCalled()
    await wrapper.get('.backdrop').trigger('mousedown')
    await wrapper.get('.backdrop').trigger('click')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('can ignore the backdrop', async () => {
    const { wrapper, open, onClose } = mountDialog({ closeOnBackdrop: false })
    open.value = true
    await nextTick()
    await wrapper.get('.backdrop').trigger('click')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('is the only way pages and components build a backdrop', () => {
    for (const dir of ['pages', 'components']) {
      const root = resolve(process.cwd(), 'src/smirel', dir)
      for (const file of readdirSync(root).filter((name) => name.endsWith('.vue'))) {
        expect(readFileSync(resolve(root, file), 'utf8'), file)
          .not.toMatch(/<div[^>]*class="[^"]*(?:overlay|backdrop|modal-mask)/)
      }
    }
  })
})
