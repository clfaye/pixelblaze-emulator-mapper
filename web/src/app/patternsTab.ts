// Patterns tab: saved patterns, playlist and sequencer.

import { readPatternFile, toEpe } from './patternFiles.ts'
import { $, download, el, menu, safeFile } from './dom.ts'
import { loadIntoEditor, newEditorBuffer, runEditor } from './editTab.ts'
import { renderAll } from './render.ts'
import { activate, rt } from './runtime.ts'
import { type SavedPattern, type State, patternById, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { thumbFor } from './thumbs.ts'
import { KINDS, type Kind, matchesKind, patternKinds } from './patternKinds.ts'

export const pendingDelete = new Set<string>()

/** Extra per-pattern controls and labels (the desktop app adds Pixelblaze actions here). */
export const libraryExtras: ((p: SavedPattern, acts: HTMLElement) => void)[] = []
export const libraryTags: ((p: SavedPattern) => string | null)[] = []
/** Extra buttons under the Patterns tab preview (the desktop app adds Pixelblaze ones). */
export const previewExtras: ((p: SavedPattern, bar: HTMLElement) => void)[] = []

/** The Patterns tab preview: which pattern it shows, and what you can do with it. */
export function renderPreviewPanel(): void {
  const p = rt.editorLive ? undefined : patternById(state.activeId)
  $('patPrevName').textContent = p ? p.name : rt.liveName ? `${rt.liveName} (from the editor)` : ''
  const bar = $('patPrevActs')
  bar.innerHTML = ''
  if (!p) {
    bar.append(el('span', { cls: 'muted small', textContent: 'Click a pattern in the library to preview it here.' }))
    return
  }
  const edit = el('button', { cls: 'btn primary', type: 'button', textContent: 'Edit' })
  edit.addEventListener('click', () => {
    activate(p.id, { keepEditor: true })
    loadIntoEditor(p)
    showTab('edit')
  })
  bar.append(edit)
  for (const extra of previewExtras) extra(p, bar)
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
            'Add to playlist',
            () => {
              state.playlist.push({ id: p.id, seconds: 15 })
              save()
              renderPlaylist()
            },
          ],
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

export function renderPlaylist(): void {
  const box = $('playlist')
  box.innerHTML = ''
  box.append(
    el('div', {
      cls: 'empty',
      textContent:
        'Add patterns to this playlist from Saved Patterns. Set Sequencer to Playlist to play them in order.',
    })
  )
  state.playlist.forEach((item, idx) => {
    const p = patternById(item.id)
    if (!p) return
    const row = el('div', { cls: 'item' + (state.seqMode === 'playlist' && idx === rt.playlistPos ? ' active' : '') })
    const up = el('button', { cls: 'btn xs', type: 'button', textContent: '▲', title: 'Move up', disabled: idx === 0 })
    up.addEventListener('click', () => {
      ;[state.playlist[idx - 1], state.playlist[idx]] = [state.playlist[idx], state.playlist[idx - 1]]
      save()
      renderPlaylist()
    })
    const down = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: '▼',
      title: 'Move down',
      disabled: idx === state.playlist.length - 1,
    })
    down.addEventListener('click', () => {
      ;[state.playlist[idx + 1], state.playlist[idx]] = [state.playlist[idx], state.playlist[idx + 1]]
      save()
      renderPlaylist()
    })
    const secs = el('input', { type: 'number', min: '1', value: String(item.seconds), title: 'Seconds' })
    secs.addEventListener('change', () => {
      item.seconds = Math.max(1, Number(secs.value) || 15)
      save()
    })
    const name = el('span', { cls: 'pname', textContent: p.name })
    const rm = el('button', { cls: 'btn xs danger', type: 'button', textContent: 'Remove' })
    rm.addEventListener('click', () => {
      state.playlist.splice(idx, 1)
      if (rt.playlistPos >= state.playlist.length) rt.playlistPos = 0
      save()
      renderPlaylist()
    })
    row.append(
      el('span', { cls: 'btn-group' }, up, down),
      secs,
      el('span', { cls: 'muted small', textContent: 's' }),
      name,
      rm
    )
    box.append(row)
  })
}

// Sequencer
export function renderSeq(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#seqMode button'))
    b.classList.toggle('active', b.dataset.mode === state.seqMode)
  $('seqPlay').textContent = rt.running ? '⏸ Pause' : '▶ Play'
  $<HTMLInputElement>('shuffleSecs').value = String(state.shuffleSeconds)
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
