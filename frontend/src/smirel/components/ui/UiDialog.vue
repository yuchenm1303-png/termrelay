<script setup lang="ts">
import { onBeforeUnmount, watch } from 'vue'
import { isTopDialog, pushDialog, removeDialog } from '../../core/dialog-stack'

// Renders the backdrop; the slot holds exactly one panel element. Callers keep
// their own backdrop class, so each dialog's look is unchanged.
defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<{ open: boolean; closeOnBackdrop?: boolean }>(), { closeOnBackdrop: true })
const emit = defineEmits<{ close: [] }>()

const TEXT_FIELDS = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not(:disabled), textarea:not(:disabled), select:not(:disabled)'
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const id = Symbol('dialog')
let overlay: HTMLElement | null = null
let returnFocus: HTMLElement | null = null
let pressStartedInside = false

const visible = (element: HTMLElement) => element.getClientRects().length > 0

function onEnter(element: Element) {
  overlay = element as HTMLElement
  const panel = overlay.querySelector<HTMLElement>('[role="dialog"]') || overlay.firstElementChild as HTMLElement | null
  if (!panel) return
  if (!panel.hasAttribute('role')) {
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    const heading = panel.querySelector('h2, h3')?.textContent?.trim()
    if (heading) panel.setAttribute('aria-label', heading)
  }
  panel.dataset.dialogPanel = ''
  if (!panel.hasAttribute('tabindex')) panel.tabIndex = -1
  if (overlay.contains(document.activeElement)) return
  // On touch screens, focusing a field would pop the keyboard over the dialog.
  const field = window.matchMedia?.('(pointer: coarse)').matches
    ? undefined
    : Array.from(panel.querySelectorAll<HTMLElement>(TEXT_FIELDS)).find(visible)
  ;(field || panel).focus({ preventScroll: true })
}

function trapTab(event: KeyboardEvent) {
  if (!overlay) return
  const items = Array.from(overlay.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible)
  if (!items.length) return event.preventDefault()
  const active = document.activeElement as HTMLElement | null
  // Teleported menus (UiSelect) manage their own keyboard focus.
  if (active && active !== document.body && !overlay.contains(active)) return
  const index = active ? items.indexOf(active) : -1
  const target = event.shiftKey
    ? (index <= 0 ? items[items.length - 1] : null)
    : (index === items.length - 1 || !overlay.contains(active) ? items[0] : null)
  if (!target) return
  event.preventDefault()
  target.focus()
}

function onKeydown(event: KeyboardEvent) {
  if (!isTopDialog(id) || event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  } else if (event.key === 'Tab') trapTab(event)
}

function onBackdropPress(event: MouseEvent) { pressStartedInside = event.target !== event.currentTarget }
function onBackdropClick() {
  // A text selection dragged out of the panel must not dismiss the form.
  if (props.closeOnBackdrop && !pressStartedInside) emit('close')
  pressStartedInside = false
}

function activate() {
  returnFocus = document.activeElement as HTMLElement | null
  pushDialog(id)
  document.addEventListener('keydown', onKeydown)
}

function deactivate() {
  removeDialog(id)
  document.removeEventListener('keydown', onKeydown)
  overlay = null
  if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus({ preventScroll: true })
  returnFocus = null
}

watch(() => props.open, (open, previous) => {
  if (open) activate()
  else if (previous) deactivate()
}, { immediate: true })
onBeforeUnmount(() => { if (props.open) deactivate() })
</script>

<template>
  <Transition name="ui-dialog" appear @enter="onEnter">
    <div v-if="open" v-bind="$attrs" data-dialog-overlay role="presentation" @mousedown="onBackdropPress" @click.self="onBackdropClick">
      <slot />
    </div>
  </Transition>
</template>
