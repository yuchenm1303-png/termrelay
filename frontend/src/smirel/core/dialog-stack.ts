// Dialogs can stack (e.g. step-up verification above an editor). Only the top
// one reacts to the keyboard, and the page unlocks once the last one closes.
const stack: symbol[] = []

export const isTopDialog = (id: symbol) => stack[stack.length - 1] === id

export function pushDialog(id: symbol) {
  if (stack.includes(id)) return
  if (!stack.length) {
    const root = document.documentElement
    // Keep the scrollbar's space so the page does not shift sideways.
    if (window.innerWidth > root.clientWidth) root.style.setProperty('scrollbar-gutter', 'stable')
    root.style.overflow = 'hidden'
  }
  stack.push(id)
}

export function removeDialog(id: symbol) {
  const index = stack.indexOf(id)
  if (index < 0) return
  stack.splice(index, 1)
  if (!stack.length) {
    document.documentElement.style.overflow = ''
    document.documentElement.style.removeProperty('scrollbar-gutter')
  }
}
