// Patterns tab, desktop app: the picked Pixelblaze's saved patterns (shown instead of the library while it is
// picked in the header menu), and moving patterns between them and the library. A library pattern remembers its copy on each device (by chip id),
// so saving again updates that copy instead of adding another.

import { type DevicePattern, api, message } from './bridge.ts'
import { connection, deviceKey } from './connection.ts'
import { $, download, el, safeFile } from './dom.ts'
import {
  confirmDeleteParts,
  emptyNote,
  kindTags,
  libraryListHooks,
  libraryMenuItems,
  libraryRowActs,
  libraryRowNotes,
  librarySelect,
  libraryShown,
  libraryTags,
  patternRow,
  renderKindChips,
  renderPatternList,
  rowButton,
  searchListeners,
  shownBySearch,
} from './patternsTab.ts'
import {
  type DeviceCopy,
  type SendResult,
  deviceCopy,
  inOrder,
  sameSource,
  selectShown,
  selectedLine,
  sendSummary,
  sendingLine,
} from './librarySend.ts'
import { type SavedPattern, save, state, uid } from './state.ts'
import { hash, queuePreview } from './thumbs.ts'
import { liveFrame, liveStreaming, liveThrottled } from './liveView.ts'
import { RETRY_DELAYS_MS, previewPace } from './previewPacing.ts'
import { startupNote, startupReached } from './deviceStartup.ts'
import { setSendPortedToPixelblaze } from './portPanel.ts'
import { type IconName, moreMenu } from './patternIcons.ts'
import { type PreviewGeometry, previewThumb } from './patternPreviews.ts'
import { toEpe } from './patternFiles.ts'
import { type SharePattern, openShare, sharePayload } from './patternShare.ts'
import { onTargetChange, target } from './target.ts'

let list: { id: string; name: string }[] = []
const details = new Map<string, DevicePattern>() // program id -> full pattern (fetched lazily)
const confirmDelete = new Set<string>()
let loadedFor = '' // device address the list belongs to
let busy = false

/** The device's saved patterns as last read (id and name). */
export const deviceList = (): readonly { id: string; name: string }[] => list
/** A device pattern's preview (JPEG data URL), once fetched. */
export const devicePreview = (id: string): string => details.get(id)?.preview ?? ''
/** Other modules' additions: buttons on each device pattern, and what to do when the list changes or a pattern goes. */
export const deviceRowExtras: ((
  id: string,
  name: string,
  add: (label: string, fn: () => void, title: string) => void
) => void)[] = []
export const deviceListHooks: (() => void)[] = []
/** Told when the user plays a saved pattern on the Pixelblaze (picked from Saved Patterns, or opened in the editor):
 * devicePlaylist.ts pauses the sequencer, as firmware 4 does. */
export const devicePickHooks: ((id: string, why: 'saved' | 'editor') => Promise<void>)[] = []

/** Tell the others a saved pattern was played (and wait for them, e.g. the pause). */
export async function notePick(id: string, why: 'saved' | 'editor'): Promise<void> {
  for (const fn of devicePickHooks) await fn(id, why)
}
export const deviceDeleteHooks: ((id: string) => void)[] = []
/** More entries for each library pattern's Pixelblaze menu. */
export const libraryMenuExtras: ((p: SavedPattern) => [string, () => void, string])[] = []

function say(text: string, kind: '' | 'ok' | 'err' | 'warn' = ''): void {
  const m = $('devPatternsMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}
function libSay(text: string, kind: '' | 'ok' | 'err' = ''): void {
  // Shown in the library's heading, next to the patterns these buttons are on.
  for (const id of ['importMsg']) {
    const m = $(id)
    m.textContent = text
    m.className = 'small ' + (kind || 'muted')
  }
}

/** A device pattern's code as kept on this computer (downloaded earlier), without asking the device; undefined
 * when there is no copy here yet. */
export async function keptSource(id: string): Promise<string | undefined> {
  if (details.has(id)) return details.get(id)!.source
  const dev = connection.device()
  if (!dev) return undefined
  const kept = (await api().device_patterns_cached(dev.address, [id]))[id]
  if (kept) details.set(id, kept)
  return kept?.source
}

/** A device pattern in full (downloaded if there's no copy on this computer yet). */
export async function devicePattern(id: string): Promise<DevicePattern | undefined> {
  if (!details.has(id)) await keptSource(id)
  return fetchOne(id)
}

/** Read the device's pattern list again (after saving patterns there). */
export const reloadDevicePatterns = (): Promise<void> => loadList()

/** Draw the pattern rows again (their + shows in Playlist mode only). */
export const redrawDevicePatterns = (): void => render()

/** Forget the copy of a device pattern kept here (it was just replaced on the device). */
export const forgetDevicePattern = (id: string): void => void details.delete(id)

/** The library pattern linked to a program id on the connected device. */
export function linked(programId: string): SavedPattern | undefined {
  const dev = connection.device()
  if (!dev) return undefined
  const key = deviceKey(dev)
  return state.patterns.find((p) => p.devices?.[key] === programId)
}

async function loadList(fresh = false): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  say(`Reading ${dev.name}'s patterns…`)
  try {
    list = await api().device_patterns(dev.address)
    loadedFor = dev.address
    say('') // as on firmware 4, no count under Saved Patterns
  } catch (e) {
    say(message(e), 'err')
    startupReached('previews', dev.address) // no list, no previews: the map is next
  }
  render()
  renderPatternList()
  for (const hook of deviceListHooks) hook()
  void fetchPreviews(fresh)
}

async function fetchOne(id: string): Promise<DevicePattern | undefined> {
  const dev = connection.device()
  if (!dev) return undefined
  if (!details.has(id)) details.set(id, await api().device_pattern(dev.address, id))
  return details.get(id)
}

let previewRun = 0 // a newer run (another device, a reload) makes an older one stop

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Fill in thumbnails, the first step after connecting (see deviceStartup.ts). Previews kept on disk
 * from earlier show at once; the rest are downloaded one at a time: a Pixelblaze's web server is slow
 * and cuts parallel downloads short. After each download the link gets a rest, longer when downloads
 * (or the live view) look slow (previewPacing.ts). Failures are tried again later, a few times. A kept
 * copy is used unless the pattern's name on the device changed, or ``fresh`` (the Refresh button): a
 * pattern edited on the device keeps its id, and re-downloading every copy would crowd the live view.
 */
async function fetchPreviews(fresh = false): Promise<void> {
  const run = ++previewRun
  const dev = connection.device()
  if (!dev) return
  const address = dev.address
  const current = () => run === previewRun && connection.device()?.address === address
  const plural = (n: number) => `${n} pattern preview${n === 1 ? '' : 's'}`
  // 1. Kept on disk (and still named the same on the device): show straight away.
  let kept = 0
  try {
    const cached = fresh
      ? {}
      : await api().device_patterns_cached(
          address,
          list.filter((p) => !details.has(p.id)).map((p) => p.id)
        )
    for (const p of list) {
      const copy = cached[p.id]
      if (copy && copy.name === p.name) {
        details.set(p.id, copy)
        kept++
      }
    }
    if (kept) {
      render()
      redrawLibrarySoon() // the "on Pixelblaze" tags can now say same or different
      for (const hook of deviceListHooks) hook()
    }
  } catch {
    /* no disk copies: download them all */
  }
  // 2. Download the rest, one at a time.
  let todo = list.filter((p) => !details.has(p.id)).map((p) => p.id)
  for (let attempt = 0; todo.length && current(); attempt++) {
    const total = todo.length
    const failed: string[] = []
    for (const [k, id] of todo.entries()) {
      if (!current()) return
      const where = `${k + 1} of ${total}${attempt ? ', trying again' : ''}`
      if (!attempt) startupNote('previews', `Loading pattern previews from ${dev.name} (${where})…`, lastSlow)
      const started = performance.now()
      let bytes = 0
      try {
        const got = await fetchOne(id)
        bytes = got ? Math.round(got.preview.length * 0.75) + got.source.length : 0 // about the file's size
        render()
        redrawLibrarySoon()
        for (const hook of deviceListHooks) hook()
      } catch {
        failed.push(id)
      }
      if (k === total - 1) break
      const pace = previewPace(bytes, performance.now() - started, liveStreaming(), liveThrottled())
      lastSlow = pace.slow
      if (pace.gapMs > 0) await sleep(pace.gapMs)
    }
    if (!current()) return
    if (!attempt) {
      startupNote('previews', '')
      startupReached('previews', address) // the map is next, whatever failed
    }
    todo = failed.filter((id) => !details.has(id))
    const wait = RETRY_DELAYS_MS[attempt]
    if (!todo.length) break
    if (wait === undefined) {
      startupNote(
        'previews',
        `${plural(todo.length)} couldn't be loaded from ${dev.name}; they show without a picture.`,
        true
      )
      break
    }
    startupNote('previews', `${plural(todo.length)} didn't load; trying again in ${Math.round(wait / 1000)} s.`, true)
    await sleep(wait)
  }
  if (!todo.length) startupNote('previews', '')
  startupReached('previews', address)
}
let lastSlow = false

/** A Pixelblaze pattern's picture on its map, for other tabs (the Playlist tab's list and clips); null when there is
 * no 2D/3D map or no code read yet (they keep their strip pictures then). */
export function deviceMapThumb(id: string): HTMLElement | null {
  const g = deviceGeometry()
  const dev = connection.device()
  const full = details.get(id)
  if (!g || !dev || !full) return null
  return previewThumb({
    key: `dev:${deviceKey(dev)}:${id}:${hash(full.source ?? '')}:${hash(full.preview ?? '')}`,
    geometry: g,
    strip: full.preview || undefined,
    code: () => details.get(id)?.source ?? keptSource(id),
    numberMode: dev.level === 'v4' ? 'fw4' : 'fw3',
  })
}

/** The Pixelblaze's map for the previews, from the live view (null: no 2D/3D map there, so strips show). */
function deviceGeometry(): PreviewGeometry | null {
  const g = liveFrame()?.geom
  if (!g?.normMap || g.dims < 2) return null
  const count = Math.min(g.pixels, Math.floor(g.normMap.length / 3))
  if (!count) return null
  // A short fingerprint of the map: some of its numbers, so a new map makes new pictures.
  let sig = 0
  const stride = Math.max(1, Math.floor(g.normMap.length / 64))
  for (let i = 0; i < g.normMap.length; i += stride) sig = Math.imul(sig ^ Math.round(g.normMap[i]! * 65535), 16777619)
  return {
    world: g.normMap,
    count,
    dims: g.dims,
    ratio: g.ratio,
    pixels: g.pixels,
    points: null,
    mapMode: 'fill',
    sig: `dev:${g.pixels}:${g.dims}:${sig >>> 0}`,
  }
}

/** Icons for the other modules' row buttons (by their label); the rest go into the row's ⋯ menu. */
const EXTRA_ICONS: Record<string, IconName> = { '+ Playlist': 'plus', Edit: 'pencil' }

let pendingPlay = '' // asked to play, not playing yet
let drawnSig: string | null = null // the map the previews were drawn for

/** The live view reads the Pixelblaze's map after the list: draw the previews again once it (or a new map) is in. */
function watchMap(): void {
  window.setInterval(() => {
    if (target() !== 'pixelblaze' || $('tab-patterns').hidden) return
    if ((deviceGeometry()?.sig ?? null) !== drawnSig) render()
  }, 2000)
}

function render(): void {
  const dev = connection.device()
  if (!dev || !connection.usable()) {
    $('devPatternList').textContent = ''
    return
  }
  $('devPatternsName').textContent = dev.name
  if (target() === 'pixelblaze') renderKindChips(list.map((p) => ({ name: p.name, source: details.get(p.id)?.source })))
  const box = $('devPatternList')
  box.textContent = ''
  if (pendingPlay === dev.activeProgramId) pendingPlay = ''
  const g = deviceGeometry()
  drawnSig = g?.sig ?? null
  const shown = list.filter((p) => shownBySearch(p.name, details.get(p.id)?.source))
  // A search also matches code, which is read from the Pixelblaze one pattern at a time after it connects.
  const query = (document.getElementById('patSearch') as HTMLInputElement | null)?.value.trim() ?? ''
  const unread = query ? list.filter((p) => !details.has(p.id)).length : 0
  if (unread)
    box.append(
      el('p', {
        cls: 'small muted',
        textContent: `Searching names and code; ${unread} pattern${unread === 1 ? "'s" : "s'"} code is still being read from ${dev.name}, so a match there may show up shortly.`,
      })
    )
  if (!shown.length) {
    box.append(emptyNote(list.length))
    return
  }
  const key = deviceKey(dev)
  const numberMode = dev.level === 'v4' ? 'fw4' : 'fw3'
  for (const p of shown) {
    const full = details.get(p.id)
    const lib = linked(p.id)
    const playing = p.id === dev.activeProgramId
    const tags = kindTags(full?.source, p.name)
    if (lib)
      tags.push(
        el('span', {
          cls: 'tag',
          textContent: !full || sameSource(lib.source, full.source) ? 'in library' : 'library copy differs',
        })
      )
    const thumb = previewThumb({
      key: `dev:${key}:${p.id}:${hash(full?.source ?? '')}:${hash(full?.preview ?? '')}`,
      geometry: g,
      strip: full?.preview || undefined,
      code: () => details.get(p.id)?.source ?? keptSource(p.id),
      numberMode,
      live: playing ? () => liveFrame()?.colors ?? null : undefined,
    })
    let acts: HTMLElement[]
    if (confirmDelete.has(p.id)) {
      acts = confirmDeleteParts(
        `Delete ${p.name} from the Pixelblaze?`,
        () => void remove(p.id, p.name),
        () => {
          confirmDelete.delete(p.id)
          render()
        }
      )
    } else {
      // Firmware 4's order: add to the playlist, edit; then ours: into the library, export, more, delete.
      const icons = new Map<IconName, HTMLElement>()
      const menuItems: [string, () => void, string][] = []
      for (const extra of deviceRowExtras)
        extra(p.id, p.name, (label, fn, title) => {
          const ic = EXTRA_ICONS[label]
          if (ic) icons.set(ic, rowButton(ic, label === 'Edit' ? `Edit ${p.name}` : title, fn))
          else menuItems.push([label, fn, title])
        })
      const toLib = !lib
        ? rowButton('toLibrary', `Copy ${p.name} to your library on this computer`, () => void copyToLibrary(p.id))
        : full && !sameSource(lib.source, full.source)
          ? rowButton(
              'toLibrary',
              `Update the library copy: replace "${lib.name}" in the library with this version`,
              () => void copyToLibrary(p.id)
            )
          : rowButton('toLibrary', `${p.name} is in your library`, () => {}, { disabled: true })
      acts = [
        ...Object.values(EXTRA_ICONS).flatMap((ic) => icons.get(ic) ?? []),
        toLib,
        rowButton('download', `Export ${p.name} (.epe)`, () => void exportOne(p.id, p.name)),
        rowButton('share', `Share ${p.name} to the online pattern library (you review it there first)`, () =>
          openShare(p.name, () => shareOne(p.id, p.name))
        ),
        ...(menuItems.length ? [moreMenu(`More for ${p.name}`, menuItems)] : []),
        rowButton(
          'trash',
          `Delete ${p.name}`,
          () => {
            confirmDelete.add(p.id)
            render()
          },
          { cls: 'danger' }
        ),
      ]
    }
    box.append(
      patternRow({
        name: p.name,
        thumb,
        tags,
        acts,
        active: playing,
        busy: p.id === pendingPlay,
        onPlay: () => void play(p.id, p.name),
      })
    )
  }
}

/** Save a Pixelblaze pattern as a .epe file (its code and preview, downloaded if not kept here yet). */
async function exportOne(id: string, name: string): Promise<void> {
  try {
    const full = await devicePattern(id)
    if (!full) return
    await download(
      `${safeFile(name)}.epe`,
      toEpe({ id, name: full.name, source: full.source, preview: full.preview }),
      'application/json'
    )
  } catch (e) {
    say(`Couldn't export ${name}: ${message(e)}`, 'err')
  }
}

/** A Pixelblaze pattern as firmware 4 shares it: code, stored preview and control values. */
async function shareOne(id: string, name: string): Promise<SharePattern> {
  const dev = connection.device()
  const full = await devicePattern(id)
  if (!full) throw new Error(`${name} isn't on the Pixelblaze any more.`)
  let controls: Record<string, number | number[]> = {}
  try {
    if (dev) controls = await api().device_controls(dev.address, id)
  } catch {
    /* shared without its control values */
  }
  return sharePayload({ name: full.name || name, id, source: full.source, preview: full.preview, controls })
}

async function play(id: string, name: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  pendingPlay = id
  render()
  try {
    await api().device_play(dev.address, id)
    connection.noteProgram({ address: dev.address, activeProgramId: id, activeProgramName: name })
    await notePick(id, 'saved')
    say('') // the statement above Patterns Sequencer says what plays
    await connection.refresh()
  } catch (e) {
    say(message(e), 'err')
  }
}

async function copyToLibrary(id: string, quiet = false): Promise<boolean> {
  const dev = connection.device()
  if (!dev) return false
  try {
    const full = await fetchOne(id)
    if (!full) return false
    const key = deviceKey(dev)
    const lib = linked(id)
    if (lib) {
      lib.name = full.name
      lib.source = full.source
      lib.preview = full.preview || lib.preview
      lib.previewKey = undefined
      queuePreview(lib.id)
    } else {
      const p: SavedPattern = { id: uid(), name: full.name, source: full.source, devices: { [key]: id } }
      if (full.preview) p.preview = full.preview
      state.patterns.push(p)
    }
    save()
    if (!quiet) say(`"${full.name}" is in your library.`, 'ok')
    renderPatternList()
    render()
    return true
  } catch (e) {
    say(message(e), 'err')
    return false
  }
}

async function copyAll(): Promise<void> {
  if (busy) return
  busy = true
  const todo = list.filter((p) => !linked(p.id))
  let done = 0
  for (const p of todo) {
    say(`Copying ${done + 1} of ${todo.length}: ${p.name}…`)
    if (await copyToLibrary(p.id, true)) done++
  }
  say(
    todo.length
      ? `Copied ${done} pattern${done === 1 ? '' : 's'} into your library.`
      : 'Everything is already in your library.',
    'ok'
  )
  busy = false
}

async function remove(id: string, name: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  confirmDelete.delete(id)
  try {
    await api().device_delete_pattern(dev.address, id)
    const lib = linked(id)
    if (lib?.devices) {
      delete lib.devices[deviceKey(dev)]
      save()
    }
    details.delete(id)
    say(`Deleted "${name}" from ${dev.name}.`, 'ok')
    for (const hook of deviceDeleteHooks) hook(id)
    await loadList()
  } catch (e) {
    say(message(e), 'err')
  }
}

/** Library actions: try a library pattern on the device, or save it there. */
async function playThere(p: SavedPattern): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    libSay(`Compiling "${p.name}" with ${dev.name}'s compiler…`)
    const code = await connection.compile(p.source)
    await api().device_run(dev.address, code, p.name)
    libSay(`Playing "${p.name}" on ${dev.name} (not saved there).`, 'ok')
    await connection.refresh()
  } catch (e) {
    libSay(message(e), 'err')
  }
}

// ── Sending library patterns to the Pixelblaze: the send icon on each row, Select mode, the "on Pixelblaze" tag ──

type Note = { text: string; kind: '' | 'ok' | 'err' }
const rowNotes = new Map<string, Note>() // library id -> what its send is doing, or how it went
let sendChain: Promise<unknown> = Promise.resolve() // one send at a time: a Pixelblaze copes badly with several
let batch: { stop: boolean } | null = null // sending the ticked patterns
let selectNote: Note = { text: '', kind: '' }
let libRedraw = 0

/** Draw the library's rows again soon (once, however often it's asked meanwhile). */
function redrawLibrarySoon(): void {
  if (libRedraw || target() !== 'emulator') return
  libRedraw = window.setTimeout(() => {
    libRedraw = 0
    renderPatternList()
  }, 300)
}

function rowSay(id: string, text: string, kind: Note['kind'] = ''): void {
  const note = { text, kind }
  rowNotes.set(id, note)
  if (kind === 'ok')
    window.setTimeout(() => {
      if (rowNotes.get(id) === note) {
        rowNotes.delete(id)
        renderPatternList()
      }
    }, 8000)
  renderPatternList()
}
/** What the last send of a library pattern said in its row (how it went), if anything. */
export const sendNote = (id: string): string => rowNotes.get(id)?.text ?? ''
const sending = (id: string): boolean => {
  const n = rowNotes.get(id)
  return !!n?.text && !n.kind
}

/** How a library pattern stands on the connected Pixelblaze (not there, same code, different code, not known yet). */
function copyOnDevice(p: SavedPattern): DeviceCopy {
  const dev = connection.device()
  if (!dev || !connection.usable()) return 'none'
  const pid = p.devices?.[deviceKey(dev)]
  const on = !!pid && list.some((x) => x.id === pid)
  return deviceCopy(p.source, on, pid ? details.get(pid)?.source : undefined)
}

/** Run sends one after another. */
function queued<T>(fn: () => Promise<T>): Promise<T> {
  const run = sendChain.then(fn)
  sendChain = run.catch(() => undefined)
  return run
}

/** Compile a library pattern with the device's compiler and save it there (updating its copy). Shows how it goes in
 * the pattern's row; doesn't read the device's list again (the caller does, once). */
async function saveOne(p: SavedPattern): Promise<{ pid: string } | { error: string }> {
  const dev = connection.device()
  if (!dev || !connection.usable()) {
    const error = 'No Pixelblaze is connected any more.'
    rowSay(p.id, error, 'err')
    return { error }
  }
  const key = deviceKey(dev)
  const existing = p.devices?.[key]
  const replace = existing && list.some((x) => x.id === existing) ? existing : null
  try {
    rowSay(p.id, `Compiling with ${dev.name}'s compiler…`)
    const code = await connection.compile(p.source)
    rowSay(p.id, `${replace ? 'Updating it' : 'Saving it'} on ${dev.name}…`)
    const pid = await api().device_save_pattern(dev.address, p.name, p.source, code, p.preview ?? '', replace)
    p.devices = { ...(p.devices ?? {}), [key]: pid }
    save()
    // What the device has now is what was just sent: the tags can say "same" without downloading it again.
    details.set(pid, { id: pid, name: p.name, source: p.source, preview: p.preview ?? '' })
    const at = list.findIndex((x) => x.id === pid)
    if (at >= 0) list[at] = { id: pid, name: p.name }
    else list.push({ id: pid, name: p.name })
    rowSay(p.id, `${replace ? 'Updated' : 'Saved'} on ${dev.name}.`, 'ok')
    return { pid }
  } catch (e) {
    const error = message(e)
    rowSay(p.id, `Not saved on ${dev.name}: ${error}`, 'err')
    return { error }
  }
}

/** Save a library pattern on the device (updating its copy there). Resolves to its id there, or null. */
export async function saveThere(p: SavedPattern): Promise<string | null> {
  const dev = connection.device()
  if (!dev) return null
  if (sending(p.id)) return null // already on its way
  rowSay(p.id, 'Waiting to send…')
  const r = await queued(() => saveOne(p)) // the row says how it went
  if ('error' in r) return null
  if (!batch) await loadList()
  return r.pid
}

/** Port to firmware 4's "Send to Pixelblaze": save each firmware 4 copy on the connected Pixelblaze. */
async function sendPorted(patterns: SavedPattern[]): Promise<string> {
  const dev = connection.device()
  if (!dev) throw new Error('Connect to a Pixelblaze first.')
  if (dev.level !== 'v4')
    throw new Error(`${dev.name} runs firmware ${dev.firmware}; these copies are for firmware 4. Send the originals.`)
  const results: SendResult[] = []
  for (const p of patterns) {
    const r = await queued(() => saveOne(p))
    results.push('error' in r ? { name: p.name, error: r.error } : { name: p.name })
  }
  await loadList()
  return sendSummary(results, patterns.length, dev.name)
}

/** Adds saved patterns to the end of the device's playlist (devicePlaylist.ts sets it); resolves to a line saying
 * what it did. ``can`` says whether the device has a playlist to add to. */
let playlistAdder: { can: () => boolean; add: (items: { id: string; name: string }[]) => Promise<string> } | null = null
export function setPlaylistAdder(a: typeof playlistAdder): void {
  playlistAdder = a
}

/** Select mode's "Send selected": save the ticked patterns on the device one at a time, carrying on past failures. */
async function sendSelected(andPlaylist: boolean): Promise<void> {
  const dev = connection.device()
  if (!dev || !connection.usable() || batch) return
  const todo = inOrder(state.patterns, librarySelect.ids)
  if (!todo.length) return
  batch = { stop: false }
  const results: SendResult[] = []
  const saved: { id: string; name: string }[] = []
  let lost = false
  for (const p of todo) rowNotes.set(p.id, { text: 'Waiting to send…', kind: '' })
  for (const [k, p] of todo.entries()) {
    if (batch.stop) break
    if (!connection.usable() || connection.device()?.address !== dev.address) {
      lost = true
      break
    }
    selectNote = { text: sendingLine(k + 1, todo.length, p.name), kind: '' }
    renderSelectBar()
    const r = await queued(() => saveOne(p))
    if ('error' in r) results.push({ name: p.name, error: r.error })
    else {
      results.push({ name: p.name })
      saved.push({ id: r.pid, name: p.name })
      librarySelect.ids.delete(p.id) // what's left ticked is what still needs sending
    }
  }
  for (const p of todo) if (rowNotes.get(p.id)?.text === 'Waiting to send…') rowNotes.delete(p.id) // stopped
  let tail = ''
  if (andPlaylist && saved.length && playlistAdder && !lost) {
    selectNote = { text: `Adding ${saved.length} to ${dev.name}'s playlist…`, kind: '' }
    renderSelectBar()
    tail = ' ' + (await playlistAdder.add(saved))
  }
  batch = null
  const failed = results.some((r) => r.error !== undefined)
  selectNote = {
    text:
      sendSummary(results, todo.length, dev.name) +
      (lost ? ` Lost the connection to ${dev.name}.` : '') +
      tail +
      (failed ? ' The ones not saved stay ticked: send them again once the problem is fixed.' : ''),
    kind: failed || lost ? 'err' : 'ok',
  }
  renderPatternList()
  if (!lost) await loadList()
}

function setSelectMode(on: boolean): void {
  librarySelect.on = on
  if (!on) {
    librarySelect.ids = new Set()
    librarySelect.last = null
    selectNote = { text: '', kind: '' }
  }
  renderPatternList()
}

/** The Select button in the Saved Patterns heading and, in Select mode, the bar under the filters. */
function renderSelectBar(): void {
  const btn = document.getElementById('libSelectBtn') as HTMLButtonElement | null
  const bar = document.getElementById('libSelectBar')
  if (!btn || !bar) return
  const dev = connection.device()
  const can = !!dev && connection.usable()
  btn.hidden = !can
  btn.disabled = !!batch
  btn.textContent = librarySelect.on ? 'Done' : 'Select'
  btn.title = librarySelect.on
    ? 'Leave Select mode (clicking a pattern plays it again)'
    : `Tick several library patterns to save them on ${dev?.name ?? 'the Pixelblaze'} in one go`
  btn.setAttribute('aria-pressed', String(librarySelect.on))
  bar.hidden = !(dev && (batch || (can && librarySelect.on)))
  bar.textContent = ''
  if (bar.hidden || !dev) return
  const shownTicked = libraryShown.filter((id) => librarySelect.ids.has(id)).length
  const allShown = libraryShown.length > 0 && shownTicked === libraryShown.length
  const button = (text: string, title: string, fn: () => void, opts: { disabled?: boolean; cls?: string } = {}) => {
    const b = el('button', { cls: 'btn xs' + (opts.cls ? ' ' + opts.cls : ''), type: 'button', textContent: text })
    b.title = title
    b.disabled = !!opts.disabled
    b.addEventListener('click', fn)
    return b
  }
  const busy = !!batch
  const count = el('span', {
    cls: 'small pt-selcount',
    textContent: selectedLine(librarySelect.ids.size, shownTicked),
  })
  bar.append(
    count,
    button(
      `Select all shown (${libraryShown.length})`,
      'Tick every pattern the search and the filter show now',
      () => {
        librarySelect.ids = selectShown(librarySelect.ids, libraryShown, true)
        renderPatternList()
      },
      { disabled: busy || allShown }
    ),
    button(
      'Select none',
      'Untick every pattern',
      () => {
        librarySelect.ids = new Set()
        renderPatternList()
      },
      { disabled: busy || !librarySelect.ids.size }
    ),
    button(
      `Send selected to ${dev.name}`,
      `Save the ticked patterns on ${dev.name}, one at a time (patterns already there are updated)`,
      () => void sendSelected(false),
      { disabled: busy || !librarySelect.ids.size, cls: 'primary' }
    )
  )
  if (playlistAdder?.can())
    bar.append(
      button(
        'Send and add to its playlist',
        `Save the ticked patterns on ${dev.name}, then add them to the end of its playlist (ones already in it stay where they are)`,
        () => void sendSelected(true),
        { disabled: busy || !librarySelect.ids.size }
      )
    )
  if (batch) {
    const stop = batch
    bar.append(
      button('Stop', 'Stop after the pattern being sent now', () => {
        stop.stop = true
        selectNote = { text: 'Stopping after this one…', kind: '' }
        renderSelectBar()
      })
    )
  }
  if (selectNote.text)
    bar.append(el('div', { cls: 'small pt-selmsg ' + (selectNote.kind || 'muted'), textContent: selectNote.text }))
}

export function setupDevicePatterns(): void {
  setSendPortedToPixelblaze(sendPorted)
  libraryTags.push((p) => {
    const dev = connection.device()
    const copy = copyOnDevice(p)
    if (!dev || copy === 'none') return null
    if (copy === 'unknown')
      return { text: 'on Pixelblaze', title: `${dev.name} has a copy; still checking whether it is the same as this.` }
    if (copy === 'same') return { text: 'on Pixelblaze, same', title: `${dev.name}'s copy is the same as this one.` }
    return {
      text: 'on Pixelblaze, different',
      cls: 'differs',
      title: `${dev.name}'s copy has different code from this one in your library.`,
      action: {
        label: 'Update it there',
        title: `Replace ${dev.name}'s copy with this version`,
        fn: () => void saveThere(p),
      },
    }
  })
  libraryRowActs.push((p) => {
    const dev = connection.device()
    if (!dev || !connection.usable()) return []
    const copy = copyOnDevice(p)
    const label =
      copy === 'none'
        ? `Save ${p.name} on ${dev.name}`
        : copy === 'same'
          ? `${dev.name} has this same version; click to save it there again`
          : `Update ${p.name} on ${dev.name} (replace its copy there)`
    return [rowButton('toDevice', label, () => void saveThere(p), { disabled: sending(p.id) })]
  })
  libraryRowNotes.push((p) => rowNotes.get(p.id) ?? null)
  libraryListHooks.push(renderSelectBar)
  $('libSelectBtn').addEventListener('click', () => setSelectMode(!librarySelect.on))
  libraryMenuItems.push((p) => {
    const dev = connection.device()
    if (!dev || !connection.usable()) return []
    const pid = p.devices?.[deviceKey(dev)]
    const onDevice = !!pid && list.some((x) => x.id === pid)
    return [
      [
        `Play on ${dev.name} (don’t save)`,
        () => void playThere(p),
        'Try it on the Pixelblaze without adding it to its patterns',
      ],
      [
        onDevice ? `Update it on ${dev.name}` : `Save it on ${dev.name}`,
        () => void saveThere(p),
        'Save it among the Pixelblaze’s patterns',
      ],
      ...libraryMenuExtras.map((extra) => extra(p)),
    ]
  })
  $('devPatternsRefresh').addEventListener('click', () => {
    details.clear()
    void loadList(true) // download every preview again, not the copies kept on disk
  })
  $('devCopyAll').addEventListener('click', () => void copyAll())
  connection.setNameLookup((id) => list.find((x) => x.id === id)?.name)
  connection.onChange((dev) => {
    if (dev && connection.usable() && dev.address !== loadedFor) {
      details.clear()
      void loadList()
      return
    }
    const wasLoaded = !!loadedFor
    if (!dev) {
      list = []
      loadedFor = ''
    }
    render() // the periodic check only moves the "playing" tag
    if (librarySelect.on && !batch && !(dev && connection.usable()))
      setSelectMode(false) // nothing to send to
    else if (wasLoaded && !dev)
      renderPatternList() // drop the "on Pixelblaze" tags and menus
    else renderSelectBar() // a renamed Pixelblaze: "Send selected to <name>"
  })
  onTargetChange(() => render())
  watchMap()
  searchListeners.push(() => {
    if (target() === 'pixelblaze') render()
  })
  render()
}
