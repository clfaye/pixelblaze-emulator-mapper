// Patterns tab, desktop app: the connected Pixelblaze's own sequencer and playlist, in the same shape as the
// emulator's (Off / Shuffle All / Playlist, Restart / Previous / Pause / Next, the shuffle time). Add the device's
// patterns to the playlist, set how long each plays, reorder, remove. Every change is written to the device
// straight away.

import { type DevicePlaylist, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import {
  deviceDeleteHooks,
  deviceList,
  deviceListHooks,
  devicePreview,
  deviceRowExtras,
  libraryMenuExtras,
  saveThere,
} from './devicePatterns.ts'

export const DEFAULT_SECONDS = 60

let pl: DevicePlaylist | null = null
let loadedFor = ''
let loading = false
let confirmClear = false
let writing: Promise<unknown> = Promise.resolve()

function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('devPlMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

const nameOf = (id: string): string | undefined => deviceList().find((p) => p.id === id)?.name

/** "1 h 5 min", "2 min 30 s", "45 s". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h) return m ? `${h} h ${m} min` : `${h} h`
  if (m) return r ? `${m} min ${r} s` : `${m} min`
  return `${r} s`
}

/** The device's playlist and sequencer as last read (null before it was read). */
export const devicePlaylistNow = (): DevicePlaylist | null => pl

/** Read the playlist from the device again (after a change made elsewhere, e.g. the AI connector). */
export const reloadDevicePlaylist = (): Promise<void> => load()

async function load(): Promise<void> {
  const dev = connection.device()
  if (!dev?.supported || loading) return
  loading = true
  loadedFor = dev.address // also after a failure: Refresh tries again, the pattern list's updates don't
  try {
    pl = await api().device_playlist(dev.address)
    say('')
  } catch (e) {
    say(message(e), 'err')
  } finally {
    loading = false
  }
  render()
}

/** Write a new list to the device (one write at a time) and show what it now has. */
function write(items: { id: string; ms: number }[], done: string, position?: number): Promise<unknown> {
  const run = writing.then(async () => {
    const dev = connection.device()
    if (!dev) return
    try {
      say('Saving the playlist on the Pixelblaze…')
      pl = await api().device_set_playlist(dev.address, items, position ?? null)
      say(done, 'ok')
      await connection.refresh()
    } catch (e) {
      say(message(e), 'err')
      await load()
    }
    render()
  })
  writing = run.catch(() => undefined)
  return run
}

/** Add a device pattern at the end of the playlist. */
export function addToPlaylist(id: string, name = nameOf(id) ?? 'pattern'): Promise<unknown> {
  if (!pl) return Promise.resolve()
  return write([...pl.items, { id, ms: DEFAULT_SECONDS * 1000 }], `Added "${name}" to the playlist.`)
}

async function jump(index: number): Promise<void> {
  const dev = connection.device()
  if (!dev || !pl) return
  try {
    pl = await api().device_playlist_position(dev.address, index)
    say(`Playing entry ${index + 1}.`, 'ok')
    await connection.refresh()
  } catch (e) {
    say(message(e), 'err')
  }
  render()
}

/** Change the device's sequencer settings, then read back what it does now. */
async function setSequencer(values: Record<string, unknown>, done: string): Promise<void> {
  const dev = connection.device()
  if (!dev || !pl) return
  try {
    await api().device_set_settings(dev.address, values)
    say(done, 'ok')
  } catch (e) {
    say(message(e), 'err')
  }
  await load()
  await connection.refresh()
}

const MODES = ['Off', 'Shuffle All', 'Playlist']

function setMode(mode: number): void {
  if (!pl) return
  if (mode === 2 && !pl.items.length) {
    say('Add some patterns to its playlist first.', 'err')
    return
  }
  void setSequencer(
    mode === 0 ? { sequencerMode: 0, runSequencer: false } : { sequencerMode: mode, runSequencer: true },
    mode === 0
      ? 'Sequencer off: the Pixelblaze keeps playing the pattern it is on.'
      : mode === 1
        ? 'The Pixelblaze shuffles all its patterns.'
        : 'The Pixelblaze plays its playlist.'
  )
}

/** The device's patterns in the order the library shows them (by name), for stepping when not in Playlist. */
const byName = (): { id: string; name: string }[] => deviceList().slice()

/** Previous / Next: in Playlist mode the entry before or after; otherwise the pattern before or after by name,
 * or (Shuffle All, Next) another one at random, as the emulator does. */
async function step(dir: 1 | -1): Promise<void> {
  const dev = connection.device()
  if (!dev || !pl) return
  if (pl.mode === 2 && pl.items.length) {
    const at = currentIndex(pl, dev.activeProgramId)
    await jump((Math.max(0, at) + dir + pl.items.length) % pl.items.length)
    return
  }
  const pats = byName()
  if (!pats.length) return
  const i = pats.findIndex((x) => x.id === dev.activeProgramId)
  let j = (i + dir + pats.length) % pats.length
  if (pl.mode === 1 && pats.length > 1) {
    j = i
    while (j === i) j = Math.floor(Math.random() * pats.length)
  }
  await playOne(pats[j]!.id, pats[j]!.name)
}

async function playOne(id: string, name: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    await api().device_play(dev.address, id)
    say(`Playing "${name}" on ${dev.name}.`, 'ok')
    await connection.refresh()
  } catch (e) {
    say(message(e), 'err')
  }
  render()
}

/** Where the playing pattern is in the playlist: the device's position if that's the playing pattern, else the
 * playing pattern's place (the position read last goes stale while the sequencer moves on). */
function currentIndex(p: DevicePlaylist, active: string | null | undefined): number {
  return p.items[p.position]?.id === active ? p.position : p.items.findIndex((x) => x.id === active)
}

function renderSequencer(): void {
  const dev = connection.device()
  $('devSeqName').textContent = dev?.name ?? 'the Pixelblaze'
  for (const b of document.querySelectorAll<HTMLButtonElement>('#devSeqMode button')) {
    b.classList.toggle('active', !!pl && Number(b.dataset.mode) === pl.mode)
    b.disabled = !pl
  }
  const play = $<HTMLButtonElement>('devSeqPlay')
  play.textContent = pl && pl.mode !== 0 && !pl.running ? '▶ Play' : '⏸ Pause'
  play.disabled = !pl || pl.mode === 0
  play.title = pl?.mode === 0 ? 'The sequencer is off: nothing to pause' : 'Pause or carry on with the sequencer'
  for (const id of ['devSeqRestart', 'devSeqPrev', 'devSeqNext']) $<HTMLButtonElement>(id).disabled = !pl
  const prev = $<HTMLButtonElement>('devSeqPrev')
  if (pl?.mode === 1) prev.title = 'Another pattern at random (shuffling has no order to go back in)'
  else prev.title = pl?.mode === 2 ? 'The entry before in its playlist' : 'The pattern before (by name)'
  const secs = $<HTMLInputElement>('devShuffleSecs')
  if (document.activeElement !== secs) secs.value = String(Math.round(pl?.shuffleSeconds ?? 15))
  secs.disabled = !pl
  const info = $('devSeqInfo')
  if (!pl || !dev) {
    info.textContent = ''
    return
  }
  const playing = dev.activeProgramName ? `"${dev.activeProgramName}"` : 'its pattern'
  info.textContent =
    pl.mode === 0
      ? `Sequencer off: it stays on ${playing}.`
      : !pl.running
        ? `${MODES[pl.mode]}, paused on ${playing}.`
        : pl.mode === 1
          ? `Shuffling all its patterns, ${duration(pl.shuffleSeconds * 1000)} each: now ${playing}.`
          : `Playing its playlist: entry ${currentIndex(pl, dev.activeProgramId) + 1} of ${pl.items.length}, ${playing}.`
}

function render(): void {
  const dev = connection.device()
  if (!dev?.supported) return
  $('devPlName').textContent = dev.name
  const box = $('devPlaylist')
  box.textContent = ''
  renderSequencer()
  $<HTMLButtonElement>('devPlCopy').hidden = !pl?.items.length
  const clear = $<HTMLButtonElement>('devPlClear')
  clear.hidden = !pl?.items.length
  clear.textContent = confirmClear ? 'Really clear?' : 'Clear'
  if (!pl) return
  if (!pl.items.length) {
    box.append(
      el('div', {
        cls: 'empty small muted',
        textContent: 'Empty. Use “+ Playlist” on a pattern below to add it.',
      })
    )
    return
  }
  const items = pl.items
  const activeIndex = currentIndex(pl, dev.activeProgramId)
  const set = (next: { id: string; ms: number }[], done: string) => void write(next, done)
  items.forEach((item, k) => {
    const name = nameOf(item.id)
    const current = k === activeIndex
    const row = el('div', { cls: 'item' + (current ? ' active' : '') })
    const thumb = el('div', {
      cls: 'thumb' + (devicePreview(item.id) ? '' : ' pending'),
      title: 'Play this entry now',
    })
    if (devicePreview(item.id)) thumb.style.backgroundImage = `url("${devicePreview(item.id)}")`
    thumb.addEventListener('click', () => void jump(k))
    const label = el('span', {
      cls: 'pname',
      textContent: `${k + 1}. ${name ?? 'Missing pattern'}`,
      title: name ? 'Play this entry now' : 'This pattern isn’t on the Pixelblaze any more; remove it.',
    })
    label.style.cursor = 'pointer'
    label.addEventListener('click', () => void jump(k))
    if (current) label.append(el('span', { cls: 'tag', textContent: 'playing' }))
    const secs = el('input', {
      type: 'number',
      min: '1',
      max: '86400',
      step: '1',
      value: String(Math.round(item.ms / 1000)),
      title: 'Seconds it plays',
    })
    secs.addEventListener('change', () => {
      const v = Math.round(Number(secs.value))
      if (!(v >= 1 && v <= 86400)) {
        say('Use 1 to 86400 seconds (24 hours).', 'err')
        secs.value = String(Math.round(item.ms / 1000))
        return
      }
      set(
        items.map((x, j) => (j === k ? { ...x, ms: v * 1000 } : x)),
        `"${name ?? 'Entry'}" plays for ${duration(v * 1000)}.`
      )
    })
    const acts = el('span', { cls: 'acts' })
    const btn = (text: string, title: string, fn: () => void, disabled = false, cls = '') => {
      const b = el('button', { cls: 'btn xs ' + cls, type: 'button', textContent: text, title, disabled })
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
        `Removed "${name ?? 'the missing pattern'}".`
      )
    )
    row.append(thumb, label, secs, el('span', { cls: 'small muted', textContent: 's' }), acts)
    box.append(row)
  })
  const total = items.reduce((t, x) => t + x.ms, 0)
  box.append(
    el('div', {
      cls: 'empty small muted',
      textContent: `${items.length} pattern${items.length === 1 ? '' : 's'}, ${duration(total)} round.`,
    })
  )
}

export function setupDevicePlaylist(): void {
  deviceRowExtras.push((id, name, add) =>
    add('+ Playlist', () => void addToPlaylist(id, name), 'Add it to the end of the Pixelblaze’s playlist')
  )
  libraryMenuExtras.push((p) => [
    'Save there and add to its playlist',
    () =>
      void (async () => {
        const pid = await saveThere(p)
        if (pid) await addToPlaylist(pid, p.name)
      })(),
    'Save it among the Pixelblaze’s patterns, then add it to the end of its playlist',
  ])
  // A deleted pattern leaves the playlist too.
  deviceDeleteHooks.push((id) => {
    if (pl?.items.some((x) => x.id === id))
      void write(
        pl.items.filter((x) => x.id !== id),
        'Removed it from the playlist too.'
      )
  })
  // Read the playlist once the pattern list has arrived (not at the same time: a Pixelblaze copes badly with
  // several requests at once, and the playlist needs the names anyway).
  deviceListHooks.push(() => {
    const dev = connection.device()
    if (dev?.supported && dev.address !== loadedFor) void load()
    else render()
  })
  for (const b of document.querySelectorAll<HTMLButtonElement>('#devSeqMode button'))
    b.addEventListener('click', () => setMode(Number(b.dataset.mode)))
  $('devSeqPlay').addEventListener('click', () => {
    if (pl && pl.mode !== 0)
      void setSequencer(
        { runSequencer: !pl.running },
        pl.running ? 'Paused: it stays on the pattern it is playing.' : 'Carrying on.'
      )
  })
  $('devSeqNext').addEventListener('click', () => void step(1))
  $('devSeqPrev').addEventListener('click', () => void step(-1))
  $('devSeqRestart').addEventListener('click', () => {
    const dev = connection.device()
    if (dev?.activeProgramId) void playOne(dev.activeProgramId, dev.activeProgramName ?? 'its pattern')
  })
  $<HTMLInputElement>('devShuffleSecs').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const v = Math.round(Number(input.value))
    if (!(v >= 1 && v <= 86400)) {
      say('Use 1 to 86400 seconds (24 hours).', 'err')
      renderSequencer()
      return
    }
    void setSequencer({ sequenceTimer: v }, `Shuffling plays each pattern for ${duration(v * 1000)}.`)
  })
  $('devPlRefresh').addEventListener('click', () => void load())
  $('devPlClear').addEventListener('click', () => {
    if (!confirmClear) {
      confirmClear = true
      render()
      setTimeout(() => {
        confirmClear = false
        render()
      }, 4000)
      return
    }
    confirmClear = false
    void write([], 'The playlist is empty.')
  })
  connection.onChange((dev) => {
    if (!dev) {
      pl = null
      loadedFor = ''
    }
    render() // the periodic check moves the "playing" mark
  })
}
