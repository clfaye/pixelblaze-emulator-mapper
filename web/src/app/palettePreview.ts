// The Palettes tab's preview (our addition; firmware 4's page has none): the playing pattern on the map, recoloured
// with a palette. Hover over a palette to see it, click a built-in one to keep it shown, and while a palette is being
// edited the preview follows its stops. Nothing changes until "Use it", which sets the palette override of the
// playing pattern on the picked target (the emulator, or the Pixelblaze: the only part that sends anything). It runs
// a copy of the playing pattern's code in an emulator of its own, in firmware 4 mode, so the real one is untouched.

import { api } from './bridge.ts'
import { CanvasView } from './canvasView.ts'
import { connection } from './connection.ts'
import { controlKey } from './controls.ts'
import { el } from './dom.ts'
import { emuMode, setEmuFw4 } from './emuFirmware.ts'
import { fw4Extras } from './fw4Controls.ts'
import { MapPreview } from './mapPreview.ts'
import { usesPalette } from './paletteList.ts'
import { deviceFw4, setDeviceFw4 } from './pbControls.ts'
import { emu, previewMap, rt } from './runtime.ts'
import { patternById, state } from './state.ts'
import { target } from './target.ts'
import { PixelblazeEmulator, type PixelMap } from '../engine/emulator.ts'

export interface PreviewPalette {
  /** The id the palette override uses (null: a palette being edited, not saved yet). */
  id: number | null
  name: string
  stops: number[]
}

const scratch = new PixelblazeEmulator({ numberMode: 'fw4' })
let loadedKey = ''
let problem = ''
let source = ''
let patternName = ''
let deviceMap: { address: string; points: PixelMap; dims: number } | null = null
let deviceMapLoading = ''

let hovered: PreviewPalette | null = null
let pinned: PreviewPalette | null = null
let draft: PreviewPalette | null = null
/** The palettes the tab lists now, to name the playing pattern's current override. */
let listed: PreviewPalette[] = []

let box: HTMLElement
let caption: HTMLElement
let note: HTMLElement
let useBtn: HTMLButtonElement
let ownBtn: HTMLButtonElement
let mapCanvas: HTMLCanvasElement
let stripCanvas: HTMLCanvasElement
let map: MapPreview
let strip: CanvasView
let last = 0
let running = false

const onPb = () => target() === 'pixelblaze' && connection.usable()

/** The palette the preview shows now: the one being edited, hovered, clicked, else none (the pattern's own). */
function showing(): PreviewPalette | null {
  return draft ?? hovered ?? pinned
}

/** The playing pattern's palette override on the picked target now (null: its own colours, undefined: unknown). */
function currentOverride(): number | null | undefined {
  if (onPb()) return deviceFw4()?.palette
  if (emuMode() !== 'fw4') return undefined
  return fw4Extras(state.controls[controlKey()]).palette
}

/** Load the playing pattern into the preview's emulator when it changed. */
async function follow(): Promise<void> {
  if (onPb()) {
    const dev = connection.device()!
    const id = dev.activeProgramId
    if (!id) return setProblem('Nothing is playing on the Pixelblaze.')
    if (deviceMap?.address !== dev.address && deviceMapLoading !== dev.address) {
      deviceMapLoading = dev.address
      void api()
        .device_map(dev.address)
        .then((m) => (deviceMap = { address: dev.address, points: m.points, dims: m.dims }))
        .catch(() => (deviceMap = { address: dev.address, points: [], dims: 1 }))
        .finally(() => (deviceMapLoading = ''))
    }
    const key = `pb|${dev.address}|${id}|${dev.pixelCount}|${deviceMap?.address === dev.address ? deviceMap.points.length : -1}`
    if (key === loadedKey) return
    loadedKey = key
    try {
      const p = await api().device_pattern(dev.address, id)
      load(p.name, p.source, dev.pixelCount, deviceMap?.address === dev.address ? deviceMap.points : null)
    } catch {
      setProblem('Couldn’t read the playing pattern’s code from the Pixelblaze.')
    }
    return
  }
  const src = rt.editorLive ? emu.sourceCode : (patternById(state.activeId)?.source ?? '')
  const name = rt.editorLive ? rt.liveName.replace(/^Editor: /, '') : (patternById(state.activeId)?.name ?? '')
  const key = `emu|${name}|${src.length}|${src.slice(0, 64)}|${state.settings.pixelCount}|${rt.map?.length ?? 0}`
  if (key === loadedKey) return
  loadedKey = key
  load(name, src, state.settings.pixelCount, rt.map)
}

function setProblem(text: string): void {
  problem = text
  source = ''
  loadedKey = ''
}

function load(name: string, src: string, pixels: number, points: PixelMap | null): void {
  patternName = name
  source = src
  problem = ''
  try {
    scratch.setPixelCount(Math.max(1, pixels))
    scratch.setMap(points && points.length ? points : null)
    scratch.load(src)
  } catch (e) {
    problem = `This pattern doesn’t run in the preview: ${(e as Error).message}`
  }
}

function describe(): void {
  const p = showing()
  const fw4 = onPb() ? connection.device()?.level === 'v4' : emuMode() === 'fw4'
  const now = currentOverride()
  const nowName =
    now === null
      ? 'its own colours'
      : now === -1
        ? 'cycling all palettes'
        : (listed.find((x) => x.id === now)?.name ?? `palette ${now}`)
  caption.textContent = problem
    ? problem
    : `"${patternName || 'The playing pattern'}" ${p ? `with ${p.name}` : 'with its own colours'}`
  const notes: string[] = []
  if (!fw4)
    notes.push(
      onPb()
        ? 'Palette overrides need firmware 4 on the Pixelblaze.'
        : 'Palette overrides are a firmware 4 feature: switch the emulator to Firmware 4 (top left) to use one.'
    )
  if (!problem && source && !usesPalette(source))
    notes.push('This pattern doesn’t use paint() or hsv(), so a palette doesn’t change its colours.')
  if (now !== undefined) notes.push(`Playing now with ${nowName}.`)
  note.textContent = notes.join(' ')
  useBtn.disabled = !fw4 || !p || p.id === null || p.id === now
  useBtn.textContent = p && p.id === null ? 'Use it (save it first)' : 'Use it'
  ownBtn.disabled = !fw4 || now === null || now === undefined
}

function tick(t: number): void {
  if (!running) return
  requestAnimationFrame(tick)
  if (!box.offsetParent) return
  const dt = last ? Math.min(100, t - last) : 16
  last = t
  void follow()
  const p = showing()
  scratch.paletteStops = p ? p.stops : null
  if (!problem && source) {
    try {
      scratch.renderFrame(dt)
    } catch (e) {
      problem = `This pattern stopped in the preview: ${(e as Error).message}`
    }
  }
  const colors = scratch.colors
  const dims = scratch.mapDims
  const onMap = dims >= 2 && (onPb() ? !!deviceMap?.points.length : !!rt.map?.length)
  mapCanvas.hidden = !onMap
  stripCanvas.hidden = onMap
  if (onMap) {
    if (onPb()) map.draw(scratch.normMap, scratch.pixelCount, dims, 1, Date.now(), colors)
    else {
      const { world, count } = previewMap()
      map.draw(world, Math.max(count, scratch.pixelCount), dims, rt.mapRatio, Date.now(), colors)
    }
  } else {
    strip.setPoints(null, scratch.pixelCount)
    strip.draw(colors, { view: '1d', dotScale: 1, gamma: true, showOff: false })
  }
  if (Math.round(t / 250) !== Math.round((t - dt) / 250)) describe()
}

/** The palette under the mouse (null: none). */
export function previewHover(p: PreviewPalette | null): void {
  hovered = p
  describe()
}

/** A palette clicked: keep showing it. */
export function previewPin(p: PreviewPalette | null): void {
  pinned = p
  describe()
}

/** The palette being edited (its stops as they change), or null when the editor closes. */
export function previewDraft(p: PreviewPalette | null): void {
  draft = p
  describe()
}

/** The palettes the tab lists now (to name the playing pattern's current palette). */
export function previewListed(list: PreviewPalette[]): void {
  listed = list
}

/** The preview box: kept in the tab's right column, moved into the editor dialog while a palette is edited. */
export function previewBox(): HTMLElement {
  return box
}

export function setupPalettePreview(host: HTMLElement): void {
  mapCanvas = el('canvas', { cls: 'pal-pv-canvas' })
  stripCanvas = el('canvas', { cls: 'pal-pv-strip' })
  map = new MapPreview(mapCanvas)
  strip = new CanvasView(stripCanvas)
  caption = el('div', { cls: 'pal-pv-caption' })
  note = el('div', { cls: 'small muted pal-pv-note' })
  useBtn = el('button', { cls: 'btn primary', type: 'button', textContent: 'Use it' })
  useBtn.title = 'Play the pattern with this palette (its palette override, as the Palette menu at the top sets it)'
  ownBtn = el('button', { cls: 'btn ghost', type: 'button', textContent: 'Its own colours' })
  ownBtn.title = 'Turn the palette override off for the playing pattern'
  const set = (value: number | null) => {
    if (onPb()) setDeviceFw4('palette', value)
    else setEmuFw4('palette', value)
    window.setTimeout(describe, 300)
  }
  useBtn.addEventListener('click', () => {
    const p = showing()
    if (p && p.id !== null) set(p.id)
  })
  ownBtn.addEventListener('click', () => set(null))
  box = el(
    'div',
    { cls: 'pal-pv' },
    el('h3', { cls: 'pal-pv-title', textContent: 'Preview' }),
    mapCanvas,
    stripCanvas,
    caption,
    el('div', { cls: 'pal-pv-btns' }, useBtn, ownBtn),
    note
  )
  host.append(box)
  running = true
  requestAnimationFrame(tick)
  describe()
}
