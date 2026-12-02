// The animation loop: run the pattern, draw the strip and the visible preview.

import { audioTick } from './pcAudio.ts'
import { liveFrame, updateLiveNotes } from './liveView.ts'
import { $ } from './dom.ts'
import { updateReadouts } from './controls.ts'
import { setStatus } from './editTab.ts'
import { tickSequencer } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { editMapPreview, emu, mapPreview, patMapPreview, rt, updateViewButtons, views } from './runtime.ts'
import { state } from './state.ts'

let last = performance.now()
let frames = 0
let statT = last
let readoutT = 0
let display = new Float32Array(0)
let liveStripShown = false // a preview strip was set to the device's pixel count

// Live 1D preview in the now-playing bar: one canvas pixel per LED, stretched by CSS (as on the device).
export const strip = $<HTMLCanvasElement>('strip1d')
export const stripCtx = strip.getContext('2d')!
let stripImg: ImageData | null = null
let stripOn = true
try {
  stripOn = localStorage.getItem('pbemu:strip') !== 'off'
} catch {
  /* ignore */
}
export function applyStripToggle(): void {
  strip.parentElement!.classList.toggle('off', !stripOn)
  $('stripToggle').classList.toggle('off', !stripOn)
}
$('stripToggle').addEventListener('click', () => {
  stripOn = !stripOn
  try {
    localStorage.setItem('pbemu:strip', stripOn ? 'on' : 'off')
  } catch {
    /* ignore */
  }
  applyStripToggle()
})
applyStripToggle()
export function drawStrip(colors: Float32Array): void {
  if (!stripOn) return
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
  const k = state.brightness * state.settings.maxBrightness
  for (let i = 0; i < src.length; i++) display[i] = src[i] * k
  drawStrip(display)
  const s = state.settings
  const opts = {
    view: s.view === 'auto' ? rt.mapView : s.view,
    dotScale: s.dotScale,
    gamma: s.gamma,
    showOff: s.showOff,
  }
  const mapCount = rt.map ? Math.min(rt.map.length, state.settings.pixelCount) : 0
  if (rt.currentTab === 'edit' || rt.currentTab === 'patterns') {
    // A 2D/3D map shows like the device: the Mapper's renderer and camera, with the pattern's colors.
    const [mapBox, stripBox, preview, strip] =
      rt.currentTab === 'edit'
        ? ['editMapBox', 'editStripBox', editMapPreview, views.edit]
        : ['patMapBox', 'patStripBox', patMapPreview, views.patterns]
    // Emulator mode: the emulator on the app's map. Pixelblaze mode: the device's live LEDs on
    // the device's own map, or a strip when it has none (as its own web page shows them).
    const live = liveFrame()
    const g = live?.geom
    const liveDims = g ? (g.normMap ? g.dims : 1) : null
    if (liveDims !== rt.liveDims) {
      rt.liveDims = liveDims
      updateViewButtons()
    }
    // "Auto" view follows the map being shown: the device's in Pixelblaze mode, the app's otherwise.
    const onMap = live
      ? !!g?.normMap && g.dims >= 2 && (s.view === 'auto' || s.view !== '1d')
      : mapCount > 0 && emu.mapDims >= 2 && opts.view !== '1d'
    if ($(mapBox).hidden === onMap) {
      $(mapBox).hidden = !onMap
      $(stripBox).hidden = onMap
      updateViewButtons()
    }
    if (live && g) {
      if (onMap) preview.draw(g.normMap!, g.pixels, g.dims, g.ratio, Date.now(), live.colors)
      else {
        strip.setPoints(null, g.pixels) // the device's pixel count, in wiring order
        liveStripShown = true
        strip.draw(live.colors, { ...opts, view: '1d' })
      }
    } else {
      if (liveStripShown) {
        for (const v of Object.values(views)) v.setPoints(rt.map, state.settings.pixelCount)
        liveStripShown = false
      }
      if (onMap) preview.draw(emu.normMap, mapCount, emu.mapDims, rt.mapRatio, Date.now(), display)
      else strip.draw(display, opts)
    }
  } else if (rt.currentTab === 'mapper') {
    mapPreview.draw(
      emu.normMap,
      mapCount,
      emu.mapDims,
      rt.mapRatio,
      Date.now(),
      rt.mapShow === 'pattern' ? display : undefined
    )
  }
  if (now - statT > 500) {
    const fps = (frames * 1000) / (now - statT)
    $('navStats').textContent = `⏱ ${fps.toFixed(1)} fps`
    frames = 0
    statT = now
  }
  if (now - readoutT > 250) {
    updateReadouts()
    if (rt.currentTab !== 'settings') updateViewButtons()
    updateLiveNotes()
    readoutT = now
  }
  requestAnimationFrame(frame)
}
