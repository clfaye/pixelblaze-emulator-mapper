// The side panel of the Edit and Mapper tabs, as on firmware 4's page: Preview | Reference sub-tabs. Reference shows
// ElectroMage's documentation read from electromage.com when the pane opens (docs.py; nothing of it ships with the
// app, the user's choice 2026-12-10): the language reference on Edit (firmware 4's or firmware 3's, the one that
// fits what's picked first, the other a click away), the mapping guide on Mapper. A table-of-contents button and a
// heading search help find things; links open in the browser, as does the picked Pixelblaze's own page. Without the
// desktop app or a connection (and no saved copy), it shows the links instead.

import { api, isDesktop, message, type ReferenceDoc } from './bridge.ts'
import { connection } from './connection.ts'
import { el } from './dom.ts'
import { emuMode } from './emuFirmware.ts'
import { type RefLink, referenceLinks } from './referenceLinks.ts'
import { onTargetChange, target } from './target.ts'

const ICON_LIST =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3h10v1.6H5zm0 4.2h10v1.6H5zm0 4.2h10V13H5zM1.5 2.8h2v2h-2zm0 4.2h2v2h-2zm0 4.2h2v2h-2z"/></svg>'
const ICON_SEARCH =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.7 10.3a6 6 0 1 0-1.4 1.4l3.6 3.6 1.4-1.4zM6.5 11a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z"/></svg>'

const loaded = new Map<string, Promise<ReferenceDoc>>() // per page, for this session
/** The page each pane shows (the language pane can switch between firmware 4's and 3's). */
const chosen = new Map<string, string>()

function iconButton(svg: string, label: string): HTMLButtonElement {
  const b = el('button', { cls: 'iconbtn', type: 'button', title: label })
  b.setAttribute('aria-label', label)
  b.innerHTML = svg
  return b
}

function link(l: RefLink): HTMLAnchorElement {
  const a = el('a', { textContent: l.text })
  a.href = l.href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

function linkList(links: RefLink[]): HTMLElement {
  const list = el('ul', { cls: 'reflinks' })
  for (const l of links) list.append(el('li', {}, link(l), el('div', { cls: 'small muted', textContent: l.note })))
  return list
}

/** The heading search and table-of-contents button over a shown document. */
function wireSearch(
  toc: HTMLButtonElement,
  find: HTMLButtonElement,
  search: HTMLInputElement,
  hits: HTMLElement,
  body: HTMLElement
): void {
  // Scroll the document only (scrollIntoView would move the whole window too).
  const goTo = (h: HTMLElement) => {
    body.scrollTop += h.getBoundingClientRect().top - body.getBoundingClientRect().top - 4
    search.value = ''
    hits.hidden = true
  }
  toc.addEventListener('click', () => {
    // The document's own table of contents when it has one (the language references), else its top.
    const contents = [...body.querySelectorAll<HTMLElement>('h1, h2')].find((h) =>
      /contents/i.test(h.textContent ?? '')
    )
    body.scrollTop = 0
    if (contents) goTo(contents)
  })
  // In-page links (the documents' own tables of contents) scroll the document, not the window.
  body.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]')
    if (!a) return
    e.preventDefault()
    const t = body.querySelector<HTMLElement>(`[id="${CSS.escape(a.getAttribute('href')!.slice(1))}"]`)
    if (t) goTo(t)
  })
  const headings = () => [...body.querySelectorAll<HTMLElement>('h1, h2, h3, h4')]
  const showHits = () => {
    const q = search.value.trim().toLowerCase()
    hits.textContent = ''
    hits.hidden = !q
    if (!q) return
    const found = headings().filter((h) => (h.textContent ?? '').toLowerCase().includes(q))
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

/** Fill (or refill) a Reference pane for what's picked now. */
function buildReference(host: HTMLElement, which: string): void {
  const dev = target() === 'pixelblaze' ? connection.device() : null
  const fw4 = dev ? Number.parseFloat(dev.firmware) >= 4 : emuMode() === 'fw4'
  const { title, links } = referenceLinks(which, { fw4, device: dev ? { name: dev.name, address: dev.address } : null })
  const pages = links.filter((l) => l.slug)
  const others = links.filter((l) => !l.slug)
  if (!isDesktop() || !pages.length) {
    host.replaceChildren(el('div', { cls: 'refhead' }, el('h2', { textContent: title })), linkList(links))
    return
  }
  // The page shown: the one picked before if it's still offered, else the first (the fitting firmware).
  const slug = pages.some((p) => p.slug === chosen.get(which)) ? chosen.get(which)! : pages[0].slug!
  const page = pages.find((p) => p.slug === slug)!
  const toc = iconButton(ICON_LIST, 'Table of contents')
  const find = iconButton(ICON_SEARCH, 'Search headings')
  find.setAttribute('aria-expanded', 'false')
  const head = el('div', { cls: 'refhead' }, el('h2', { textContent: title }), toc, find)
  const choices = el('div', { cls: 'refchoices' })
  if (pages.length > 1)
    for (const p of pages) {
      const b = el('button', {
        type: 'button',
        cls: 'btn xs' + (p.slug === slug ? ' active' : ''),
        textContent: p.text.replace(/^Pixelblaze Language Reference \((.*)\)$/, '$1'),
      })
      b.title = p.note
      b.addEventListener('click', () => {
        chosen.set(which, p.slug!)
        buildReference(host, which)
      })
      choices.append(b)
    }
  const status = el('div', { cls: 'small muted refsource', textContent: 'Reading electromage.com…' })
  const search = el('input', { type: 'search', placeholder: 'Search headings', cls: 'refsearch' })
  search.setAttribute('aria-label', 'Search headings')
  search.hidden = true
  const hits = el('ul', { cls: 'refhits' })
  hits.hidden = true
  const body = el('div', { cls: 'refdoc' })
  host.replaceChildren(head, choices, status, search, hits, body)
  wireSearch(toc, find, search, hits, body)

  let req = loaded.get(slug)
  if (!req) {
    req = api().reference_doc(slug)
    loaded.set(slug, req)
    req.catch(() => loaded.delete(slug)) // try again next time
  }
  req.then(
    (doc) => {
      if (!host.contains(body)) return // redrawn meanwhile
      body.innerHTML = doc.html // cleaned in Python (docs.py): document markup only
      const when = new Date(doc.fetched * 1000).toLocaleDateString()
      status.replaceChildren(
        doc.cached
          ? `ElectroMage’s documentation, a copy saved ${when} (electromage.com couldn’t be reached). `
          : 'ElectroMage’s documentation, from electromage.com. ',
        link({ ...page, text: 'Open in the browser' }),
        ...others.flatMap((o) => [' · ', link(o)])
      )
    },
    (e: unknown) => {
      if (!host.contains(body)) return
      status.textContent = `Couldn’t show it here: ${message(e)} The links open it in the browser instead.`
      status.className = 'small err refsource'
      body.replaceChildren(linkList(links))
    }
  )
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
        if (!p.hidden && p.dataset.reference) buildReference(p, p.dataset.reference)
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

/** Draw the visible Reference panels again when the picked target or its Pixelblaze changes. */
function refreshReferences(): void {
  for (const p of document.querySelectorAll<HTMLElement>('[data-sidepanel][data-reference]'))
    if (!p.hidden && p.dataset.reference) buildReference(p, p.dataset.reference)
}
onTargetChange(refreshReferences)
connection.onChange(refreshReferences)
