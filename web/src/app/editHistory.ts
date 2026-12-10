// Edit tab: autosave history, as firmware 4's editor has it. What you type is kept as a draft in this computer's
// storage (one draft per editing session: a pattern opened, a new one, a file); when the Edit tab opens and an
// unsaved draft differs from what the editor has, the bar over the editor offers it back ("Restore unsaved pattern
// '…' from 10 days ago? Restore / History / Dismiss"). The clock button lists every draft. The emulator's editor
// only: the Pixelblaze editor's edits play on the device as you type.

import { $, el } from './dom.ts'
import { code, codeEditor, editorEvents, runEditor, updateEditTitle } from './editTab.ts'
import { type Draft, agoText, pruneDrafts, restoreCandidate } from './editHistoryText.ts'
import { rt } from './runtime.ts'
import { patternById, uid } from './state.ts'
import { onDevice, onTargetChange } from './target.ts'

const KEY = 'pbemu:editHistory'

let drafts: Draft[] = []
let current: Draft | null = null // the draft this editing session writes to
let writeTimer = 0

function load(): void {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (Array.isArray(v))
      drafts = v.filter(
        (d): d is Draft =>
          !!d &&
          typeof d === 'object' &&
          typeof d.id === 'string' &&
          typeof d.source === 'string' &&
          typeof d.at === 'number'
      )
  } catch {
    drafts = []
  }
}

function write(): void {
  clearTimeout(writeTimer)
  drafts = pruneDrafts(drafts)
  try {
    localStorage.setItem(KEY, JSON.stringify(drafts))
  } catch {
    // Storage full: drop the oldest half and try once more.
    drafts = drafts.slice(0, Math.ceil(drafts.length / 2))
    try {
      localStorage.setItem(KEY, JSON.stringify(drafts))
    } catch {
      /* storage blocked */
    }
  }
}

const nameNow = () =>
  $<HTMLInputElement>('patternName').value.trim() || patternById(rt.editingId)?.name || 'New Pattern'

/** The editor changed: keep the text in this session's draft (written out shortly after). */
function remember(): void {
  const source = code.value
  if (!rt.editDirty || !source.trim()) return
  if (!current) {
    current = { id: uid(), name: '', source: '', patternId: rt.editingId, at: 0, saved: false }
    drafts.unshift(current)
  }
  current.name = nameNow()
  current.source = source
  current.patternId = rt.editingId
  current.at = Date.now()
  current.saved = false
  clearTimeout(writeTimer)
  writeTimer = window.setTimeout(write, 800)
}

/** Something else was put in the editor: the next edit starts a new draft. */
function endSession(): void {
  if (current) write()
  current = null
  showBar()
}

function restore(d: Draft): void {
  rt.editingId = d.patternId && patternById(d.patternId) ? d.patternId : null
  code.value = d.source
  $<HTMLInputElement>('patternName').value = d.name === 'New Pattern' ? '' : d.name
  rt.editDirty = true
  current = d // further edits update it
  d.dismissed = false
  updateEditTitle()
  runEditor()
  write()
  showBar()
}

function candidate(): Draft | null {
  return restoreCandidate(drafts, code.value, current?.id ?? null, (id) => patternById(id)?.source)
}

function button(text: string, cls: string, fn: () => void, title = ''): HTMLButtonElement {
  const b = el('button', { cls: 'btn xs ' + cls, type: 'button', textContent: text, title })
  b.addEventListener('click', fn)
  return b
}

/** The "Restore unsaved pattern …?" bar. */
function showBar(): void {
  const bar = $('editRestore')
  const d = onDevice() ? null : candidate()
  if (!$('editHistory').hidden) renderHistory()
  bar.textContent = ''
  bar.hidden = !d
  if (!d) return
  bar.append(
    el('span', { cls: 'edrestore-icon', textContent: '🕓' }),
    el(
      'span',
      {},
      'Restore unsaved pattern ',
      el('b', { textContent: `'${d.name}'` }),
      el('b', { textContent: ` from ${agoText(d.at, Date.now())}` }),
      '?'
    ),
    button('Restore', 'primary', () => restore(d), 'Put this draft in the editor (it plays at once)'),
    button('History', '', () => toggleHistory(true), 'Every draft the editor kept'),
    button(
      'Dismiss',
      '',
      () => {
        d.dismissed = true
        write()
        showBar()
      },
      'Don’t offer this draft again (it stays in History)'
    )
  )
}

/** The History list: every kept draft, newest first. */
function renderHistory(): void {
  const box = $('editHistory')
  box.textContent = ''
  const head = el(
    'div',
    { cls: 'edhistory-head' },
    el('b', { textContent: 'History' }),
    el('span', { cls: 'muted small', textContent: 'Drafts the editor kept as you typed, on this computer.' })
  )
  const close = button('Close', '', () => toggleHistory(false))
  head.append(close)
  box.append(head)
  if (!drafts.length) {
    box.append(el('p', { cls: 'muted small', textContent: 'No drafts yet: they appear here as you edit.' }))
    return
  }
  const list = el('ul', { cls: 'edhistory-list' })
  const now = Date.now()
  for (const d of pruneDrafts(drafts)) {
    const lines = d.source.split('\n').length
    const meta = `${agoText(d.at, now)} · ${lines} line${lines === 1 ? '' : 's'}${d.saved ? ' · saved' : ''}${
      d.id === current?.id ? ' · open now' : ''
    }`
    const row = el(
      'li',
      {},
      el('span', { cls: 'edhistory-name', textContent: d.name }),
      el('span', { cls: 'muted small', textContent: meta })
    )
    const acts = el('span', { cls: 'edhistory-acts' })
    if (d.id !== current?.id) acts.append(button('Restore', 'primary', () => restore(d)))
    acts.append(
      button(
        '✕',
        'danger',
        () => {
          drafts = drafts.filter((x) => x !== d)
          if (current === d) current = null
          write()
          renderHistory()
          showBar()
        },
        'Delete this draft'
      )
    )
    row.append(acts)
    list.append(row)
  }
  box.append(list)
  box.append(
    button(
      'Clear history',
      'danger',
      () => {
        drafts = current ? [current] : []
        write()
        renderHistory()
        showBar()
      },
      'Delete every draft except the one open now'
    )
  )
}

function toggleHistory(open?: boolean): void {
  const box = $('editHistory')
  const show = open ?? box.hidden
  box.hidden = !show
  if (show) renderHistory()
}

export function setupEditHistory(): void {
  load()
  editorEvents.loaded.push(endSession)
  editorEvents.saved.push(() => {
    if (current) current.saved = true
    endSession()
  })
  // After the editor's own change handler (editTab.ts, set up first), so the dirty flag is already set.
  codeEditor.onChange(remember)
  $('patternName').addEventListener('input', remember)
  $('editHistoryBtn').addEventListener('click', () => toggleHistory())
  window.addEventListener('beforeunload', () => {
    if (current) write()
  })
  onTargetChange(() => showBar())
  // The bar's "from N days ago" and what it offers follow the editor while the Edit tab shows.
  let last = ''
  window.setInterval(() => {
    if (rt.currentTab !== 'edit') return
    const d = onDevice() ? null : candidate()
    const sig = d ? `${d.id}:${agoText(d.at, Date.now())}` : ''
    if (sig !== last) {
      last = sig
      showBar()
    }
  }, 1000)
  showBar()
}
