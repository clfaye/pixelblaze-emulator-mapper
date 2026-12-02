// Small DOM helpers.

import { api, isDesktop } from './bridge.ts'

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {},
  ...kids: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  const { cls, ...rest } = props
  if (cls) e.className = cls
  Object.assign(e, rest)
  for (const k of kids) e.append(k)
  return e
}

/**
 * Save text to a file the user picks. In the desktop app this is a Save dialog (the window can't
 * download); in a browser it's a download. Resolves to where it was saved (desktop) or null.
 */
export async function download(name: string, text: string, type = 'text/plain'): Promise<string | null> {
  if (isDesktop()) return api().save_text(name, text)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
  return null
}

export const safeFile = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'pattern'

/** A small drop-down of buttons (closes after a choice or a click elsewhere). */
export function menu(label: string, items: [string, () => void, string?][], cls = ''): HTMLElement {
  const box = el('details', { cls: 'menu' })
  const summary = el('summary', { cls: 'btn xs ' + cls, textContent: label })
  const list = el('div')
  for (const [text, fn, title] of items) {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: text, title: title ?? '' })
    b.addEventListener('click', () => {
      box.open = false
      fn()
    })
    list.append(b)
  }
  box.append(summary, list)
  return box
}
// One listener closes any open menu when clicking elsewhere (menus are rebuilt often).
document.addEventListener('click', (e) => {
  for (const m of document.querySelectorAll<HTMLDetailsElement>('details.menu[open]'))
    if (!m.contains(e.target as Node)) m.open = false
})

/** Escape text for use inside innerHTML. */
export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
