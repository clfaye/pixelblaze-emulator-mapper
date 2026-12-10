// Edit tab: autosave history, as firmware 4's editor has it. What you type is kept as a draft in this computer's
// storage (one draft per editing session: a pattern opened, a new one, a file); when the Edit tab opens and an
// unsaved draft differs from what the editor has, the bar over the editor offers it back ("Restore unsaved pattern
// '…' from 10 days ago? Restore / History / Dismiss"). The clock button lists every draft. Each editor has its own
// history (createEditHistory): the emulator's (set up here) and the Pixelblaze's (pbEditor.ts, kept per Pixelblaze
// and keyed by its pattern ids).

import { $, el } from './dom.ts'
import { code, codeEditor, editorEvents, runEditor, updateEditTitle } from './editTab.ts'
import { type Draft, agoText, isStarterSource, pruneDrafts, restoreCandidate } from './editHistoryText.ts'
import { rt } from './runtime.ts'
import { patternById, uid } from './state.ts'
import { onDevice, onTargetChange } from './target.ts'

/** One editor's side of the history: where its drafts live, what it has open, how to put a draft back. */
export interface HistoryHost {
  /** Where this editor's drafts are kept (localStorage key); null while there is nothing to keep them for. */
  storageKey(): string | null
  /** The ids of the "Restore unsaved pattern" bar, the History box and the clock button. */
  ids: { bar: string; list: string; button: string }
  /** This editor is the one showing (the Edit tab's target). */
  showing(): boolean
  source(): string
  name(): string
  /** The pattern being edited (null: a new one), and whether it has been typed in since it was opened. */
  patternId(): string | null
  dirty(): boolean
  /** A pattern's saved code, when known (a draft equal to it isn't offered back). */
  savedSource(patternId: string): string | undefined
  /** Put a draft in the editor (it plays at once). */
  restore(d: Draft): void
}

export interface EditHistory {
  /** The editor changed: keep the text in this session's draft. */
  remember(): void
  /** Something else was put in the editor: the next edit starts a new draft. */
  endSession(): void
  /** The pattern was saved: its draft has nothing left to restore. */
  saved(): void
  /** The storage key may have changed (another Pixelblaze): read the drafts again. */
  reload(): void
  /** Redraw the bar (and the History list when open). */
  showBar(): void
}

function button(text: string, cls: string, fn: () => void, title = ''): HTMLButtonElement {
  const b = el('button', { cls: 'btn xs ' + cls, type: 'button', textContent: text, title })
  b.addEventListener('click', fn)
  return b
}

export function createEditHistory(host: HistoryHost): EditHistory {
  let key: string | null = null
  let drafts: Draft[] = []
  let current: Draft | null = null // the draft this editing session writes to
  let writeTimer = 0

  function load(): void {
    key = host.storageKey()
    drafts = []
    current = null
    if (!key) return
    try {
      const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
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
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify(drafts))
    } catch {
      // Storage full: drop the oldest half and try once more.
      drafts = drafts.slice(0, Math.ceil(drafts.length / 2))
      try {
        localStorage.setItem(key, JSON.stringify(drafts))
      } catch {
        /* storage blocked */
      }
    }
  }

  function remember(): void {
    const source = host.source()
    // Firmware 4 keeps nothing for an empty editor or New Pattern's untouched example.
    if (!key || !host.dirty() || !source.trim() || isStarterSource(source)) return
    if (!current) {
      current = { id: uid(), name: '', source: '', patternId: host.patternId(), at: 0, saved: false }
      drafts.unshift(current)
    }
    current.name = host.name()
    current.source = source
    current.patternId = host.patternId()
    current.at = Date.now()
    current.saved = false
    clearTimeout(writeTimer)
    writeTimer = window.setTimeout(write, 800)
  }

  function endSession(): void {
    if (current) write()
    current = null
    showBar()
  }

  function restore(d: Draft): void {
    host.restore(d)
    current = d // further edits update it
    d.dismissed = false
    write()
    showBar()
  }

  function candidate(): Draft | null {
    if (!key || !host.showing()) return null
    return restoreCandidate(drafts, host.source(), current?.id ?? null, host.savedSource)
  }

  /** The "Restore unsaved pattern …?" bar. */
  function showBar(): void {
    const bar = $(host.ids.bar)
    const d = candidate()
    if (!$(host.ids.list).hidden) renderHistory()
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
    const box = $(host.ids.list)
    box.textContent = ''
    const head = el(
      'div',
      { cls: 'edhistory-head' },
      el('b', { textContent: 'History' }),
      el('span', { cls: 'muted small', textContent: 'Drafts the editor kept as you typed, on this computer.' })
    )
    head.append(button('Close', '', () => toggleHistory(false)))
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
    const box = $(host.ids.list)
    const show = open ?? box.hidden
    box.hidden = !show
    if (show) renderHistory()
  }

  load()
  $(host.ids.button).addEventListener('click', () => toggleHistory())
  window.addEventListener('beforeunload', () => {
    if (current) write()
  })
  onTargetChange(() => showBar())
  // The bar's "from N days ago" and what it offers follow the editor while the Edit tab shows.
  let last = ''
  window.setInterval(() => {
    if (rt.currentTab !== 'edit') return
    const d = candidate()
    const sig = d ? `${d.id}:${agoText(d.at, Date.now())}` : ''
    if (sig !== last) {
      last = sig
      showBar()
    }
  }, 1000)
  showBar()

  return {
    remember,
    endSession,
    saved() {
      if (current) {
        current.saved = true
        current.patternId = host.patternId() // a new pattern now has its id
      }
      endSession()
    },
    reload() {
      if (current) write()
      if (host.storageKey() === key) return
      load()
      $(host.ids.list).hidden = true
      showBar()
    },
    showBar,
  }
}

/** The emulator editor's history. */
export function setupEditHistory(): void {
  const nameNow = () =>
    $<HTMLInputElement>('patternName').value.trim() || patternById(rt.editingId)?.name || 'New Pattern'
  const history = createEditHistory({
    storageKey: () => 'pbemu:editHistory',
    ids: { bar: 'editRestore', list: 'editHistory', button: 'editHistoryBtn' },
    showing: () => !onDevice(),
    source: () => code.value,
    name: nameNow,
    patternId: () => rt.editingId,
    dirty: () => rt.editDirty,
    savedSource: (id) => patternById(id)?.source,
    restore(d) {
      rt.editingId = d.patternId && patternById(d.patternId) ? d.patternId : null
      code.value = d.source
      $<HTMLInputElement>('patternName').value = d.name === 'New Pattern' ? '' : d.name
      rt.editDirty = true
      updateEditTitle()
      runEditor()
    },
  })
  editorEvents.loaded.push(history.endSession)
  editorEvents.saved.push(history.saved)
  // After the editor's own change handler (editTab.ts, set up first), so the dirty flag is already set.
  codeEditor.onChange(history.remember)
  $('patternName').addEventListener('input', history.remember)
}
