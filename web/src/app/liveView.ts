// Desktop app: each preview pane can show the emulator or what the connected Pixelblaze's LEDs are
// showing right now. In Pixelblaze mode, Python streams the device's live preview frames (about 30
// a second, the feed its own web page uses), and the preview draws them as the device's own page
// would: on the device's map with its pixel count and Fill / Contain, or as a strip when the
// device has no map. Emulator mode keeps using this app's map.

import { api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { decodeFrame, expandLive } from './liveColors.ts'
import { el } from './dom.ts'
import { rt } from './runtime.ts'
import { parseMap } from './layouts.ts'
import { PixelblazeEmulator } from '../engine/index.ts'

/** The device's geometry, as its own page draws it. normMap is null for a strip (no map). */
export interface LiveGeometry {
  pixels: number
  normMap: Float64Array | null
  dims: number
  ratio: number
}

type Source = 'emulator' | 'pixelblaze'
const KEY = 'pbmapper:previewSource'

let source: Source = 'emulator'
let streaming = '' // address being streamed, '' when not
let frame: Uint8Array | null = null
let frameAt = 0
let problem = ''
let out = new Float32Array(0)
let geom: LiveGeometry | null = null
let geomFor = '' // "address|pixelCount" the geometry was read for
const switches: { emu: HTMLButtonElement; dev: HTMLButtonElement; note: HTMLElement }[] = []

try {
  if (localStorage.getItem(KEY) === 'pixelblaze') source = 'pixelblaze'
} catch {
  /* storage blocked */
}

/** Should the previews show the device right now? */
function wanted(): string {
  const dev = connection.device()
  if (source !== 'pixelblaze' || !dev || !connection.usable()) return ''
  return rt.currentTab === 'patterns' || rt.currentTab === 'edit' ? dev.address : ''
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

/** Read the device's map and build its geometry the same way the emulator builds the app's. */
async function loadGeometry(address: string, pixels: number): Promise<void> {
  const key = `${address}|${pixels}`
  geomFor = key
  geom = null // "reading its map…" until it arrives
  try {
    const m = await api().device_map(address)
    if (geomFor !== key) return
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
  } catch (e) {
    if (geomFor === key) {
      problem = `Couldn't read ${address}'s map: ${message(e)}`
      geom = { pixels, normMap: null, dims: 1, ratio: 1 }
    }
  }
}

/** Read the device's map again (after a map was sent to it). */
export function reloadLiveMap(): void {
  geomFor = ''
  sync()
}

function sync(): void {
  const want = wanted()
  const dev = connection.device()
  if (want && dev && geomFor !== `${want}|${dev.pixelCount}`) void loadGeometry(want, dev.pixelCount)
  if (want === streaming) return
  streaming = want
  frame = null
  problem = ''
  const call = want ? api().device_live_start(want) : api().device_live_stop()
  call.then((st) => (problem = st.error)).catch((e: unknown) => (problem = message(e)))
}

/** Which the previews show: the emulator or the connected Pixelblaze. */
export const previewSource = (): Source => source

export function setSource(next: Source): void {
  source = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* storage blocked */
  }
  refresh()
  sync()
}

function refresh(): void {
  const dev = connection.device()
  const usable = connection.usable()
  document.body.classList.toggle('live-preview', source === 'pixelblaze' && usable)
  for (const s of switches) {
    s.emu.classList.toggle('primary', source === 'emulator' || !usable)
    s.dev.classList.toggle('primary', source === 'pixelblaze' && usable)
    s.dev.disabled = !usable
    s.dev.title = usable ? `Show what ${dev!.name}'s LEDs are showing` : 'Connect a Pixelblaze (top right) first'
  }
}

/** The name line above a preview in Pixelblaze mode, or null in emulator mode. */
export function liveCaption(): string | null {
  if (!document.body.classList.contains('live-preview')) return null
  const dev = connection.device()!
  if (problem) return problem
  if (!frame || performance.now() - frameAt > 1500) return `Waiting for ${dev.name}…`
  const shape = !geom ? 'reading its map…' : geom.normMap ? `${geom.dims}D map` : 'no map: strip'
  return `On ${dev.name}: ${dev.activeProgramName ?? 'playing'} (${dev.pixelCount} pixels, ${shape})`
}

/** The note next to each switch: what the device is playing, or why it isn't shown. */
export function updateLiveNotes(): void {
  sync() // also runs on tabs without a preview, so the stream stops there
  const text = liveCaption() ?? ''
  for (const s of switches) s.note.textContent = text
}

/**
 * In Pixelblaze mode: the device's LED colours this frame (one RGB triple per device pixel) and
 * its geometry. Null in emulator mode (draw the emulator on the app's map).
 */
export function liveFrame(): { colors: Float32Array; geom: LiveGeometry } | null {
  sync()
  if (!streaming) return null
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
      problem = ''
    },
  }
  for (const host of document.querySelectorAll<HTMLElement>('[data-preview-src]')) {
    const emuBtn = el('button', { cls: 'btn xs', type: 'button', textContent: 'Emulator' })
    const devBtn = el('button', { cls: 'btn xs', type: 'button', textContent: 'Pixelblaze' })
    emuBtn.title = 'Show this app’s emulator'
    emuBtn.addEventListener('click', () => setSource('emulator'))
    devBtn.addEventListener('click', () => setSource('pixelblaze'))
    const note = el('span', { cls: 'small muted' })
    host.append(el('span', { cls: 'btn-group' }, emuBtn, devBtn), note)
    host.hidden = false
    switches.push({ emu: emuBtn, dev: devBtn, note })
  }
  connection.onChange(() => {
    refresh()
    sync()
  })
  refresh()
}
