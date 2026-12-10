// Patterns tab, desktop app: the connected Pixelblaze's own sequencer and playlist, in the same shape as the
// emulator's (Off / Shuffle All / Playlist, Restart / Previous / Pause / Next, the shuffle time). Add the device's
// patterns to the playlist, set how long each plays, reorder, remove. Every change is written to the device
// straight away.

import { type DevicePlaylist, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import { playlistRow, setPlaylistCount } from './patternsTab.ts'
import { PLAYLIST_MAX, moveItem } from './patternFilter.ts'
import { setIcon } from './patternIcons.ts'
import { onTargetChange, target } from './target.ts'
import {
  deviceDeleteHooks,
  deviceList,
  deviceListHooks,
  deviceRowExtras,
  libraryMenuExtras,
  redrawDevicePatterns,
  saveThere,
  setPlaylistAdder,
} from './devicePatterns.ts'
import { duration, sequencerLine } from './sequencerText.ts'

export { duration }

export const DEFAULT_SECONDS = 60

let pl: DevicePlaylist | null = null
let loadedFor = ''
let loading = false
let confirmClear = false
let writing: Promise<unknown> = Promise.resolve()

/** Others told of what the playlist code says (the Playlist tab shows it too), and of every redraw. */
export const devicePlaylistMessages: ((text: string, kind: '' | 'ok' | 'err') => void)[] = []
export const devicePlaylistHooks: (() => void)[] = []

function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  for (const fn of devicePlaylistMessages) fn(text, kind)
  const m = document.getElementById('devPlMsg')
  if (!m) return
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

const nameOf = (id: string): string | undefined => deviceList().find((p) => p.id === id)?.name

/** The device's playlist and sequencer as last read (null before it was read). */
export const devicePlaylistNow = (): DevicePlaylist | null => pl

/** Read the playlist from the device again (after a change made elsewhere, e.g. the AI connector). */
export const reloadDevicePlaylist = (): Promise<void> => load()

async function load(): Promise<void> {
  const dev = connection.device()
  if (!dev || !connection.usable() || loading) return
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

/** Most entries the connected Pixelblaze's playlist takes (64 on firmware 4). */
export function devicePlaylistLimit(): number {
  const fw = parseFloat(connection.device()?.firmware ?? '')
  return fw >= 4 ? 64 : 500
}

/** Write a new list to the device (one write at a time) and show what it now has. */
export const writeDevicePlaylist = (
  items: { id: string; ms: number }[],
  done: string,
  position?: number
): Promise<unknown> => write(items, done, position)

/** Play entry ``index`` of the device's playlist now. */
export const jumpDevicePlaylist = (index: number): Promise<void> => jump(index)

/** Start the device's playlist (Playlist mode, running) or pause its sequencer. */
export function runDevicePlaylist(run: boolean): Promise<void> {
  if (!pl) return Promise.resolve()
  if (!run) return setSequencer({ runSequencer: false }, 'Paused: it stays on the pattern it is playing.')
  if (pl.mode === 2 && pl.running) return Promise.resolve()
  return setSequencer({ sequencerMode: 2, runSequencer: true }, 'The Pixelblaze plays its playlist.')
}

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

/**
 * Add several device patterns at the end of the playlist in one write (Select mode's "Send and add to its
 * playlist"). Ones already in it stay where they are. Resolves to a line saying what happened.
 */
async function addManyToPlaylist(items: { id: string; name: string }[]): Promise<string> {
  if (!pl) await load()
  if (!pl) return 'Couldn’t read its playlist, so they weren’t added to it.'
  if (pl.noPlaylist) return 'Its firmware has no playlist (it shuffles all its patterns).'
  const have = new Set(pl.items.map((x) => x.id))
  const fresh = items.filter((x, k) => !have.has(x.id) && items.findIndex((y) => y.id === x.id) === k)
  const already = items.length - fresh.length
  const room = Math.max(0, PLAYLIST_MAX - pl.items.length)
  const adding = fresh.slice(0, room)
  const parts: string[] = []
  if (adding.length) {
    const ms = pl.items.at(-1)?.ms ?? DEFAULT_SECONDS * 1000 // as long as the last entry, as on firmware 4
    const n = `${adding.length} pattern${adding.length === 1 ? '' : 's'}`
    await write([...pl.items, ...adding.map((x) => ({ id: x.id, ms }))], `Added ${n} to the playlist.`)
    const now = new Set(pl?.items.map((x) => x.id) ?? [])
    if (!adding.every((x) => now.has(x.id))) return 'Couldn’t add them to its playlist; see the message there.'
    parts.push(`Added ${n} to its playlist.`)
  }
  if (already) parts.push(`${already} ${already === 1 ? 'was' : 'were'} in it already.`)
  if (fresh.length > adding.length)
    parts.push(`${fresh.length - adding.length} didn’t fit: the playlist is full (${PLAYLIST_MAX}).`)
  return parts.join(' ')
}

/** Add a device pattern at the end of the playlist. */
export function addToPlaylist(id: string, name = nameOf(id) ?? 'pattern'): Promise<unknown> {
  if (!pl) return Promise.resolve()
  if (pl.items.length >= PLAYLIST_MAX) {
    say(`The playlist is full (${PLAYLIST_MAX} patterns).`, 'err')
    return Promise.resolve()
  }
  // As long as the last entry, as on firmware 4.
  const ms = pl.items.at(-1)?.ms ?? DEFAULT_SECONDS * 1000
  return write([...pl.items, { id, ms }], `Added "${name}" to the playlist.`)
}

async function jump(index: number): Promise<void> {
  const dev = connection.device()
  if (!dev || !pl) return
  try {
    pl = await api().device_playlist_position(dev.address, index)
    say('') // the line under the buttons says what plays now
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

function setMode(mode: number): void {
  if (!pl) return
  if (pl.noPlaylist) {
    // Firmware 2.x: its sequencer only shuffles, on or off.
    void setSequencer(
      { sequencerEnable: mode === 1 },
      mode === 1 ? 'The Pixelblaze shuffles all its patterns.' : 'Sequencer off: it keeps playing the pattern it is on.'
    )
    return
  }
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
  await playOne(pats[j]!.id)
}

async function playOne(id: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    await api().device_play(dev.address, id)
    say('')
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
  if (!document.getElementById('devSeqMode')) return
  const dev = connection.device() // the heading's "on <name>" is targetLabel.ts's
  for (const b of document.querySelectorAll<HTMLButtonElement>('#devSeqMode button')) {
    const on = !!pl && Number(b.dataset.mode) === pl.mode
    b.classList.toggle('active', on)
    b.setAttribute('aria-pressed', String(on))
    b.disabled = !pl
    b.hidden = b.dataset.mode === '2' && !!pl?.noPlaylist
  }
  // As on firmware 4: no playback buttons when the sequencer is off; Restart and Previous in Playlist mode only;
  // the timer box when shuffling, the crossfade box when the firmware has one.
  const mode = pl?.mode ?? 0
  ;($('devSeqPlay').parentElement as HTMLElement).hidden = !pl || mode === 0
  $('devSeqRestart').hidden = mode !== 2
  $('devSeqPrev').hidden = mode !== 2
  const play = $<HTMLButtonElement>('devSeqPlay')
  const paused = !!pl && !pl.running
  setIcon(play, paused ? 'play' : 'pause')
  play.title = paused ? 'Play: carry on with the sequencer' : 'Pause: stay on this pattern'
  play.setAttribute('aria-label', paused ? 'Play' : 'Pause')
  $('devSeqRestart').title = 'Restart the playlist from its first entry'
  $('devSeqPrev').title = 'Previous entry'
  $('devSeqNext').title = mode === 2 ? 'Next entry' : 'Next pattern (a random one when shuffling)'
  const secs = $<HTMLInputElement>('devShuffleSecs')
  $('devShuffleBox').hidden = mode !== 1
  if (document.activeElement !== secs) secs.value = String(Math.round(pl?.shuffleSeconds ?? 15))
  secs.disabled = !pl
  const fade = $<HTMLInputElement>('devFadeSecs')
  $('devFadeBox').hidden = typeof pl?.fadeSeconds !== 'number' || mode === 0
  if (document.activeElement !== fade) fade.value = String(pl?.fadeSeconds ?? 0)
  const info = $('devSeqInfo')
  if (!pl || !dev) {
    info.textContent = ''
    return
  }
  info.textContent = sequencerLine({
    mode: pl.mode as 0 | 1 | 2,
    running: pl.running,
    playing: dev.activeProgramName ?? '',
    entry: currentIndex(pl, dev.activeProgramId),
    entries: pl.items.length,
    shuffleSeconds: pl.shuffleSeconds,
  })
}

/** The Pixelblaze editor's Edit for a pattern (pbEditor.ts adds it to the pattern rows), if there is one. */
function editFor(id: string, name: string): (() => void) | null {
  let found: (() => void) | null = null
  for (const extra of deviceRowExtras)
    extra(id, name, (label, fn) => {
      if (label === 'Edit') found = fn
    })
  return found
}

let rowsMode = -1 // the sequencer mode the pattern rows were drawn for

function render(): void {
  for (const fn of devicePlaylistHooks) fn()
  const dev = connection.device()
  if (!dev || !connection.usable() || !document.getElementById('devPlName')) return
  if (pl && pl.mode !== rowsMode) {
    rowsMode = pl.mode
    redrawDevicePatterns()
  }
  $('devPlName').textContent = dev.name
  const box = $('devPlaylist')
  box.textContent = ''
  renderSequencer()
  if (target() === 'pixelblaze') setPlaylistCount(pl?.items.length ?? 0)
  if (pl?.noPlaylist) {
    $<HTMLButtonElement>('devPlCopy').hidden = true
    $<HTMLButtonElement>('devPlClear').hidden = true
    box.append(
      el('p', {
        cls: 'empty',
        textContent: `Firmware ${dev.firmware} has no playlist: its sequencer shuffles all its patterns (Shuffle All).`,
      })
    )
    return
  }
  $<HTMLButtonElement>('devPlCopy').hidden = !pl?.items.length
  const clear = $<HTMLButtonElement>('devPlClear')
  clear.hidden = !pl?.items.length
  clear.textContent = confirmClear ? 'Really clear?' : 'Clear'
  if (!pl) return
  if (!pl.items.length) {
    box.append(
      el('p', {
        cls: 'empty',
        textContent:
          pl.mode === 2
            ? 'Empty. Add patterns to it from Saved Patterns (+), and drag to reorder them.'
            : 'Empty. Set the sequencer to Playlist, then add patterns to it from Saved Patterns (+).',
      })
    )
    return
  }
  const items = pl.items
  const activeIndex = currentIndex(pl, dev.activeProgramId)
  const set = (next: { id: string; ms: number }[], done: string) => void write(next, done)
  items.forEach((item, k) => {
    const name = nameOf(item.id)
    const shown = name ?? (deviceList().length ? 'Unknown' : 'Loading…')
    box.append(
      playlistRow({
        index: k,
        count: items.length,
        name: shown,
        missing: !name,
        seconds: item.ms / 1000,
        active: k === activeIndex,
        list: box,
        onPlay: () => void jump(k),
        onSeconds: (v) =>
          set(
            items.map((x, j) => (j === k ? { ...x, ms: Math.round(v * 1000) } : x)),
            `"${name ?? 'Entry'}" plays for ${duration(v * 1000)}.`
          ),
        badSeconds: () => say('Use 1 to 86400 seconds (24 hours).', 'err'),
        onEdit: name ? editFor(item.id, name) : null,
        onMove: (from, to) => set(moveItem(items, from, to), 'Moved.'),
        onRemove: () =>
          set(
            items.filter((_, j) => j !== k),
            `Removed "${name ?? 'the missing pattern'}".`
          ),
      })
    )
  })
  const total = items.reduce((t, x) => t + x.ms, 0)
  box.append(
    el('p', {
      cls: 'empty',
      textContent: `${items.length} pattern${items.length === 1 ? '' : 's'}, ${duration(total)} round.`,
    })
  )
}

export function setupDevicePlaylist(): void {
  // As on firmware 4, + shows while the sequencer plays the playlist.
  deviceRowExtras.push((id, name, add) =>
    !pl || pl.noPlaylist || pl.mode !== 2
      ? undefined
      : add(
          '+ Playlist',
          () => void addToPlaylist(id, name),
          pl.items.length >= PLAYLIST_MAX ? 'The playlist is full' : `Add ${name} to the playlist`
        )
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
  setPlaylistAdder({ can: () => !!pl && !pl.noPlaylist, add: addManyToPlaylist })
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
    if (dev && connection.usable() && dev.address !== loadedFor) void load()
    else render()
  })
  for (const b of document.querySelectorAll<HTMLButtonElement>('#devSeqMode button'))
    b.addEventListener('click', () => setMode(Number(b.dataset.mode)))
  $('devSeqPlay').addEventListener('click', () => {
    if (pl && pl.mode !== 0)
      void setSequencer(
        pl.noPlaylist ? { sequencerEnable: !pl.running } : { runSequencer: !pl.running },
        pl.running ? 'Paused: it stays on the pattern it is playing.' : 'Carrying on.'
      )
  })
  $('devSeqNext').addEventListener('click', () => void step(1))
  $('devSeqPrev').addEventListener('click', () => void step(-1))
  $('devSeqRestart').addEventListener('click', () => {
    // Firmware 4's Restart (Playlist mode): the playlist from its first entry.
    if (pl?.mode === 2 && pl.items.length) void jump(0)
    else {
      const dev = connection.device()
      if (dev?.activeProgramId) void playOne(dev.activeProgramId)
    }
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
  $<HTMLInputElement>('devFadeSecs').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value)
    if (!(v >= 0 && v <= 3600)) {
      say('Use 0 to 3600 seconds.', 'err')
      renderSequencer()
      return
    }
    void setSequencer(
      { transitionDuration: v },
      v ? `Patterns crossfade over ${v} s.` : 'Patterns switch straight away (no crossfade).'
    )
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
  onTargetChange(() => render())
}
