// The side panel of the Edit and Mapper tabs, as on firmware 4's page: Preview | Reference sub-tabs. Reference is
// ElectroMage's documentation as a Pixelblaze 4.0 ships it in its own page (the Pixelblaze Language Reference on
// Edit, the Pixel Mapper Reference on Mapper; bundled in referenceDocs.json), with a table-of-contents button and a
// heading search.

import { el } from './dom.ts'
import docs from './referenceDocs.json'

const TITLES: Record<string, [string, string]> = {
  language: ['Pixelblaze Language Reference', docs.language],
  mapper: ['Pixel Mapper Reference', docs.mapper],
}

const ICON_LIST =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3h10v1.6H5zm0 4.2h10v1.6H5zm0 4.2h10V13H5zM1.5 2.8h2v2h-2zm0 4.2h2v2h-2zm0 4.2h2v2h-2z"/></svg>'
const ICON_SEARCH =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.7 10.3a6 6 0 1 0-1.4 1.4l3.6 3.6 1.4-1.4zM6.5 11a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z"/></svg>'

function iconButton(svg: string, label: string): HTMLButtonElement {
  const b = el('button', { cls: 'iconbtn', type: 'button', title: label })
  b.setAttribute('aria-label', label)
  b.innerHTML = svg
  return b
}

/** Fill a Reference panel: its title bar, the heading search and the document. */
function buildReference(host: HTMLElement, which: string): void {
  const [title, html] = TITLES[which] ?? TITLES.language
  const toc = iconButton(ICON_LIST, 'Table of contents')
  const find = iconButton(ICON_SEARCH, 'Search headings')
  find.setAttribute('aria-expanded', 'false')
  const head = el('div', { cls: 'refhead' }, el('h2', { textContent: title }), toc, find)
  const search = el('input', { type: 'search', placeholder: 'Search headings', cls: 'refsearch' })
  search.setAttribute('aria-label', 'Search headings')
  search.hidden = true
  const hits = el('ul', { cls: 'refhits' })
  hits.hidden = true
  const body = el('div', { cls: 'refdoc' })
  body.innerHTML = html // bundled documentation, not user input
  host.append(head, search, hits, body)

  const goTo = (target: Element | null) => {
    if (!target) return
    body.scrollTop += target.getBoundingClientRect().top - body.getBoundingClientRect().top - 4
  }
  // In-page links (the table of contents) scroll the document, not the window, and never change the address.
  body.addEventListener('click', (e) => {
    const a = (e.target as Element).closest('a')
    const href = a?.getAttribute('href') ?? ''
    if (!href.startsWith('#')) return
    e.preventDefault()
    goTo(body.querySelector(`[id="${CSS.escape(href.slice(1))}"]`))
  })
  toc.addEventListener('click', () => {
    search.hidden = true
    hits.hidden = true
    find.setAttribute('aria-expanded', 'false')
    find.classList.remove('active')
    body.scrollTop = 0
  })
  const headings = [...body.querySelectorAll<HTMLElement>('h1[id], h2[id], h3[id], h4[id]')]
  const showHits = () => {
    const q = search.value.trim().toLowerCase()
    hits.textContent = ''
    hits.hidden = !q
    if (!q) return
    const found = headings.filter((h) => (h.textContent ?? '').toLowerCase().includes(q))
    if (!found.length) hits.append(el('li', { cls: 'muted small', textContent: `No headings match "${q}".` }))
    for (const h of found.slice(0, 60)) {
      const b = el('button', {
        type: 'button',
        cls: 'refhit lvl' + h.tagName.slice(1),
        textContent: h.textContent ?? '',
      })
      b.addEventListener('click', () => goTo(h))
      hits.append(el('li', {}, b))
    }
  }
  search.addEventListener('input', showHits)
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') find.click()
  })
  find.addEventListener('click', () => {
    const open = search.hidden
    search.hidden = !open
    find.setAttribute('aria-expanded', String(open))
    find.classList.toggle('active', open)
    if (open) search.focus()
    else {
      search.value = ''
      showHits()
    }
  })
}

/** The Preview | Reference sub-tabs of each side panel. */
export function setupSidePanels(): void {
  for (const side of document.querySelectorAll<HTMLElement>('[data-side-host]')) {
    const tabs = side.querySelectorAll<HTMLButtonElement>(':scope > .subtabs button[data-side]')
    const panels = side.querySelectorAll<HTMLElement>(':scope > [data-sidepanel]')
    const key = `pbemu:side:${side.dataset.sideHost}`
    const show = (name: string) => {
      for (const b of tabs) {
        b.classList.toggle('active', b.dataset.side === name)
        b.setAttribute('aria-selected', String(b.dataset.side === name))
      }
      for (const p of panels) {
        p.hidden = p.dataset.sidepanel !== name
        if (!p.hidden && p.dataset.reference && !p.childElementCount) buildReference(p, p.dataset.reference)
      }
      try {
        sessionStorage.setItem(key, name)
      } catch {
        /* storage blocked */
      }
    }
    for (const b of tabs) b.addEventListener('click', () => show(b.dataset.side ?? 'preview'))
    let start = 'preview'
    try {
      start = sessionStorage.getItem(key) ?? 'preview'
    } catch {
      /* storage blocked */
    }
    show(start === 'reference' ? 'reference' : 'preview')
  }
}
