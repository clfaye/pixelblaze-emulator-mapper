// Desktop app: what the connected Pixelblaze's LEDs are showing right now, for the "Pixelblaze preview" on the
// Patterns, Edit and Mapper tabs (devicePreviews.ts). The same connection carries what the Pixelblaze announces
// when its pattern, sequencer or playlist place changes (programListeners), so the page follows it at once. Python
// streams the device's live preview frames, starting slowly and stepping down when the WiFi link can't carry them
// (the line above the preview then turns yellow and says how many frames a second get through; if even one a second
// is too much it pauses, tries again every few minutes, and Resume tries at once). The preview draws them as the
// device's own page would: on the device's map with its pixel count and Fill / Contain, or as a strip when the
// device has no map.
//
// The stream runs only while the Pixelblaze is picked in the header menu (target.ts): with the emulator picked it
// stops, leaving the unit and the WiFi alone (the 15-second check in connection.ts still says what it plays), and its
// WiFi warnings don't show. Its map is kept meanwhile, so switching back shows it on its map again at once.

import { api, message, type DeviceStats, type LiveStatus, type ProgramNews } from './bridge.ts'
import { connection } from './connection.ts'
import { decodeFrame, expandLive } from './liveColors.ts'
import { el } from './dom.ts'
import { parseMap } from './layouts.ts'
import { PixelblazeEmulator } from '../engine/index.ts'
import { startupNote, startupPhase, startupReached, startupUntil } from './deviceStartup.ts'
import { onDevice, onTargetChange } from './target.ts'

/** The device's geometry, as its own page draws it. normMap is null for a strip (no map). */
export interface LiveGeometry {
  pixels: number
  normMap: Float64Array | null
  dims: number
  ratio: number
  /** A map longer than the strip: every point (normalized over the whole map), for the map preview, which draws
   * the points past the strip's end at the Unlit level (Preview settings). */
  whole?: { world: Float64Array; count: number }
}

type Source = 'emulator' | 'pixelblaze'
const KEY = 'pbmapper:previewSource'

let source: Source = 'emulator'
let streaming = '' // address being streamed, '' when not
let frame: Uint8Array | null = null
let frameAt = 0
let problem = ''
let paused = false
let retryAt: number | null = null // paused: when it tries again on its own (ms since 1970)
let retryEvery = 0 // paused: seconds between its own tries
let slow = false
let shownFps: number | null = null // frames arriving each second
let deviceFps: number | null = null // frames the Pixelblaze draws each second
let liveMode: LiveStatus['mode'] = 'poll' // how frames are asked for
let out = new Float32Array(0)
let geom: LiveGeometry | null = null
let geomFor = '' // "address|pixelCount" the geometry was read for
const switches: { resume: HTMLButtonElement; note: HTMLElement }[] = []

try {
  if (localStorage.getItem(KEY) === 'pixelblaze') source = 'pixelblaze'
} catch {
  /* storage blocked */
}

/** The connected Pixelblaze the app can work with ('' for none): its map is read and kept while connected. */
function connectedAddress(): string {
  const dev = connection.device()
  return dev && connection.usable() ? dev.address : ''
}

/** Should the live view run right now? While a Pixelblaze is connected and picked (the header's strip shows it on
 * every tab then); not while the emulator is picked. */
function wanted(): string {
  return onDevice() ? connectedAddress() : ''
}

/** Smallest over largest span of the map's axes (how the preview box is shaped). */
function spanRatio(points: number[][], dims: number): number {
  const spans = [0, 1, 2].slice(0, dims).map((d) => {
    const v = points.map((p) => p[d] ?? 0)
    return Math.max(...v) - Math.min(...v)
  })
  const big = Math.max(...spans)
  return big > 0 ? Math.min(...spans) / big : 1
}

const MAP_RETRY_MS = [10000, 30000, 60000] // then every minute

/**
 * Read the device's map and build its geometry the same way the emulator builds the app's. The second
 * step after connecting (after the pattern previews, see deviceStartup.ts); tried again until it works.
 */
async function loadGeometry(address: string, pixels: number, attempt = 0): Promise<void> {
  const key = `${address}|${pixels}`
  geomFor = key
  if (!attempt) geom = null // "reading its map…" until it arrives
  await startupUntil('map', address)
  if (geomFor !== key) return
  const name = connection.device()?.name ?? address
  startupNote('map', `Reading ${name}'s map…`)
  try {
    const m = await api().device_map(address)
    if (geomFor !== key) return
    startupNote('map', '')
    startupReached('map', address)
    let raw: number[][] | null = null
    if (m.text.trim()) {
      try {
        raw = parseMap(m.text, pixels) // the source its Mapper tab shows
      } catch {
        raw = null
      }
    }
    if (!raw && m.points.length) raw = m.points // only the stored, already-normalized map
    if (!raw) {
      geom = { pixels, normMap: null, dims: 1, ratio: 1 }
      return
    }
    const dims = raw.some((p) => p.length >= 3) ? 3 : 2
    const scratch = new PixelblazeEmulator() // normalizes exactly as for the app's map
    scratch.setPixelCount(pixels)
    scratch.setMapMode(m.fit)
    scratch.setMap(raw)
    geom = { pixels, normMap: scratch.normMap, dims, ratio: spanRatio(raw.slice(0, pixels), dims) }
    if (raw.length > pixels) {
      const all = new PixelblazeEmulator()
      all.setPixelCount(raw.length)
      all.setMapMode(m.fit)
      all.setMap(raw)
      geom.whole = { world: all.normMap, count: raw.length }
    }
  } catch (e) {
    if (geomFor !== key) return
    geom = { pixels, normMap: null, dims: 1, ratio: 1 } // a strip until the map arrives
    const wait = MAP_RETRY_MS[Math.min(attempt, MAP_RETRY_MS.length - 1)]
    startupNote('map', `Couldn't read ${name}'s map yet (${message(e)}); trying again in ${wait / 1000} s.`, true)
    startupReached('map', address) // the live view goes ahead meanwhile, as a strip
    setTimeout(() => {
      if (geomFor === key) void loadGeometry(address, pixels, attempt + 1)
    }, wait)
  }
}

/** Read the device's map again (after a map was sent to it). */
export function reloadLiveMap(): void {
  geomFor = ''
  sync()
}

function sync(): void {
  const have = connectedAddress()
  const dev = connection.device()
  if (have && dev && geomFor !== `${have}|${dev.pixelCount}`) void loadGeometry(have, dev.pixelCount)
  if (!have) geomFor = '' // read again when one connects
  const want = wanted()
  // The live view is the last step after connecting: it starts once the previews and the map are in.
  const ready = want && startupPhase(want) === 'live' ? want : ''
  if (ready === streaming) return
  streaming = ready
  if (!ready) startupNote('live', '')
  frame = null
  problem = ''
  paused = false
  slow = false
  shownFps = deviceFps = null
  const call = ready ? api().device_live_start(ready) : api().device_live_stop()
  call.then(showStatus).catch((e: unknown) => (problem = message(e)))
}

function showStatus(st: LiveStatus): void {
  problem = st.error
  paused = st.paused
  retryAt = st.retryAt
  retryEvery = st.retryEvery
  slow = st.slow
  shownFps = st.shownFps
  deviceFps = st.deviceFps
  liveMode = st.mode
  for (const s of switches) s.resume.hidden = !paused
  // Every tab's status line: a slow link, said once in plain words.
  if (!streaming) startupNote('live', '')
  else if (paused) startupNote('live', pausedText(), true)
  else if (slow) startupNote('live', `Your WiFi connection is slow: ${frameRates()}.`, true)
  else startupNote('live', '')
}

/** Why the live view paused, when it tries again on its own, and that Resume tries now. */
function pausedText(): string {
  const why = problem || 'Live view paused.'
  if (retryAt === null) return `${why} Click Resume to try again.`
  const at = new Date(retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const every = Math.round(retryEvery / 60)
  return `${why} It will try again at ${at} (every ${every} minute${every === 1 ? '' : 's'}), or click Resume to try now.`
}

/** Start the live view again after it paused itself. */
export function resumeLive(): void {
  paused = false
  problem = ''
  retryAt = null
  for (const s of switches) s.resume.hidden = true
  api()
    .device_live_resume()
    .then(showStatus)
    .catch((e: unknown) => (problem = message(e)))
}

/** Who wants the playing pattern's variables when the Pixelblaze reports them (pbControls.ts). */
export const varsListeners: ((values: Record<string, unknown>) => void)[] = []
/** Who follows the Pixelblaze's pattern and sequencer changes as it announces them (devicePlaylist.ts). */
export const programListeners: ((news: ProgramNews) => void)[] = []
/** Who wants the Controls tab's live readings (inputStatus, remoteStatus, dmxStatus; deviceControlsEdit.ts). */
export const controlsListeners: ((status: Record<string, unknown> & { address: string }) => void)[] = []
/** The playing pattern's readouts (showNumber / gauge values), from {getControls: "*"} on the live connection. */
export const readoutListeners: ((values: Record<string, number>) => void)[] = []
let deviceStats: DeviceStats = {}
/** What the Pixelblaze last said about itself (fps, pattern memory, expansion boards, storage); {} when unknown. */
export const liveDeviceStats = (): DeviceStats => (streaming ? deviceStats : {})

/** Which preview the AI connector looks at (capture_preview, get_pixel_colors): both always show. */
export const previewSource = (): Source => source

export function setSource(next: Source): void {
  source = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* storage blocked */
  }
}

/** The line above the Pixelblaze preview: what it plays, or why it isn't shown; null without a Pixelblaze. */
export function liveCaption(): string | null {
  if (!wanted()) return null
  const dev = connection.device()!
  if (paused) return pausedText()
  if (problem) return problem
  const step = startupPhase(dev.address)
  if (step === 'previews') return `The live view starts after ${dev.name}'s pattern previews have loaded…`
  if (step === 'map') return `The live view starts after ${dev.name}'s map has loaded…`
  if (!frame || performance.now() - frameAt > 1500) return `Waiting for ${dev.name}…`
  const shape = !geom ? 'reading its map…' : geom.normMap ? `${geom.dims}D map` : 'no map: strip'
  const rates = frameRates()
  if (slowLink()) return `Your WiFi connection is slow: ${rates || 'the live view is slowed down to spare it'}.`
  return `On ${dev.name}: ${dev.activeProgramName ?? 'playing'} (${dev.pixelCount} pixels, ${shape})${rates ? `. ${capital(rates)}.` : ''}`
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** "showing 7.7 fps here, the Pixelblaze is playing at 47 fps", as far as known yet. */
function frameRates(): string {
  const fps = (n: number) => `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} fps`
  const there = deviceFps !== null ? `the Pixelblaze is playing at ${fps(deviceFps)}` : ''
  if (shownFps === null) return there
  // Streaming, the Pixelblaze sends a frame for every other one it draws: that's all there is to show, so
  // it's the full-speed preview (and the WiFi keeps up with it).
  if (liveMode === 'stream' && !slowLink())
    return `Healthy WiFi: showing ${fps(shownFps)} here (full-speed preview)${there ? `, ${there}` : ''}`
  return [`showing ${fps(shownFps)} here`, there].filter(Boolean).join(', ')
}

/** Is the WiFi link known to be slow: the live view had to slow down and isn't back to every frame, or paused? */
function slowLink(): boolean {
  return !!streaming && (slow || paused)
}

/** Is the live view slowed down (or paused) because the connection struggles? */
export const liveThrottled = (): boolean => slowLink() // known slow, not merely still climbing

/** Is the live view streaming from the Pixelblaze right now? */
export const liveStreaming = (): boolean => !!streaming && !paused

/** The note next to each switch: what the device is playing, or why it isn't shown. */
export function updateLiveNotes(): void {
  sync() // also runs on tabs without a preview, so the stream stops there
  const text = liveCaption() ?? ''
  const cls = 'small ' + (slowLink() ? 'warn' : 'muted')
  for (const s of switches) {
    s.note.textContent = text
    s.note.className = cls
  }
}

/** The Pixelblaze's LED colours this frame (one RGB triple per device pixel) and its geometry; null when no
 * Pixelblaze is connected or the emulator is picked (no live view then). */
export function liveFrame(): { colors: Float32Array; geom: LiveGeometry } | null {
  sync()
  if (!wanted()) return null
  const pixels = connection.device()?.pixelCount ?? (frame ? frame.length / 3 : 0)
  const g = geom && geom.pixels === pixels ? geom : { pixels, normMap: null, dims: 1, ratio: 1 }
  if (out.length !== pixels * 3) out = new Float32Array(pixels * 3)
  if (!frame) return { colors: out.fill(0), geom: g } // dark until the first frame arrives
  return { colors: expandLive(frame, pixels, out), geom: g }
}

export function setupLiveView(): void {
  window.pbLive = {
    feed(b64: string) {
      frame = decodeFrame(b64)
      frameAt = performance.now()
      if (!paused) problem = ''
    },
    status(st: LiveStatus) {
      if (st.address !== streaming) return
      deviceStats = st.device ?? {}
      showStatus(st)
    },
    vars(values: Record<string, unknown>) {
      for (const fn of varsListeners) fn(values)
    },
    readouts(values: Record<string, number>) {
      for (const fn of readoutListeners) fn(values)
    },
    controls(status: Record<string, unknown> & { address: string }) {
      if (status.address !== streaming) return
      for (const fn of controlsListeners) fn(status)
    },
    program(news: ProgramNews) {
      if (news.address !== streaming) return
      connection.noteProgram(news)
      for (const fn of programListeners) fn(news)
    },
  }
  for (const host of document.querySelectorAll<HTMLElement>('[data-preview-src]')) {
    const resume = el('button', { cls: 'btn xs', type: 'button', textContent: 'Resume' })
    resume.title = 'Try the live view again now (it starts slow and speeds up if the connection keeps up)'
    resume.hidden = true
    resume.addEventListener('click', resumeLive)
    const note = el('span', { cls: 'small muted' })
    host.append(resume, note)
    switches.push({ resume, note })
  }
  connection.onChange(() => sync())
  onTargetChange(() => sync())
}
