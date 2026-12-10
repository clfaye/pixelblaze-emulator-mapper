// Firmware 4's sub-tabs over one long column (its Settings and Controls tabs): every section is on the page; the
// sub-tab bar sticks under the header, a click scrolls to that section, and scrolling lights the sub-tab of the
// section at the top. Sections are <section class="v4sec" data-sub="Label">; several sections may share a label
// (the first is the one scrolled to). Hidden sections get no sub-tab. Also the small builders for firmware 4's
// field layout: a heading with a rule, a label above the control and a grey hint below.

import { el } from './dom.ts'

export interface SubTabs {
  /** Rebuild the bar from the sections now shown (call after showing or hiding some). */
  refresh(): void
}

export function subTabs(page: HTMLElement, nav: HTMLElement): SubTabs {
  let quietUntil = 0
  let labels: string[] = []
  const shown = (): HTMLElement[] =>
    [...page.querySelectorAll<HTMLElement>('section.v4sec[data-sub]')].filter((s) => s.offsetParent !== null)
  const pinH = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pin-h')) || 0
  const setActive = (label: string) => {
    for (const b of nav.querySelectorAll<HTMLButtonElement>('button'))
      b.classList.toggle('active', b.dataset.sub === label)
  }
  const go = (label: string) => {
    const sec = shown().find((s) => s.dataset.sub === label)
    if (!sec) return
    setActive(label)
    quietUntil = Date.now() + 1000
    const top = sec.getBoundingClientRect().top + window.scrollY - pinH() - nav.offsetHeight - 8
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }
  const spy = () => {
    if (page.hidden || Date.now() < quietUntil || !labels.length) return
    const line = pinH() + nav.offsetHeight + 24
    let at = labels[0]!
    for (const s of shown()) if (s.getBoundingClientRect().top <= line) at = s.dataset.sub!
    // At the very bottom, the last section counts even if it can't reach the top.
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) at = labels.at(-1)!
    setActive(at)
  }
  window.addEventListener('scroll', spy, { passive: true })
  return {
    refresh() {
      labels = [...new Set(shown().map((s) => s.dataset.sub!))]
      const was = nav.querySelector<HTMLButtonElement>('button.active')?.dataset.sub
      nav.replaceChildren(
        ...labels.map((l) => {
          const b = el('button', { type: 'button', textContent: l })
          b.dataset.sub = l
          b.addEventListener('click', () => go(l))
          return b
        })
      )
      setActive(was && labels.includes(was) ? was : (labels[0] ?? ''))
      spy()
    },
  }
}

/** A section: heading with a rule, then its fields. */
export function section(label: string, title: string, ...kids: (Node | string)[]): HTMLElement {
  const s = el('section', { cls: 'v4sec' }, el('h4', { textContent: title }), ...kids)
  s.dataset.sub = label
  return s
}

/** A field: label above, the control, a grey hint below. */
export function field(label: string, control: HTMLElement, hint?: string | Node, forId?: string): HTMLElement {
  const f = el('div', { cls: 'v4field' })
  f.append(el('label', { textContent: label, htmlFor: forId ?? control.id ?? '' }), control)
  if (hint) f.append(el('p', { cls: 'v4hint' }, hint))
  return f
}

/** A checkbox field: the box and its label on one line, a hint below. */
export function checkField(label: string, box: HTMLInputElement, hint?: string | Node): HTMLElement {
  const f = el('div', { cls: 'v4field' }, el('label', { cls: 'v4check' }, box, ` ${label}`))
  if (hint) f.append(el('p', { cls: 'v4hint' }, hint))
  return f
}

export const hint = (text: string | Node, cls = ''): HTMLElement => el('p', { cls: `v4hint ${cls}`.trim() }, text)
