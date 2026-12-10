// Small line icons for the Patterns tab, in the spirit of the icons on firmware 4's page (add, edit, copy, download,
// delete, drag handle, the sequencer's restart / previous / play / pause / next, its timer and crossfade boxes). Drawn
// here as 16x16 SVG so the page needs no icon font. Markup can ask for one with data-icon="name" (fillIcons).

const SVG = 'http://www.w3.org/2000/svg'

/** Each icon: stroked paths, and optional filled paths. */
const ICONS: Record<string, { s?: string; f?: string }> = {
  plus: { s: 'M8 3v10M3 8h10' },
  pencil: { s: 'M10.8 2.7l2.5 2.5L5.6 12.9 2.6 13.4l.5-3z M9.3 4.2l2.5 2.5' },
  copy: { s: 'M5.5 5.5h7v8h-7z M3.5 10.5v-8h7' },
  download: { s: 'M8 2.5v7.5M4.8 7l3.2 3.2L11.2 7 M3 13h10' },
  trash: { s: 'M2.8 4.3h10.4 M6.3 4.3V2.8h3.4v1.5 M4.2 4.3l.7 9h6.2l.7-9 M6.7 6.7v4.3M9.3 6.7v4.3' },
  grip: {
    f: 'M5.2 3.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0M8.8 3.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0M5.2 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0M8.8 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0M5.2 12.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0M8.8 12.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  },
  arrowUp: { s: 'M8 13.5V3M3.8 7.2L8 3l4.2 4.2' },
  dash: { s: 'M3.5 8h9' },
  search: { s: 'M6.8 2.5a4.3 4.3 0 1 0 0 8.6 4.3 4.3 0 1 0 0-8.6z M10 10l3.8 3.8' },
  skipStart: { s: 'M3.8 3.5v9', f: 'M12.5 3.6v8.8L5.6 8z' },
  rewind: { f: 'M8 4v8L2.5 8z M14 4v8L8.5 8z' },
  play: { f: 'M4.5 3v10l8.5-5z' },
  pause: { f: 'M4.3 3h2.6v10H4.3z M9.1 3h2.6v10H9.1z' },
  fastForward: { f: 'M2 4v8l5.5-4z M8 4v8l5.5-4z' },
  stopwatch: { s: 'M8 4a4.8 4.8 0 1 0 0 9.6A4.8 4.8 0 1 0 8 4z M8 8.8V6.4 M6.3 1.8h3.4 M8 1.8V4' },
  film: { s: 'M2.5 2.8h11v10.4h-11z M5 2.8v10.4M11 2.8v10.4 M2.5 6.3H5M2.5 9.7H5M11 6.3h2.5M11 9.7h2.5' },
  dots: {
    f: 'M2.3 8a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0M6.7 8a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0M11.1 8a1.3 1.3 0 1 0 2.6 0 1.3 1.3 0 1 0-2.6 0',
  },
  // Into the library on this computer (a screen with an arrow coming down into it).
  toLibrary: { s: 'M2.3 4.5h11.4v7H2.3z M6 14h4 M8 11.5V14 M8 1.5v6M5.8 5.5L8 7.7l2.2-2.2' },
  // Share (three joined dots, as on firmware 4's page).
  share: {
    s: 'M5.3 7.2l5.2-2.6M5.3 8.8l5.2 2.6',
    f: 'M10.4 3.8a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M2 8a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0M10.4 12.2a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0',
  },
  // Onto the Pixelblaze (an arrow going up out of a board).
  toDevice: { s: 'M3 9.5h10v4H3z M5.5 11.5h1 M8 7.8V1.8M5.8 4L8 1.8 10.2 4' },
}

export type IconName = keyof typeof ICONS

/** A 16x16 icon in the current text colour. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('pt-icon')
  const d = ICONS[name]
  if (d?.s) {
    const p = document.createElementNS(SVG, 'path')
    p.setAttribute('d', d.s)
    p.setAttribute('fill', 'none')
    p.setAttribute('stroke', 'currentColor')
    p.setAttribute('stroke-width', '1.3')
    p.setAttribute('stroke-linecap', 'round')
    p.setAttribute('stroke-linejoin', 'round')
    svg.append(p)
  }
  if (d?.f) {
    const p = document.createElementNS(SVG, 'path')
    p.setAttribute('d', d.f)
    p.setAttribute('fill', 'currentColor')
    svg.append(p)
  }
  return svg
}

/** Put the icon into an element (replacing what it shows), e.g. Play and Pause on one button. */
export function setIcon(host: Element, name: IconName): void {
  if (host.getAttribute('data-icon-now') === name) return
  host.setAttribute('data-icon-now', name)
  host.querySelector(':scope > svg.pt-icon')?.remove()
  host.prepend(icon(name))
}

/** Fill every [data-icon] element under ``root`` with its icon (the page's markup asks for them this way). */
export function fillIcons(root: ParentNode = document): void {
  for (const e of root.querySelectorAll('[data-icon]')) {
    const name = e.getAttribute('data-icon')
    if (name && name in ICONS) setIcon(e, name)
  }
}

/** A row's icon button: the label is its tooltip and what screen readers say. Clicks don't reach the row. */
export function iconButton(
  name: IconName,
  label: string,
  onClick: () => void,
  opts: { disabled?: boolean; cls?: string } = {}
): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'iconbtn' + (opts.cls ? ' ' + opts.cls : '')
  b.title = label
  b.setAttribute('aria-label', label)
  b.disabled = !!opts.disabled
  b.append(icon(name))
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    onClick()
  })
  return b
}

/** A ⋯ menu of less common actions on a row (closes after a choice or a click elsewhere; see dom.ts's menu). */
export function moreMenu(label: string, items: [string, () => void, string?][]): HTMLElement {
  const box = document.createElement('details')
  box.className = 'menu pt-more'
  const summary = document.createElement('summary')
  summary.className = 'iconbtn'
  summary.title = label
  summary.setAttribute('aria-label', label)
  summary.append(icon('dots'))
  const list = document.createElement('div')
  for (const [text, fn, title] of items) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'btn xs'
    b.textContent = text
    b.title = title ?? ''
    b.addEventListener('click', (e) => {
      e.stopPropagation()
      box.open = false
      fn()
    })
    list.append(b)
  }
  box.addEventListener('click', (e) => e.stopPropagation()) // opening it doesn't play the row's pattern
  box.append(summary, list)
  return box
}
