// A short note at the bottom right that fades after a few seconds, like firmware 4's "Setting saved": for the
// result of something the user just did, or an error. Errors stay longer.

let box: HTMLElement | null = null

export function toast(text: string, kind: 'ok' | 'err' = 'ok'): void {
  if (!text) return
  if (!box) {
    box = document.createElement('div')
    box.className = 'toasts'
    box.setAttribute('role', 'status')
    document.body.append(box)
  }
  const t = document.createElement('div')
  t.className = `toast ${kind}`
  t.textContent = text
  box.append(t)
  window.setTimeout(() => t.classList.add('going'), kind === 'err' ? 6000 : 2500)
  window.setTimeout(() => t.remove(), kind === 'err' ? 6600 : 3100)
}
