// Patterns tab: saved patterns, playlist and sequencer.

import { readPatternFile, toEpe } from './patternFiles.ts'
import { $, download, el, menu, safeFile } from './dom.ts'
import { loadIntoEditor, newEditorBuffer, runEditor } from './editTab.ts'
import { renderAll } from './render.ts'
import { activate, rt } from './runtime.ts'
import { type PlaylistItem, type SavedPattern, type State, patternById, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { thumbFor } from './thumbs.ts'
import { KINDS, type Kind, matchesKind, patternKinds } from './patternKinds.ts'
import { compileBadge, compilesIn } from './fwBadges.ts'

/** Opens the Port to firmware 4 panel with these patterns ticked (portPanel.ts sets it; avoids an import cycle). */
export let openPortPanel: (ids: string[]) => void = () => {}
export function setOpenPortPanel(fn: (ids: string[]) => void): void {
  openPortPanel = fn
}

export const pendingDelete = new Set<string>()

/** Extra per-pattern controls and labels (the desktop app adds Pixelblaze actions here). */
export const libraryExtras: ((p: SavedPattern, acts: HTMLElement) => void)[] = []
export const libraryTags: ((p: SavedPattern) => string | null)[] = []
/** The Patterns tab's Emulator preview heading: the pattern it shows. (Edit and the Pixelblaze actions are on each
 * library pattern.) */
export function renderPreviewPanel(): void {
  const p = rt.editorLive ? undefined : patternById(state.activeId)
  $('patPrevName').textContent = p ? p.name : rt.liveName ? `${rt.liveName} (from the editor)` : ''
}

const FILTER_KEY = 'pbmapper:libFilter'
type Filter = Kind | 'All'
const FILTERS: Filter[] = ['All', ...KINDS]
let libFilter: Filter = 'All'
try {
  const f = localStorage.getItem(FILTER_KEY) as Filter | null
  if (f && FILTERS.includes(f)) libFilter = f
} catch {
  /* storage blocked */
}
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

/** Does a library pattern show under this filter? */
const matchesFilter = (p: SavedPattern, f: Filter): boolean => matchesKind(kindsOf(p.source), f)

const FILTER_LABEL: Partial<Record<Filter, string>> = { Sound: 'Sound reactive' }
const FILTER_TITLE: Partial<Record<Filter, string>> = {
  All: 'Show every pattern',
  Sound: 'Patterns with sound input',
}

function renderFilterBar(): void {
  const bar = $('libFilter')
  bar.innerHTML = ''
  const group = el('div', { cls: 'btn-group' })
  for (const f of FILTERS) {
    const n = state.patterns.filter((p) => matchesFilter(p, f)).length
    const b = el('button', {
      cls: 'btn xs' + (f === libFilter ? ' primary' : ''),
      type: 'button',
      textContent: `${FILTER_LABEL[f] ?? f} (${n})`,
      title: FILTER_TITLE[f] ?? `Patterns with a ${f} render function`,
    })
    b.addEventListener('click', () => {
      libFilter = f
      try {
        localStorage.setItem(FILTER_KEY, f)
      } catch {
        /* storage blocked */
      }
      renderPatternList()
    })
    group.append(b)
  }
  bar.append(group)
}

export function renderPatternList(): void {
  const box = $('patternList')
  box.innerHTML = ''
  // The library's size, where the Pixelblaze column shows its free storage.
  const bytes = state.patterns.reduce((t, p) => t + p.source.length + (p.preview?.length ?? 0), 0)
  $('libSize').textContent =
    `${state.patterns.length} patterns, ${Math.round(bytes / 1024).toLocaleString()} KB on this computer.`
  renderFilterBar()
  renderPreviewPanel()
  if (!state.patterns.length) {
    box.append(el('div', { cls: 'empty', textContent: 'No saved patterns. Click New pattern or Import .js.' }))
    return
  }
  const shown = state.patterns.filter((p) => matchesFilter(p, libFilter))
  if (!shown.length) {
    box.append(el('div', { cls: 'empty', textContent: `No ${libFilter} patterns in the library yet.` }))
    return
  }
  for (const p of shown) {
    const isActive = p.id === state.activeId && !rt.editorLive
    const row = el('div', { cls: 'item' + (isActive ? ' active' : '') })
    const name = el('span', { cls: 'pname', textContent: p.name, title: 'Play this pattern in the emulator' })
    for (const k of kindsOf(p.source)) name.append(el('span', { cls: 'tag kind k' + k, textContent: k }))
    // Which emulator modes it compiles in, and whether it's a firmware 4 copy (portPanel.ts).
    const badge = compileBadge(compilesIn(p.source))
    name.append(el('span', { cls: 'tag fw', textContent: badge.text, title: badge.title }))
    if (p.firmware === 4)
      name.append(
        el('span', { cls: 'tag fw4', textContent: 'for fw4', title: 'Marked as written for Pixelblaze firmware 4' })
      )
    for (const tag of libraryTags) {
      const t = tag(p)
      if (t) name.append(el('span', { cls: 'tag', textContent: t }))
    }
    name.addEventListener('click', () => activate(p.id))
    const acts = el('span', { cls: 'acts' })
    const btn = (label: string, cls: string, fn: () => void, title = '') => {
      const b = el('button', { cls: 'btn xs ' + cls, type: 'button', textContent: label, title })
      b.addEventListener('click', fn)
      acts.append(b)
    }
    btn('+ Playlist', '', () => addToEmulatorPlaylist(p), 'Add it to the end of the emulator’s playlist')
    btn('Edit', 'primary', () => {
      activate(p.id, { keepEditor: true })
      loadIntoEditor(p)
      showTab('edit')
    })
    acts.append(
      menu('Export ▾', [
        ['Pattern code (.js)', () => void download(`${safeFile(p.name)}.js`, p.source, 'text/javascript')],
        [
          'Pixelblaze export (.epe)',
          () => void download(`${safeFile(p.name)}.epe`, toEpe(p), 'application/json'),
          'Opens in the Pixelblaze web page and other tools',
        ],
      ])
    )
    for (const extra of libraryExtras) extra(p, acts)
    if (pendingDelete.has(p.id)) {
      btn('Delete from library', 'danger', () => {
        pendingDelete.delete(p.id)
        state.patterns = state.patterns.filter((x) => x.id !== p.id)
        state.playlist = state.playlist.filter((x) => x.id !== p.id)
        delete state.controls[p.id]
        if (state.activeId === p.id) state.activeId = state.patterns[0]?.id ?? null
        if (state.activeId) activate(state.activeId)
        save()
        renderAll()
      })
      btn('Cancel', '', () => {
        pendingDelete.delete(p.id)
        renderPatternList()
      })
    } else {
      acts.append(
        menu('More ▾', [
          [
            'Clone',
            () => {
              const copy: SavedPattern = { id: uid(), name: `${p.name} copy`, source: p.source, preview: p.preview }
              if (state.controls[p.id]) state.controls[copy.id] = JSON.parse(JSON.stringify(state.controls[p.id]))
              state.patterns.splice(state.patterns.indexOf(p) + 1, 0, copy)
              save()
              renderPatternList()
            },
          ],
          [
            'Port to firmware 4…',
            () => openPortPanel([p.id]),
            'Check how it changes with firmware 4’s floats, and save a firmware 4 copy',
          ],
          [
            'Delete from library…',
            () => {
              pendingDelete.add(p.id)
              renderPatternList()
            },
            'Removes it from this computer (asks again first)',
          ],
        ])
      )
    }
    row.append(thumbFor(p), name, acts)
    box.append(row)
  }
}

/** Seconds a newly added playlist entry plays (the same on the emulator and the Pixelblaze). */
export const PLAYLIST_SECONDS = 60

let confirmClear = false

function plSay(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('plSyncMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

/** Add a library pattern at the end of the emulator's playlist. */
export function addToEmulatorPlaylist(p: SavedPattern): void {
  state.playlist.push({ id: p.id, seconds: PLAYLIST_SECONDS })
  save()
  renderPlaylist()
  plSay(`Added "${p.name}" to the playlist.`, 'ok')
}

/** Play entry ``k`` of the emulator's playlist now. */
function jumpTo(k: number): void {
  const item = state.playlist[k]
  if (!item) return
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

/** The emulator's playlist, laid out like the Pixelblaze's (devicePlaylist.ts) so the two read the same. */
export function renderPlaylist(): void {
  const box = $('playlist')
  box.innerHTML = ''
  const items = state.playlist.filter((x) => patternById(x.id))
  if (items.length !== state.playlist.length) state.playlist = items // a pattern deleted from the library
  const clear = $<HTMLButtonElement>('plClear')
  clear.hidden = !items.length
  clear.textContent = confirmClear ? 'Really clear?' : 'Clear'
  if (!items.length) {
    box.append(
      el('div', { cls: 'empty small muted', textContent: 'Empty. Use “+ Playlist” on a pattern below to add it.' })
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
    const current = k === activeIndex
    const row = el('div', { cls: 'item' + (current ? ' active' : '') })
    const thumb = thumbFor(p, () => jumpTo(k), 'Play this entry now')
    const label = el('span', { cls: 'pname', textContent: `${k + 1}. ${p.name}`, title: 'Play this entry now' })
    label.style.cursor = 'pointer'
    label.addEventListener('click', () => jumpTo(k))
    if (current) label.append(el('span', { cls: 'tag', textContent: 'playing' }))
    const secs = el('input', {
      type: 'number',
      min: '1',
      max: '86400',
      step: '1',
      value: String(Math.round(item.seconds)),
      title: 'Seconds it plays',
    })
    secs.addEventListener('change', () => {
      const v = Math.round(Number(secs.value))
      if (!(v >= 1 && v <= 86400)) {
        plSay('Use 1 to 86400 seconds (24 hours).', 'err')
        secs.value = String(Math.round(item.seconds))
        return
      }
      set(
        items.map((x, j) => (j === k ? { ...x, seconds: v } : x)),
        `"${p.name}" plays for ${span(v)}.`
      )
    })
    const acts = el('span', { cls: 'acts' })
    const btn = (text: string, title: string, fn: () => void, disabled = false) => {
      const b = el('button', { cls: 'btn xs', type: 'button', textContent: text, title, disabled })
      b.addEventListener('click', fn)
      acts.append(b)
    }
    const move = (to: number) => {
      const next = items.slice()
      const [it] = next.splice(k, 1)
      next.splice(to, 0, it!)
      set(next, 'Moved.')
    }
    btn('↑', 'Move up', () => move(k - 1), k === 0)
    btn('↓', 'Move down', () => move(k + 1), k === items.length - 1)
    btn('✕', 'Remove from the playlist', () =>
      set(
        items.filter((_, j) => j !== k),
        `Removed "${p.name}".`
      )
    )
    row.append(thumb, label, secs, el('span', { cls: 'small muted', textContent: 's' }), acts)
    box.append(row)
  })
  const total = items.reduce((t, x) => t + x.seconds, 0)
  box.append(
    el('div', {
      cls: 'empty small muted',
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

// Sequencer
export function renderSeq(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#seqMode button'))
    b.classList.toggle('active', b.dataset.mode === state.seqMode)
  $('seqPlay').textContent = rt.running ? '⏸ Pause' : '▶ Play'
  $<HTMLInputElement>('shuffleSecs').value = String(state.shuffleSeconds)
  $<HTMLInputElement>('fadeSecs').value = String(state.fadeSeconds ?? 0)
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#seqMode button')) {
  b.addEventListener('click', () => {
    state.seqMode = b.dataset.mode as State['seqMode']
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
export const restart = () => {
  if (rt.editorLive) runEditor()
  else if (state.activeId) activate(state.activeId, { keepEditor: true })
}
export const togglePlay = () => {
  rt.running = !rt.running
  renderSeq()
}
$('seqRestart').addEventListener('click', restart)
$('seqPrev').addEventListener('click', () => step(-1))
$('seqNext').addEventListener('click', () => step(1))
$('seqPlay').addEventListener('click', togglePlay)

export function tickSequencer(now: number): void {
  if (!rt.running || rt.editorLive) return
  const elapsed = (now - rt.seqStartedAt) / 1000
  if (state.seqMode === 'shuffle' && elapsed >= state.shuffleSeconds) step(1)
  else if (state.seqMode === 'playlist' && state.playlist.length) {
    const cur = state.playlist[rt.playlistPos]
    if (cur && elapsed >= cur.seconds) step(1)
  }
}

$('newPattern').addEventListener('click', () => {
  newEditorBuffer()
  showTab('edit')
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
