// Patterns tab, laid out like firmware 4's: the Patterns Sequencer on top, then Saved Patterns (search, one row per
// pattern with its preview on the map and icon buttons) and the Playlist (drag to reorder) side by side. This module
// draws the emulator's side (your library, the emulator's sequencer and playlist) and the shared pieces (rows, the
// search, drag to reorder); devicePatterns.ts and devicePlaylist.ts draw the Pixelblaze's side with them. Which side
// shows follows the target picked in the header (target.ts; CSS hides the other side's .emu-only / .dev-only parts).

import { readPatternFile, toEpe } from './patternFiles.ts'
import { $, download, el, safeFile } from './dom.ts'
import { loadIntoEditor, newEditorBuffer, runEditor } from './editTab.ts'
import { renderAll } from './render.ts'
import { activate, emu, rt } from './runtime.ts'
import { type PlaylistItem, type SavedPattern, type State, patternById, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { hash, queuePreview, thumbKey } from './thumbs.ts'
import { KINDS, type Kind, isTesting, matchesKind, patternKinds } from './patternKinds.ts'
import { compileBadge, compilesIn } from './fwBadges.ts'
import { type IconName, fillIcons, iconButton, moreMenu, setIcon } from './patternIcons.ts'
import { PLAYLIST_MAX, dropIndex, matchesSearch, moveItem } from './patternFilter.ts'
import { type PreviewGeometry, previewThumb } from './patternPreviews.ts'
import { openShare, sharePayload } from './patternShare.ts'
import { onTargetChange, target } from './target.ts'
import { keepExisting, selectRange, toggleSelected } from './librarySend.ts'

/** Opens the Port to firmware 4 panel with these patterns ticked (portPanel.ts sets it; avoids an import cycle). */
export let openPortPanel: (ids: string[]) => void = () => {}
export function setOpenPortPanel(fn: (ids: string[]) => void): void {
  openPortPanel = fn
}

export const pendingDelete = new Set<string>()

/** A short tag after a library pattern's name, with an optional small button right after it. */
export interface LibraryTag {
  text: string
  title?: string
  cls?: string
  action?: { label: string; title: string; fn: () => void }
}

/** Other modules' additions to each library pattern: entries for its ⋯ menu (the desktop app adds the Pixelblaze
 * actions), short tags after its name, icon buttons after Export, and a status line under its buttons. */
export const libraryMenuItems: ((p: SavedPattern) => [string, () => void, string][])[] = []
export const libraryTags: ((p: SavedPattern) => LibraryTag | string | null)[] = []
export const libraryRowActs: ((p: SavedPattern) => HTMLElement[])[] = []
export const libraryRowNotes: ((p: SavedPattern) => { text: string; kind: '' | 'ok' | 'err' } | null)[] = []

/** The text of a library tag (the AI connector lists them). */
export const tagText = (t: LibraryTag | string): string => (typeof t === 'string' ? t : t.text)

/**
 * Select mode (devicePatterns.ts turns it on to send several patterns to the Pixelblaze): each library row shows a
 * tick box, and clicking a row ticks it instead of playing it (shift-click ticks a run of rows).
 */
export const librarySelect: { on: boolean; ids: Set<string>; last: string | null } = {
  on: false,
  ids: new Set(),
  last: null,
}
/** Ids of the library patterns the search and filter show now, in order. */
export let libraryShown: string[] = []
/** Called after the library's rows are drawn (the Select bar counts them). */
export const libraryListHooks: (() => void)[] = []

/** The Playing now panel's heading: the pattern the emulator plays. */
export function renderPreviewPanel(): void {
  const p = rt.editorLive ? undefined : patternById(state.activeId)
  const name = p ? p.name : rt.liveName ? `${rt.liveName} (from the editor)` : ''
  $('patPrevName').textContent = name
  $('inpPrevName').textContent = name // the Input emulator tab's preview too
}

// ── Search and the kind chips (shared by the emulator's and the Pixelblaze's lists) ──

const FILTER_KEY = 'pbmapper:libFilter'
export type Filter = Kind | 'All' | 'Testing'
const FILTERS: Filter[] = ['All', ...KINDS, 'Testing']
let libFilter: Filter = 'All'
try {
  const f = localStorage.getItem(FILTER_KEY) as Filter | null
  if (f && FILTERS.includes(f)) libFilter = f
} catch {
  /* storage blocked */
}
let query = ''
/** Called when the search text or the kind chip changes (the Pixelblaze's list redraws too). */
export const searchListeners: (() => void)[] = []

const kindCache = new Map<string, Kind[]>()
/** 1D / 2D / 3D / Sound for a pattern (from its code; cached per source text). */
export function kindsOf(source: string): Kind[] {
  let k = kindCache.get(source)
  if (!k) {
    k = patternKinds(source)
    if (kindCache.size > 500) kindCache.clear()
    kindCache.set(source, k)
  }
  return k
}

/** Does a pattern show with the search text and kind chip now picked? ``source`` undefined: code not known here
 * (it then shows under All only, matched by name). */
export function shownBySearch(name: string, source: string | undefined, f: Filter = libFilter): boolean {
  if (!matchesSearch(name, source, query)) return false
  if (f === 'All') return true
  if (f === 'Testing') return isTesting(name)
  return source !== undefined && matchesKind(kindsOf(source), f)
}

const FILTER_LABEL: Partial<Record<Filter, string>> = { Sound: 'Sound reactive' }
const FILTER_TITLE: Partial<Record<Filter, string>> = {
  All: 'Show every pattern',
  Sound: 'Patterns with sound input',
  Testing: 'Patterns for testing a setup: inputs and sensors, axes and the map, colours, the mapper’s scan',
}

/** The kind chips under the search box, with how many of the shown target's patterns each has. */
export function renderKindChips(patterns: { name: string; source: string | undefined }[]): void {
  const bar = $('libFilter')
  bar.textContent = ''
  for (const f of FILTERS) {
    const n = patterns.filter((p) => shownBySearch(p.name, p.source, f)).length
    const b = el('button', {
      cls: 'pt-chip' + (f === libFilter ? ' active' : ''),
      type: 'button',
      textContent: `${FILTER_LABEL[f] ?? f} ${n}`,
      title: FILTER_TITLE[f] ?? `Patterns with a ${f} render function`,
    })
    b.setAttribute('aria-pressed', String(f === libFilter))
    b.addEventListener('click', () => {
      libFilter = f
      try {
        localStorage.setItem(FILTER_KEY, f)
      } catch {
        /* storage blocked */
      }
      searchChanged()
    })
    bar.append(b)
  }
}

function searchChanged(): void {
  renderPatternList()
  for (const fn of searchListeners) fn()
}

/** "No patterns match …" or "No patterns yet." under the search box. */
export function emptyNote(total: number): HTMLElement {
  const q = query.trim()
  const text = !total
    ? 'No patterns yet.'
    : q
      ? `No patterns match "${q}"${libFilter === 'All' ? '' : ` among the ${libFilter} ones`}.`
      : `No ${libFilter} patterns here yet.`
  return el('p', { cls: 'empty', textContent: text })
}

// ── Rows (Saved Patterns and Playlist), shared with the Pixelblaze's lists ──

export interface RowParts {
  name: string
  thumb: HTMLElement | null
  /** Small tags after the name (1D / 2D / 3D, "in library"…). */
  tags?: HTMLElement[]
  /** Icon buttons and menus, left to right. */
  acts: HTMLElement[]
  active: boolean
  /** Asked to play, not playing yet (firmware 4 shows a dashed border). */
  busy?: boolean
  onPlay: (e: MouseEvent | KeyboardEvent) => void
  playLabel?: string
  /** Before the preview (Select mode's tick box). */
  lead?: HTMLElement
  /** Ticked in Select mode. */
  picked?: boolean
  /** A status line under the buttons ("Saving on …", an error). */
  note?: { text: string; kind: '' | 'ok' | 'err' } | null
}

/** A Saved Patterns row, as on firmware 4: preview, then the name above its icon buttons; click it to play. */
export function patternRow(o: RowParts): HTMLElement {
  const row = el('div', {
    cls: 'pt-row' + (o.active ? ' active' : o.busy ? ' busy' : '') + (o.picked ? ' picked' : ''),
  })
  row.setAttribute('role', 'button')
  row.tabIndex = 0
  row.setAttribute('aria-label', o.playLabel ?? `Play ${o.name}`)
  if (o.active) row.setAttribute('aria-current', 'true')
  row.addEventListener('click', (e) => o.onPlay(e))
  row.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === row) {
      e.preventDefault()
      o.onPlay(e)
    }
  })
  const title = el('span', { cls: 'pt-title', textContent: o.name, title: o.name })
  const nameLine = el('div', { cls: 'pt-name' }, title, ...(o.tags ?? []))
  const acts = el('div', { cls: 'pt-acts' }, ...o.acts)
  const body = el('div', { cls: 'pt-body' }, nameLine, acts)
  if (o.note?.text) {
    const note = el('div', { cls: 'pt-note small ' + (o.note.kind || 'muted'), textContent: o.note.text })
    note.setAttribute('role', 'status')
    body.append(note)
  }
  if (o.lead) row.append(o.lead)
  if (o.thumb) row.append(o.thumb)
  row.append(body)
  return row
}

/** A library tag as drawn after the name. */
function tagEl(t: LibraryTag | string): HTMLElement {
  if (typeof t === 'string') return el('span', { cls: 'tag', textContent: t })
  const tag = el('span', { cls: 'tag' + (t.cls ? ' ' + t.cls : ''), textContent: t.text })
  if (t.title) tag.title = t.title
  return tag
}

/** A tag's small text button, drawn at the end of the row's buttons ("Update it there"). */
function tagAction(t: LibraryTag | string): HTMLElement[] {
  if (typeof t === 'string' || !t.action) return []
  const { label, title, fn } = t.action
  const b = el('button', { cls: 'btn xs pt-update', type: 'button', textContent: label, title })
  b.addEventListener('click', (e) => {
    e.stopPropagation()
    fn()
  })
  return [b]
}

/** An icon button for a row (see patternIcons.ts). */
export const rowButton = (
  name: IconName,
  label: string,
  fn: () => void,
  opts: { disabled?: boolean; cls?: string } = {}
): HTMLButtonElement => iconButton(name, label, fn, opts)

/** In place of a row's buttons: "Delete X?" with Delete and Cancel (firmware 4 asks in a small pop-up). */
export function confirmDeleteParts(question: string, yes: () => void, no: () => void): HTMLElement[] {
  const q = el('span', { cls: 'small pt-ask', textContent: question })
  const go = el('button', { cls: 'btn xs danger', type: 'button', textContent: 'Delete' })
  const cancel = el('button', { cls: 'btn xs', type: 'button', textContent: 'Cancel' })
  go.addEventListener('click', (e) => {
    e.stopPropagation()
    yes()
  })
  cancel.addEventListener('click', (e) => {
    e.stopPropagation()
    no()
  })
  return [q, go, cancel]
}

export const kindTags = (source: string | undefined, name = ''): HTMLElement[] => [
  ...(source ? kindsOf(source).map((k) => el('span', { cls: 'tag kind k' + k, textContent: k })) : []),
  ...(isTesting(name) ? [el('span', { cls: 'tag kind kTesting', textContent: 'Testing' })] : []),
]

/**
 * A Playlist row, as on firmware 4: drag handle, seconds box, name, then edit, move to the start and remove.
 * Clicking the row plays that entry.
 */
export function playlistRow(o: {
  index: number
  count: number
  name: string
  missing?: boolean
  seconds: number
  active: boolean
  list: HTMLElement
  onPlay: () => void
  onSeconds: (s: number) => void
  onEdit: (() => void) | null
  onMove: (from: number, to: number) => void
  onRemove: () => void
  badSeconds: () => void
  /** The shortest time an entry may play, in seconds (0.1 on the emulator as on firmware 4's timeline; 1 on a
   * Pixelblaze). */
  minSeconds?: number
  /** The playing entry's time left, as firmware 4 shows it: a thin bar along the row's foot that shrinks. */
  progress?: { remainingMs: number; ms: number; running: boolean }
}): HTMLElement {
  const row = el('div', { cls: 'pt-row pt-prow' + (o.active ? ' active' : '') })
  row.setAttribute('role', 'button')
  row.tabIndex = 0
  row.setAttribute('aria-label', `Play ${o.name}`)
  if (o.active) row.setAttribute('aria-current', 'true')
  row.addEventListener('click', o.onPlay)
  row.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === row) {
      e.preventDefault()
      o.onPlay()
    }
  })
  const grip = iconButton('grip', `Reorder ${o.name}: drag, or arrow keys to move`, () => {}, { cls: 'pt-grip' })
  sortable(grip, row, o.list, o.index, o.count, o.onMove)
  const least = o.minSeconds ?? 1
  const secs = el('input', {
    type: 'number',
    min: String(least),
    max: '86400',
    step: 'any',
    value: String(Math.round(o.seconds * 10) / 10),
    title: 'Seconds it plays',
  })
  secs.setAttribute('aria-label', `Seconds ${o.name} plays`)
  secs.addEventListener('click', (e) => e.stopPropagation())
  secs.addEventListener('keydown', (e) => e.stopPropagation())
  secs.addEventListener('change', () => {
    const v = Number(secs.value)
    if (!(v >= least && v <= 86400)) {
      secs.value = String(o.seconds)
      o.badSeconds()
      return
    }
    o.onSeconds(v)
  })
  const label = el('span', {
    cls: 'pt-title' + (o.missing ? ' muted' : ''),
    textContent: o.name,
    title: o.missing ? 'This pattern isn’t there any more; remove it.' : o.name,
  })
  const acts = el(
    'div',
    { cls: 'pt-acts' },
    rowButton('pencil', `Edit ${o.name}`, () => o.onEdit?.(), { disabled: !o.onEdit }),
    rowButton('arrowUp', `Move ${o.name} to the start of the playlist`, () => o.onMove(o.index, 0), {
      disabled: o.index === 0,
    }),
    rowButton('dash', `Remove ${o.name} from the playlist`, o.onRemove)
  )
  row.append(grip, secs, label, acts)
  if (o.progress && o.progress.ms > 0) row.append(progressBar(o.progress))
  return row
}

/** Firmware 4's playlist progress bar: starts at the share of the entry left and shrinks to nothing as it runs out;
 * stands still while the sequencer is paused. */
export function progressBar(p: { remainingMs: number; ms: number; running: boolean }): HTMLElement {
  const bar = el('span', { cls: 'playlist-progress' })
  const left = Math.max(0, p.remainingMs)
  bar.style.setProperty('--playlist-remaining', String(Math.min(1, left / p.ms)))
  bar.style.animationDuration = `${left}ms`
  bar.style.animationPlayState = p.running ? 'running' : 'paused'
  bar.setAttribute('aria-hidden', 'true')
  return bar
}

/** Drag a playlist row by its handle (or move it with the arrow keys) to reorder. */
function sortable(
  grip: HTMLElement,
  row: HTMLElement,
  list: HTMLElement,
  index: number,
  count: number,
  onMove: (from: number, to: number) => void
): void {
  grip.addEventListener('keydown', (e) => {
    const to = e.key === 'ArrowUp' ? index - 1 : e.key === 'ArrowDown' ? index + 1 : index
    if (to === index || to < 0 || to >= count) return
    e.preventDefault()
    e.stopPropagation()
    onMove(index, to)
  })
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const rows = [...list.querySelectorAll<HTMLElement>(':scope > .pt-prow')]
    const middles = rows.map((r) => {
      const b = r.getBoundingClientRect()
      return b.top + b.height / 2
    })
    const step = row.getBoundingClientRect().height + 4 // the list's gap
    const startY = e.clientY
    let to = index
    grip.setPointerCapture(e.pointerId)
    row.classList.add('dragging')
    list.classList.add('sorting')
    const move = (ev: PointerEvent) => {
      row.style.transform = `translateY(${ev.clientY - startY}px)`
      to = dropIndex(ev.clientY, middles, index)
      rows.forEach((r, k) => {
        if (k === index) return
        const shift = k > index && k <= to ? -step : k < index && k >= to ? step : 0
        r.style.transform = shift ? `translateY(${shift}px)` : ''
      })
    }
    const end = (drop: boolean) => {
      grip.removeEventListener('pointermove', move)
      for (const r of rows) r.style.transform = ''
      row.classList.remove('dragging')
      list.classList.remove('sorting')
      if (drop && to !== index) onMove(index, to)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', () => end(true), { once: true })
    grip.addEventListener('pointercancel', () => end(false), { once: true })
  })
}

/** The playlist heading's "(n of 64)", for the target that shows. */
export function setPlaylistCount(n: number): void {
  const c = $('plCount')
  c.textContent = `(${n} of ${PLAYLIST_MAX})`
  c.title = `${n} of the ${PLAYLIST_MAX} available playlist slots are taken`
}

// ── The emulator's Saved Patterns ──

/** The emulator's map for the previews (null: no 2D/3D map, so they show as strips). */
export function emulatorGeometry(): PreviewGeometry | null {
  const count = rt.map ? Math.min(rt.map.length, state.settings.pixelCount) : 0
  if (!count || emu.mapDims < 2 || state.settings.view === '1d') return null
  return {
    world: emu.normMap,
    count,
    dims: emu.mapDims,
    ratio: rt.mapRatio,
    pixels: state.settings.pixelCount,
    points: rt.map,
    mapMode: state.mapMode,
    sig: `emu:${hash(state.mapText)}:${state.mapMode}:${state.settings.pixelCount}:${emu.mapDims}`,
  }
}

/** A library pattern's preview: its picture on the emulator's map, live when it is the one playing. */
/** A library pattern's picture on the emulator's map, for other tabs (the Playlist tab's list and clips); null when
 * the map is 1D (they keep their strip pictures then). */
export function emulatorMapThumb(id: string): HTMLElement | null {
  const p = patternById(id)
  const g = emulatorGeometry()
  return p && g ? libraryThumb(p, false, g) : null
}

function libraryThumb(p: SavedPattern, playing: boolean, g: PreviewGeometry | null): HTMLElement {
  if (!p.preview || p.previewKey !== thumbKey(p)) queuePreview(p.id) // the strip preview, rebuilt in the background
  return previewThumb({
    key: `lib:${p.id}:${thumbKey(p)}`,
    geometry: g,
    strip: p.preview,
    thumbId: p.id,
    code: () => p.source,
    controls: state.controls[p.id],
    numberMode: state.settings.emuFirmware ?? 'fw3',
    live: playing ? () => emu.colors : undefined,
  })
}

function editLibrary(p: SavedPattern): void {
  pickSaved(p.id, 'editor', { keepEditor: true })
  loadIntoEditor(p)
  showTab('edit')
}

function cloneLibrary(p: SavedPattern): void {
  const copy: SavedPattern = { id: uid(), name: `${p.name} copy`, source: p.source, preview: p.preview }
  if (state.controls[p.id]) state.controls[copy.id] = JSON.parse(JSON.stringify(state.controls[p.id]))
  state.patterns.splice(state.patterns.indexOf(p) + 1, 0, copy)
  save()
  renderPatternList()
}

function deleteLibrary(p: SavedPattern): void {
  pendingDelete.delete(p.id)
  state.patterns = state.patterns.filter((x) => x.id !== p.id)
  state.playlist = state.playlist.filter((x) => x.id !== p.id)
  delete state.controls[p.id]
  if (state.activeId === p.id) state.activeId = state.patterns[0]?.id ?? null
  if (state.activeId) activate(state.activeId)
  save()
  renderAll()
}

export function renderPatternList(): void {
  const box = $('patternList')
  box.textContent = ''
  // The library's size, where the Pixelblaze's side shows its free storage.
  const bytes = state.patterns.reduce((t, p) => t + p.source.length + (p.preview?.length ?? 0), 0)
  $('libSize').textContent =
    `${state.patterns.length} patterns, ${Math.round(bytes / 1024).toLocaleString()} KB on this computer.`
  if (target() === 'emulator') renderKindChips(state.patterns)
  renderPreviewPanel()
  const shown = state.patterns.filter((p) => shownBySearch(p.name, p.source))
  libraryShown = shown.map((p) => p.id)
  if (librarySelect.ids.size)
    librarySelect.ids = keepExisting(
      librarySelect.ids,
      state.patterns.map((p) => p.id)
    )
  if (!shown.length) {
    box.append(emptyNote(state.patterns.length))
    for (const fn of libraryListHooks) fn()
    return
  }
  const g = emulatorGeometry()
  const playlistMode = state.seqMode === 'playlist'
  for (const p of shown) {
    const isActive = p.id === state.activeId && !rt.editorLive
    const tags = kindTags(p.source, p.name)
    // Which emulator modes it compiles in, and whether it's a firmware 4 copy (portPanel.ts).
    const badge = compileBadge(compilesIn(p.source))
    tags.push(el('span', { cls: 'tag fw', textContent: badge.text, title: badge.title }))
    if (p.firmware === 4)
      tags.push(
        el('span', { cls: 'tag fw4', textContent: 'for fw4', title: 'Marked as written for Pixelblaze firmware 4' })
      )
    const extraTags = libraryTags.flatMap((tag) => tag(p) ?? [])
    tags.push(...extraTags.map(tagEl))
    let acts: HTMLElement[]
    if (pendingDelete.has(p.id)) {
      acts = confirmDeleteParts(
        `Delete ${p.name} from your library?`,
        () => deleteLibrary(p),
        () => {
          pendingDelete.delete(p.id)
          renderPatternList()
        }
      )
    } else {
      acts = []
      // As on firmware 4, + shows while the sequencer plays the playlist.
      if (playlistMode)
        acts.push(
          rowButton(
            'plus',
            state.playlist.length >= PLAYLIST_MAX ? 'The playlist is full' : `Add ${p.name} to the playlist`,
            () => addToEmulatorPlaylist(p),
            { disabled: state.playlist.length >= PLAYLIST_MAX }
          )
        )
      acts.push(
        rowButton('pencil', `Edit ${p.name}`, () => editLibrary(p)),
        rowButton('copy', `Make a copy of ${p.name} just below it`, () => cloneLibrary(p)),
        rowButton(
          'download',
          `Export ${p.name} (.epe, opens on a Pixelblaze's page)`,
          () => void download(`${safeFile(p.name)}.epe`, toEpe(p), 'application/json')
        ),
        rowButton('share', `Share ${p.name} to the online pattern library (you review it there first)`, () =>
          openShare(p.name, () =>
            Promise.resolve(
              sharePayload({
                name: p.name,
                id: p.id,
                source: p.source,
                preview: p.preview,
                controls: state.controls[p.id],
              })
            )
          )
        ),
        ...libraryRowActs.flatMap((acts) => acts(p)),
        moreMenu(`More for ${p.name}`, [
          [
            'Export code (.js)',
            () => void download(`${safeFile(p.name)}.js`, p.source, 'text/javascript'),
            'Save the pattern’s code as a .js file',
          ],
          [
            'Port to firmware 4…',
            () => openPortPanel([p.id]),
            'Check how it changes with firmware 4’s floats, and save a firmware 4 copy',
          ],
          ...libraryMenuItems.flatMap((items) => items(p)),
        ]),
        rowButton(
          'trash',
          `Delete ${p.name}`,
          () => {
            pendingDelete.add(p.id)
            renderPatternList()
          },
          { cls: 'danger' }
        ),
        ...extraTags.flatMap(tagAction)
      )
    }
    const picking = librarySelect.on
    const picked = picking && librarySelect.ids.has(p.id)
    let lead: HTMLElement | undefined
    if (picking) {
      const tick = el('input', { cls: 'pt-check', type: 'checkbox' })
      tick.checked = picked
      tick.setAttribute('aria-label', `Select ${p.name}`)
      tick.tabIndex = -1 // the row itself takes the keyboard (Enter / Space tick it)
      lead = tick
    }
    box.append(
      patternRow({
        name: p.name,
        thumb: libraryThumb(p, isActive, g),
        tags,
        acts,
        active: isActive,
        lead,
        picked,
        note: libraryRowNotes.map((n) => n(p)).find((n) => n?.text) ?? null,
        playLabel: picking ? `${picked ? 'Untick' : 'Tick'} ${p.name}` : undefined,
        onPlay: (e) => (picking ? pick(p.id, e.shiftKey) : pickSaved(p.id, 'saved')),
      })
    )
  }
  for (const fn of libraryListHooks) fn()
}

/** Select mode: tick or untick a row (shift: every row from the last one clicked). */
function pick(id: string, range: boolean): void {
  librarySelect.ids = range
    ? selectRange(librarySelect.ids, libraryShown, librarySelect.last, id)
    : toggleSelected(librarySelect.ids, id)
  librarySelect.last = id
  renderPatternList()
}

// ── The emulator's playlist ──

/** Seconds a newly added playlist entry plays (the same on the emulator and the Pixelblaze). */
export const PLAYLIST_SECONDS = 60

let confirmClear = false

function plSay(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('plSyncMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

/** Add a library pattern at the end of the emulator's playlist (as long as the last entry, like firmware 4). */
export function addToEmulatorPlaylist(p: SavedPattern): void {
  if (state.playlist.length >= PLAYLIST_MAX) {
    plSay(`The playlist is full (${PLAYLIST_MAX} patterns).`, 'err')
    return
  }
  state.playlist.push({ id: p.id, seconds: state.playlist.at(-1)?.seconds ?? PLAYLIST_SECONDS })
  save()
  renderPlaylist()
  plSay(`Added "${p.name}" to the playlist.`, 'ok')
}

/** Play entry ``k`` of the emulator's playlist now. */
/** Play entry ``k`` of the emulator's playlist now (the playlist moves there; playing or paused stays as it was). */
export const jumpToEntry = (k: number): void => jumpTo(k)

/** Play playlist entry k (the Restart button, OSC's /seq/pos, DMX's pattern channel). */
export function jumpTo(k: number): void {
  const item = state.playlist[k]
  if (!item) return
  picked = null
  rt.playlistPos = k
  rt.seqStartedAt = performance.now()
  activate(item.id)
  renderPlaylist()
}

/** "1 h 5 min", "2 min 30 s", "45 s". */
function span(seconds: number): string {
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h) return m ? `${h} h ${m} min` : `${h} h`
  if (m) return r ? `${m} min ${r} s` : `${m} min`
  return `${r} s`
}

/** The emulator's playlist, laid out like firmware 4's (devicePlaylist.ts draws the Pixelblaze's the same way). */
export function renderPlaylist(): void {
  const box = $('playlist')
  box.textContent = ''
  const items = state.playlist.filter((x) => patternById(x.id))
  if (items.length !== state.playlist.length) state.playlist = items // a pattern deleted from the library
  if (target() === 'emulator') setPlaylistCount(items.length)
  const clear = $<HTMLButtonElement>('plClear')
  clear.hidden = !items.length
  clear.textContent = confirmClear ? 'Really clear?' : 'Clear'
  if (!items.length) {
    box.append(
      el('p', {
        cls: 'empty',
        textContent:
          state.seqMode === 'playlist'
            ? 'Empty. Add patterns to it from Saved Patterns (+), and drag to reorder them.'
            : 'Empty. Set the sequencer to Playlist, then add patterns to it from Saved Patterns (+).',
      })
    )
    return
  }
  // The entry playing now: the sequencer's place in Playlist mode, else where the playing pattern is in the list.
  const activeIndex =
    state.seqMode === 'playlist' ? rt.playlistPos : rt.editorLive ? -1 : items.findIndex((x) => x.id === state.activeId)
  const set = (next: PlaylistItem[], done: string) => {
    state.playlist = next
    if (rt.playlistPos >= next.length) rt.playlistPos = 0
    save()
    renderPlaylist()
    plSay(done, 'ok')
  }
  items.forEach((item, k) => {
    const p = patternById(item.id)!
    box.append(
      playlistRow({
        index: k,
        count: items.length,
        name: p.name,
        seconds: item.seconds,
        active: k === activeIndex,
        progress:
          k === activeIndex && state.seqMode === 'playlist' && !rt.editorLive
            ? {
                ms: item.seconds * 1000,
                remainingMs: item.seconds * 1000 - entryElapsed(seqPaused ? pausedAt : performance.now()),
                running: !seqPaused,
              }
            : undefined,
        list: box,
        onPlay: () => jumpTo(k),
        onSeconds: (v) =>
          set(
            items.map((x, j) => (j === k ? { ...x, seconds: v } : x)),
            `"${p.name}" plays for ${span(v)}.`
          ),
        badSeconds: () => plSay('Use 0.1 to 86400 seconds (24 hours).', 'err'),
        minSeconds: 0.1,
        onEdit: () => editLibrary(p),
        onMove: (from, to) => {
          // The entry playing stays the one playing.
          const playing = items[rt.playlistPos]
          const next = moveItem(items, from, to)
          if (playing) rt.playlistPos = Math.max(0, next.indexOf(playing))
          set(next, 'Moved.')
        },
        onRemove: () =>
          set(
            items.filter((_, j) => j !== k),
            `Removed "${p.name}".`
          ),
      })
    )
  })
  const total = items.reduce((t, x) => t + x.seconds, 0)
  box.append(
    el('p', {
      cls: 'empty',
      textContent: `${items.length} pattern${items.length === 1 ? '' : 's'}, ${span(total)} round.`,
    })
  )
}

$('plClear').addEventListener('click', () => {
  if (!confirmClear) {
    confirmClear = true
    renderPlaylist()
    setTimeout(() => {
      confirmClear = false
      renderPlaylist()
    }, 4000)
    return
  }
  confirmClear = false
  state.playlist = []
  rt.playlistPos = 0
  save()
  renderPlaylist()
  plSay('The playlist is empty.', 'ok')
})

// ── The emulator's sequencer ──

/** Firmware 4's Pause holds the sequencer on its pattern (the pattern keeps running). */
let seqPaused = false
let pausedAt = 0 // when the sequencer was paused (performance.now()), for the playlist entry's time bar
let picked: 'saved' | 'editor' | null = null // why something other than the playlist's entry plays

/** Why the emulator plays something other than its playlist's entry (render.ts says so under the buttons). */
export const pickedBy = (): 'saved' | 'editor' | null => picked

/** Play a saved pattern picked from the list (or opened in the editor). As on firmware 4, this pauses a running
 * sequencer and leaves the playlist on its entry; Play goes back to it. */
function pickSaved(id: string, why: 'saved' | 'editor', opts: { keepEditor?: boolean } = {}): void {
  if (state.seqMode !== 'off') {
    if (!seqPaused) pausedAt = performance.now()
    seqPaused = true
    picked = state.seqMode === 'playlist' && state.playlist[rt.playlistPos]?.id === id ? null : why
  }
  activate(id, opts)
}
/** Is the emulator's sequencer moving on by itself (not paused)? */
export const sequencerRunning = (): boolean => rt.running && !seqPaused
/** Pause or carry on the emulator's sequencer (the Playlist tab's play button uses this too). */
export function setSequencerPaused(paused: boolean): void {
  if (paused === seqPaused) return
  seqPaused = paused
  holdClock(paused)
  renderAll()
}

/** How long the playing entry has played, up to ``at`` (0 if it started later, e.g. picked while paused). */
function entryElapsed(at: number): number {
  return Math.max(0, at - rt.seqStartedAt)
}

/** Pausing stops the entry's clock (its time bar stands still); carrying on gives the entry its full time again,
 * as firmware 4 does. */
function holdClock(paused: boolean): void {
  const now = performance.now()
  if (paused) pausedAt = now
  else {
    rt.seqStartedAt = now
    picked = null
  }
}

export function renderSeq(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#seqMode button')) {
    const on = b.dataset.mode === state.seqMode
    b.classList.toggle('active', on)
    b.setAttribute('aria-pressed', String(on))
  }
  const off = state.seqMode === 'off'
  const playlist = state.seqMode === 'playlist'
  ;($('seqPlay').parentElement as HTMLElement).hidden = off
  $('seqRestart').hidden = !playlist
  $('seqPrev').hidden = !playlist
  const play = $('seqPlay')
  setIcon(play, seqPaused ? 'play' : 'pause')
  play.title = seqPaused ? 'Play: carry on with the sequencer' : 'Pause: stay on this pattern'
  play.setAttribute('aria-label', seqPaused ? 'Play' : 'Pause')
  $('seqRestart').title = 'Restart the playlist from its first entry'
  $('seqPrev').title = 'Previous entry'
  $('seqNext').title = playlist ? 'Next entry' : 'Next pattern (a random one when shuffling)'
  $('shuffleBox').hidden = state.seqMode !== 'shuffle'
  $('fadeBox').hidden = off
  const secs = $<HTMLInputElement>('shuffleSecs')
  if (document.activeElement !== secs) secs.value = String(state.shuffleSeconds)
  const fade = $<HTMLInputElement>('fadeSecs')
  if (document.activeElement !== fade) fade.value = String(state.fadeSeconds ?? 0)
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#seqMode button')) {
  b.addEventListener('click', () => {
    state.seqMode = b.dataset.mode as State['seqMode']
    seqPaused = false
    picked = null
    rt.seqStartedAt = performance.now()
    if (state.seqMode === 'playlist' && state.playlist.length) {
      rt.playlistPos = 0
      activate(state.playlist[0].id)
    }
    save()
    renderAll()
  })
}
$('shuffleSecs').addEventListener('change', () => {
  state.shuffleSeconds = Math.max(1, Number($<HTMLInputElement>('shuffleSecs').value) || 15)
  save()
})
$('fadeSecs').addEventListener('change', () => {
  state.fadeSeconds = Math.max(0, Math.min(3600, Number($<HTMLInputElement>('fadeSecs').value) || 0))
  save()
})
export function step(dir: 1 | -1): void {
  picked = null
  if (state.seqMode === 'playlist' && state.playlist.length) {
    rt.playlistPos = (rt.playlistPos + dir + state.playlist.length) % state.playlist.length
    activate(state.playlist[rt.playlistPos].id)
    return
  }
  if (!state.patterns.length) return
  let i = state.patterns.findIndex((p) => p.id === state.activeId)
  if (state.seqMode === 'shuffle' && state.patterns.length > 1) {
    let j = i
    while (j === i) j = Math.floor(Math.random() * state.patterns.length)
    i = j
  } else i = (i + dir + state.patterns.length) % state.patterns.length
  activate(state.patterns[i].id)
}
/** Start what plays again from the beginning (the editor's code or the library pattern). */
export const restart = () => {
  if (rt.editorLive) runEditor()
  else if (state.activeId) activate(state.activeId, { keepEditor: true })
}
$('seqRestart').addEventListener('click', () => jumpTo(0))
$('seqPrev').addEventListener('click', () => step(-1))
$('seqNext').addEventListener('click', () => step(1))
$('seqPlay').addEventListener('click', () => {
  seqPaused = !seqPaused
  holdClock(seqPaused)
  if (!seqPaused) {
    // Playing again in Playlist mode goes back to the playlist's entry if something else was picked meanwhile.
    const entry = state.playlist[rt.playlistPos]
    if (state.seqMode === 'playlist' && entry && (entry.id !== state.activeId || rt.editorLive)) jumpTo(rt.playlistPos)
  }
  renderAll()
})

export function tickSequencer(now: number): void {
  if (!rt.running || rt.editorLive || seqPaused) return
  const elapsed = (now - rt.seqStartedAt) / 1000
  if (state.seqMode === 'shuffle' && elapsed >= state.shuffleSeconds) step(1)
  else if (state.seqMode === 'playlist' && state.playlist.length) {
    const cur = state.playlist[rt.playlistPos]
    if (cur && elapsed >= cur.seconds) step(1)
  }
}

// ── The heading's buttons, the search box ──

$('newPattern').addEventListener('click', () => {
  newEditorBuffer()
  showTab('edit')
})
// The ⋯ menu's buttons close it after a choice.
for (const b of document.querySelectorAll<HTMLButtonElement>('#tab-patterns h2 details.pt-more button'))
  b.addEventListener('click', () => {
    const d = b.closest('details')
    if (d) d.open = false
  })
$('importPattern').addEventListener('click', () => $<HTMLInputElement>('importFile').click())
$<HTMLInputElement>('importFile').addEventListener('change', async (e) => {
  const files = Array.from((e.target as HTMLInputElement).files ?? [])
  ;(e.target as HTMLInputElement).value = ''
  const problems: string[] = []
  let added = 0
  for (const f of files) {
    try {
      const { name, source, preview } = await readPatternFile(f)
      state.patterns.push({ id: uid(), name, source, preview })
      added++
    } catch (err) {
      problems.push((err as Error).message)
    }
  }
  $('importMsg').textContent = [added ? `Imported ${added}.` : '', ...problems].filter(Boolean).join(' ')
  $('importMsg').className = 'small ' + (problems.length ? 'err' : 'muted')
  save()
  renderPatternList()
})
$<HTMLInputElement>('patSearch').addEventListener('input', (e) => {
  query = (e.target as HTMLInputElement).value
  searchChanged()
})
fillIcons($('tab-patterns'))
// The tab shows the picked target's lists: draw them again when it changes.
onTargetChange(() => {
  pendingDelete.clear()
  renderAll()
})
