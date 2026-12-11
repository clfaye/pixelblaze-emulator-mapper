// The animation loop: run the pattern, draw the strip and the visible preview.

import { audioTick } from './pcAudio.ts'
import { updateLiveNotes } from './liveView.ts'
import { drawPbStrip, nowStats } from './pbStrip.ts'
import { drawDevicePreview } from './devicePreviews.ts'
import { drawScanPreview } from './scanPreview.ts'
import { updateDeviceExtras } from './pbControls.ts'
import { updateEditorNotice } from './emuEditNotice.ts'
import { updateFw4Controls } from './emuFirmware.ts'
import { $ } from './dom.ts'
import { updateReadouts } from './controls.ts'
import { setStatus } from './editTab.ts'
import { tickSequencer } from './patternsTab.ts'
import { renderAll } from './render.ts'
import {
  editMapPreview,
  emu,
  inpMapPreview,
  mapPreview,
  patMapPreview,
  previewMap,
  rt,
  updateViewButtons,
  views,
} from './runtime.ts'
import { state } from './state.ts'

let last = performance.now()
let frames = 0
let statT = last
let readoutT = 0
let display = new Float32Array(0)

// Live 1D preview in the now-playing bar: one canvas pixel per LED, stretched by CSS (as on the device).
export const strip = $<HTMLCanvasElement>('strip1d')
export const stripCtx = strip.getContext('2d')!
let stripImg: ImageData | null = null
export function drawStrip(colors: Float32Array): void {
  const n = Math.max(1, colors.length / 3)
  if (strip.width !== n || !stripImg) {
    strip.width = n
    strip.height = 1
    stripImg = stripCtx.createImageData(n, 1)
  }
  const d = stripImg.data
  for (let i = 0; i < n; i++) {
    d[i * 4] = Math.min(255, colors[i * 3] * 255)
    d[i * 4 + 1] = Math.min(255, colors[i * 3 + 1] * 255)
    d[i * 4 + 2] = Math.min(255, colors[i * 3 + 2] * 255)
    d[i * 4 + 3] = 255
  }
  stripCtx.putImageData(stripImg, 0, 0)
}

export function frame(now: number): void {
  const dt = Math.min(250, now - last)
  last = now
  tickSequencer(now)
  audioTick() // the PC's sound, for sound-reactive patterns, and the audio bars
  if (rt.running && !rt.runtimeError && emu.renderFn) {
    try {
      emu.renderFrame(dt * state.settings.speed)
    } catch (e) {
      rt.runtimeError = (e as Error).message
      if (rt.editorLive) setStatus(false, `Runtime error: ${rt.runtimeError}`)
      renderAll()
    }
    frames++
  }
  const src = emu.colors
  if (display.length !== src.length) display = new Float32Array(src.length)
  const k = rt.power ? state.brightness * state.settings.maxBrightness : 0
  const from = rt.fadeFrom
  const t = from ? (now - rt.fadeStart) / (1000 * (state.fadeSeconds ?? 0)) : 1
  if (from && (t >= 1 || from.length !== src.length || !Number.isFinite(t))) rt.fadeFrom = null
  if (rt.fadeFrom && from) for (let i = 0; i < src.length; i++) display[i] = (from[i]! * (1 - t) + src[i] * t) * k
  else for (let i = 0; i < src.length; i++) display[i] = src[i] * k
  drawStrip(display)
  drawPbStrip() // the Pixelblaze's strip above it (hidden without a Pixelblaze)
  const s = state.settings
  const opts = {
    view: s.view === 'auto' ? rt.mapView : s.view,
    dotScale: s.dotScale,
    gamma: s.gamma,
    showOff: s.showOff,
  }
  // Every map point; those past the strip's end show at the Unlit level (Preview settings).
  const { world: mapWorld, count: mapCount } = previewMap()
  if (rt.currentTab === 'edit' || rt.currentTab === 'patterns' || rt.currentTab === 'inputs') {
    // The emulator preview: a 2D/3D map shows like the device (the Mapper's renderer and camera, with the
    // pattern's colors); otherwise a strip.
    const [mapBox, stripBox, preview, strip] =
      rt.currentTab === 'edit'
        ? ['editMapBox', 'editStripBox', editMapPreview, views.edit]
        : rt.currentTab === 'inputs'
          ? ['inpMapBox', 'inpStripBox', inpMapPreview, views.inputs]
          : ['patMapBox', 'patStripBox', patMapPreview, views.patterns]
    const onMap = mapCount > 0 && emu.mapDims >= 2 && opts.view !== '1d'
    if ($(mapBox).hidden === onMap) {
      $(mapBox).hidden = !onMap
      $(stripBox).hidden = onMap
      updateViewButtons()
    }
    if (onMap) preview.draw(mapWorld, mapCount, emu.mapDims, rt.mapRatio, Date.now(), display)
    else strip.draw(display, opts)
    if (rt.currentTab !== 'inputs') drawDevicePreview(rt.currentTab, opts) // and the Pixelblaze's own LEDs above it
  } else if (rt.currentTab === 'videos') {
    drawScanPreview(Date.now()) // the map just built, on its own
  } else if (rt.currentTab === 'mapper') {
    mapPreview.draw(
      mapWorld,
      mapCount,
      emu.mapDims,
      rt.mapRatio,
      Date.now(),
      rt.mapShow === 'pattern' ? display : undefined
    )
    drawDevicePreview('mapper', opts)
  }
  if (now - statT > 500) {
    const fps = (frames * 1000) / (now - statT)
    $('navStats').textContent = `⏱ ${fps.toFixed(1)} fps`
    $('emuNowStats').textContent = nowStats({ fps })
    frames = 0
    statT = now
  }
  if (now - readoutT > 250) {
    updateReadouts()
    if (rt.currentTab !== 'settings') updateViewButtons()
    updateLiveNotes()
    updateDeviceExtras(now)
    updateEditorNotice()
    updateFw4Controls() // firmware 4 mode: the playing pattern's speed and palette
    readoutT = now
  }
  requestAnimationFrame(frame)
}
