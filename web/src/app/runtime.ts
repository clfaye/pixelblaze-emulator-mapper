// The emulator, the live map, and session state shared by the tabs.

import { $ } from './dom.ts'
import { PixelblazeEmulator } from '../engine/index.ts'
import { CanvasView } from './canvasView.ts'
import { applyFw4Extras } from './fw4Controls.ts'
import { loadIntoEditor } from './editTab.ts'
import { parseMap } from './layouts.ts'
import { MapPreview } from './mapPreview.ts'
import { renderAll } from './render.ts'
import { patternById, save, state } from './state.ts'
import type { Tab } from './tabs.ts'

export const emu = new PixelblazeEmulator()

/** Session state shared by the tabs (not saved; see state.ts for what is). */
export const rt = {
  /** The emulator's power (firmware 4's power on/off): off shows no light, the brightness stays. */
  power: true,
  /** The parsed live map (null for a plain strip), and how it should be shown. */
  map: null as number[][] | null,
  mapView: '1d' as '1d' | '2d' | '3d',
  /** Smallest / largest raw extent of the map's axes, used for dot size like the device. */
  mapRatio: 1,
  /** Mapper preview: the device-style test rainbow, or the pattern that's playing. */
  mapShow: 'rainbow' as 'rainbow' | 'pattern',
  running: true,
  runtimeError: null as string | null,
  /** Name shown in the now-playing bar. */
  liveName: '',
  /** True when the editor buffer (not a saved pattern) is what's running. */
  editorLive: false,
  currentTab: 'patterns' as Tab,
  /** Sequencer: when the current pattern started, and the position in the playlist. */
  seqStartedAt: performance.now(),
  playlistPos: 0,
  /** Crossfade: the outgoing pattern's last frame and when the fade began (null: no fade running). */
  fadeFrom: null as Float32Array | null,
  fadeStart: 0,
  /** Edit tab: which saved pattern is in the editor, and whether it has unsaved changes. */
  editingId: null as string | null,
  editDirty: false,
  /** Mapper tab: the map editor has changes that aren't saved. */
  mapDirty: false,
  varsEnabled: true,
}

export const views = {
  edit: new CanvasView($<HTMLCanvasElement>('editView')),
  patterns: new CanvasView($<HTMLCanvasElement>('patView')),
  inputs: new CanvasView($<HTMLCanvasElement>('inpView')),
}
// The Mapper preview is drawn the way the device draws its own (see mapPreview.ts).
export const mapPreview = new MapPreview($<HTMLCanvasElement>('mapView'))
;(window as unknown as { pbemuMapPreview: MapPreview }).pbemuMapPreview = mapPreview // for side-by-side checks
// The Edit tab's preview uses the same renderer and camera when a 2D or 3D map is loaded.
export const editMapPreview = new MapPreview($<HTMLCanvasElement>('editMapView'))
// And the Patterns tab's preview, for trying patterns quickly.
export const patMapPreview = new MapPreview($<HTMLCanvasElement>('patMapView'))
// And the Input emulator tab's, to see what the inputs do to the running pattern.
export const inpMapPreview = new MapPreview($<HTMLCanvasElement>('inpMapView'))
/** Each map preview with its view buttons' box and the dimensions of the map it shows. */
export const previews: [string, MapPreview, () => number][] = []
/** Register a map preview: wire its Front / Back / Top / Bottom / Left / Right / Spin buttons (down the right side). */
export function addPreview(box: string, preview: MapPreview, dims: () => number): void {
  previews.push([box, preview, dims])
  for (const b of document.querySelectorAll<HTMLButtonElement>(`#${box} button`)) {
    b.addEventListener('click', () => {
      if (b.dataset.view === 'spin') preview.spin()
      else preview.setView(b.dataset.view ?? 'front')
      updateViewButtons()
    })
  }
}
// The emulator's previews show the app's map.
for (const [box, preview] of [
  ['viewBtns', mapPreview],
  ['editViewBtns', editMapPreview],
  ['patViewBtns', patMapPreview],
  ['inpViewBtns', inpMapPreview],
] as [string, MapPreview][])
  addPreview(box, preview, () => emu.mapDims)

export function updateViewButtons(): void {
  for (const [box, preview, dims] of previews) {
    $(box).hidden = dims() !== 3
    for (const b of document.querySelectorAll<HTMLButtonElement>(`#${box} button`)) {
      const on = b.dataset.view === 'spin' ? preview.autoSpin : preview.view === b.dataset.view
      b.classList.toggle('active', on)
      b.setAttribute('aria-pressed', String(on))
    }
  }
}

export function applyMapFromState(): string | null {
  return applyMapText(state.mapText)
}

let wholeMap: { map: number[][]; mode: string; world: Float64Array } | null = null
/**
 * The emulator's map for a map preview: its first ``pixelCount`` points as the emulator renders them, or, for a map
 * longer than the strip, every point (normalized over the whole map, as the device's preview draws its stored map),
 * so the points the colour frame doesn't reach show at the Unlit level (Preview settings). ``count`` 0: no map.
 */
export function previewMap(): { world: Float64Array; count: number } {
  const map = rt.map
  const pixels = state.settings.pixelCount
  if (!map) return { world: emu.normMap, count: 0 }
  if (map.length <= pixels) return { world: emu.normMap, count: map.length }
  if (!wholeMap || wholeMap.map !== map || wholeMap.mode !== state.mapMode) {
    const scratch = new PixelblazeEmulator() // normalizes exactly as the emulator does
    scratch.setPixelCount(map.length)
    scratch.setMapMode(state.mapMode)
    scratch.setMap(map)
    wholeMap = { map, mode: state.mapMode, world: scratch.normMap }
  }
  return { world: wholeMap.world, count: map.length }
}

/** Install a map (JSON or mapper function) for playback without saving it. Returns an error or null. */
export function applyMapText(source: string): string | null {
  const text = source.trim()
  if (!text) {
    rt.map = null
    rt.mapView = '1d'
  } else {
    try {
      rt.map = parseMap(text, state.settings.pixelCount)
    } catch (e) {
      return (e as Error).message
    }
    const is3d = rt.map.some((p) => p.length >= 3)
    rt.mapView = is3d ? '3d' : '2d'
  }
  emu.setPixelCount(state.settings.pixelCount)
  emu.setMapMode(state.mapMode)
  emu.setMap(rt.map)
  for (const v of Object.values(views)) v.setPoints(rt.map, state.settings.pixelCount)
  rt.mapRatio = 1
  if (rt.map) {
    const dims = rt.map.some((p) => p.length >= 3) ? 3 : 2
    const spans = [0, 1, 2].slice(0, dims).map((d) => {
      const v = rt.map!.map((p) => p[d] ?? 0)
      return Math.max(...v) - Math.min(...v)
    })
    const big = Math.max(...spans)
    rt.mapRatio = big > 0 ? Math.min(...spans) / big : 1
  }
  return null
}

/** Compile and run source. Returns an error message (and line) or null. */
export function runSource(source: string, controlsFor: string | null): { msg: string; line: number } | null {
  emu.numberMode = state.settings.emuFirmware ?? 'fw3' // firmware 3 (16.16) or 4 (floats): emuFirmware.ts
  try {
    emu.load(source)
  } catch (e) {
    const err = e as Error & { line?: number }
    return { msg: err.message, line: err.line ?? 0 }
  }
  rt.runtimeError = null
  const saved = controlsFor ? state.controls[controlsFor] : undefined
  applyFw4Extras(emu, saved) // firmware 4's per-pattern speed and palette override
  if (saved)
    for (const [name, args] of Object.entries(saved)) {
      if (emu.controls.some((c) => c.name === name)) {
        try {
          emu.callControl(name, ...args)
        } catch {
          /* reported on next frame */
        }
      }
    }
  return null
}

export function activate(id: string, opts: { keepEditor?: boolean } = {}): void {
  const p = patternById(id)
  if (!p) return
  // Crossfade (like the Pixelblaze's): keep the outgoing pattern's last frame and fade from it (frame.ts).
  if ((state.fadeSeconds ?? 0) > 0 && emu.colors.length) {
    rt.fadeFrom = Float32Array.from(emu.colors)
    rt.fadeStart = performance.now()
  }
  state.activeId = id
  rt.editorLive = false
  const err = runSource(p.source, p.id)
  rt.liveName = p.name
  rt.runtimeError = err ? err.msg : null
  if (!opts.keepEditor && !rt.editDirty && rt.currentTab !== 'edit') loadIntoEditor(p)
  rt.seqStartedAt = performance.now()
  save()
  renderAll()
}
