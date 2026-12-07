// Patterns tab, desktop app: the connected Pixelblaze's saved patterns next to the library, and
// moving patterns between them. A library pattern remembers its copy on each device (by chip id),
// so saving again updates that copy instead of adding another.

import { type DevicePattern, api, message } from './bridge.ts'
import { connection, deviceKey } from './connection.ts'
import { $, el, menu } from './dom.ts'
import { libraryExtras, libraryTags, previewExtras, renderPatternList } from './patternsTab.ts'
import { type SavedPattern, save, state, uid } from './state.ts'
import { queuePreview } from './thumbs.ts'
import { liveStreaming, liveThrottled } from './liveView.ts'
import { RETRY_DELAYS_MS, previewPace } from './previewPacing.ts'
import { startupNote, startupReached } from './deviceStartup.ts'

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
export const deviceDeleteHooks: ((id: string) => void)[] = []
/** More entries for each library pattern's Pixelblaze menu. */
export const libraryMenuExtras: ((p: SavedPattern) => [string, () => void, string])[] = []

function say(text: string, kind: '' | 'ok' | 'err' | 'warn' = ''): void {
  const m = $('devPatternsMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}
function libSay(text: string, kind: '' | 'ok' | 'err' = ''): void {
  // Shown by the library and under the Patterns preview (both have these buttons).
  for (const id of ['importMsg', 'patPrevMsg']) {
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
    say(`${list.length} saved pattern${list.length === 1 ? '' : 's'}.`)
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

function render(): void {
  const dev = connection.device()
  const show = !!dev && dev.supported
  $('devPatternsBox').hidden = !show
  $('devPatternsOff').hidden = show
  if (!dev || !show) return
  $('devPatternsName').textContent = dev.name
  const box = $('devPatternList')
  box.textContent = ''
  for (const p of list) {
    const full = details.get(p.id)
    const lib = linked(p.id)
    const playing = p.id === dev.activeProgramId
    const row = el('div', { cls: 'item' + (playing ? ' active' : '') })
    const thumb = el('div', {
      cls: 'thumb' + (full?.preview ? '' : ' pending'),
      title: `Play ${p.name} on the Pixelblaze`,
    })
    if (full?.preview) thumb.style.backgroundImage = `url("${full.preview}")`
    thumb.addEventListener('click', () => void play(p.id, p.name))
    const name = el('span', { cls: 'pname', textContent: p.name, title: 'Play on the Pixelblaze' })
    name.addEventListener('click', () => void play(p.id, p.name))
    if (playing) name.append(el('span', { cls: 'tag', textContent: 'playing' }))
    if (lib)
      name.append(
        el('span', {
          cls: 'tag',
          textContent: lib.source === full?.source || !full ? 'in library' : 'library copy differs',
        })
      )
    const acts = el('span', { cls: 'acts' })
    const btn = (label: string, cls: string, fn: () => void, title = '') => {
      const b = el('button', { cls: 'btn xs ' + cls, type: 'button', textContent: label, title })
      b.addEventListener('click', fn)
      acts.append(b)
    }
    btn('Play', 'primary', () => void play(p.id, p.name), 'Play it on the Pixelblaze')
    for (const extra of deviceRowExtras) extra(p.id, p.name, (label, fn, title) => btn(label, '', fn, title))
    if (!lib) btn('Copy to library', '', () => void copyToLibrary(p.id), 'Add it to your library on this computer')
    else if (full && lib.source !== full.source)
      btn(
        'Update library copy',
        '',
        () => void copyToLibrary(p.id),
        `Replace "${lib.name}" in the library with this version`
      )
    if (confirmDelete.has(p.id)) {
      btn('Delete from Pixelblaze', 'danger', () => void remove(p.id, p.name))
      btn('Cancel', '', () => {
        confirmDelete.delete(p.id)
        render()
      })
    } else
      btn(
        'Delete',
        'danger',
        () => {
          confirmDelete.add(p.id)
          render()
        },
        'Delete it from the Pixelblaze (asks again first)'
      )
    row.append(thumb, name, acts)
    box.append(row)
  }
}

async function play(id: string, name: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    await api().device_play(dev.address, id)
    say(`Playing "${name}" on ${dev.name}.`, 'ok')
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

/** Save a library pattern on the device (updating its copy there). Resolves to its id there, or null. */
export async function saveThere(p: SavedPattern): Promise<string | null> {
  const dev = connection.device()
  if (!dev) return null
  const key = deviceKey(dev)
  const existing = p.devices?.[key]
  const replace = existing && list.some((x) => x.id === existing) ? existing : null
  try {
    libSay(`Compiling "${p.name}" with ${dev.name}'s compiler…`)
    const code = await connection.compile(p.source)
    libSay(`Saving "${p.name}" on ${dev.name}…`)
    const pid = await api().device_save_pattern(dev.address, p.name, p.source, code, p.preview ?? '', replace)
    p.devices = { ...(p.devices ?? {}), [key]: pid }
    save()
    details.delete(pid)
    libSay(`${replace ? 'Updated' : 'Saved'} "${p.name}" on ${dev.name}.`, 'ok')
    await loadList()
    return pid
  } catch (e) {
    libSay(message(e), 'err')
    return null
  }
}

export function setupDevicePatterns(): void {
  previewExtras.push((p, bar) => {
    const dev = connection.device()
    if (!connection.usable() || !dev) {
      bar.append(el('span', { cls: 'muted small', textContent: 'Connect a Pixelblaze (top right) to send it there.' }))
      return
    }
    const pid = p.devices?.[deviceKey(dev)]
    const onDevice = !!pid && list.some((x) => x.id === pid)
    const play = el('button', {
      cls: 'btn',
      type: 'button',
      textContent: 'Play on Pixelblaze',
      title: `Try it on ${dev.name} without adding it to its patterns`,
    })
    play.addEventListener('click', () => void playThere(p))
    const keep = el('button', {
      cls: 'btn success',
      type: 'button',
      textContent: onDevice ? 'Update on Pixelblaze' : 'Save to Pixelblaze',
      title: `Save it among ${dev.name}’s patterns`,
    })
    keep.addEventListener('click', () => void saveThere(p))
    bar.append(play, keep)
  })
  libraryTags.push((p) => {
    const dev = connection.device()
    const pid = dev ? p.devices?.[deviceKey(dev)] : undefined
    return pid && list.some((x) => x.id === pid) ? 'on Pixelblaze' : null
  })
  libraryExtras.push((p, acts) => {
    if (!connection.usable()) return
    const onDevice =
      !!p.devices?.[deviceKey(connection.device()!)] &&
      list.some((x) => x.id === p.devices![deviceKey(connection.device()!)])
    acts.append(
      menu('Pixelblaze ▾', [
        [
          'Play there (don’t save)',
          () => void playThere(p),
          'Try it on the Pixelblaze without adding it to its patterns',
        ],
        [
          onDevice ? 'Update it there' : 'Save it there',
          () => void saveThere(p),
          'Save it among the Pixelblaze’s patterns',
        ],
        ...libraryMenuExtras.map((extra) => extra(p)),
      ])
    )
  })
  $('devPatternsRefresh').addEventListener('click', () => {
    details.clear()
    void loadList(true) // download every preview again, not the copies kept on disk
  })
  $('devCopyAll').addEventListener('click', () => void copyAll())
  connection.onChange((dev) => {
    if (dev && dev.supported && dev.address !== loadedFor) {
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
    if (wasLoaded && !dev) renderPatternList() // drop the "on Pixelblaze" tags and menus
  })
  render()
}
