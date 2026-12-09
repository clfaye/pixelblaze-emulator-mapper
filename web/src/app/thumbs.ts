// Pattern previews: a short time-lapse of each pattern, in the device's preview format.

import { PixelblazeEmulator } from '../engine/index.ts'
import { el } from './dom.ts'
import { applyFw4Extras } from './fw4Controls.ts'
import { activate, rt } from './runtime.ts'
import { type SavedPattern, patternById, save, state } from './state.ts'

// Previews are stored with each pattern (like the device keeps one per pattern) and rebuilt only
// when something they depend on changes: the code, its control settings, the pixel count or the map.
export const thumbQueue: string[] = [] // pattern ids
export function thumbKey(p: SavedPattern): string {
  const ctl = JSON.stringify(state.controls[p.id] ?? {})
  return [
    hash(p.source),
    p.source.length,
    hash(ctl),
    state.settings.pixelCount,
    hash(state.mapText),
    state.mapMode,
    // Firmware 4 mode previews differ; old keys (firmware 3) stay as they were.
    ...(state.settings.emuFirmware === 'fw4' ? ['fw4'] : []),
  ].join(':')
}
export function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}
/** 100 sampled pixels x 150 frames at 30 fps (5 s), the same preview format the device stores. */
export function makeThumb(p: SavedPattern): string {
  const W = 100,
    H = 150
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(W, H)
  const e = new PixelblazeEmulator({ opLimit: 2_000_000, numberMode: state.settings.emuFirmware ?? 'fw3' })
  applyFw4Extras(e, state.controls[p.id])
  try {
    e.setPixelCount(state.settings.pixelCount)
    e.setMapMode(state.mapMode)
    e.setMap(rt.map)
    e.load(p.source)
    // Render with the pattern's saved control settings, so the preview looks the way it plays.
    for (const [name, args] of Object.entries(state.controls[p.id] ?? {})) {
      if (e.controls.some((c) => c.name === name)) e.callControl(name, ...args)
    }
    const n = state.settings.pixelCount
    for (let row = 0; row < H; row++) {
      const col = e.renderFrame(1000 / 30)
      for (let x = 0; x < W; x++) {
        const i = Math.min(n - 1, Math.floor(((x + 0.5) / W) * n))
        const o = (row * W + x) * 4
        img.data[o] = Math.min(255, col[i * 3] * 255)
        img.data[o + 1] = Math.min(255, col[i * 3 + 1] * 255)
        img.data[o + 2] = Math.min(255, col[i * 3 + 2] * 255)
        img.data[o + 3] = 255
      }
    }
  } catch {
    for (let o = 0; o < img.data.length; o += 4) {
      img.data[o] = 90
      img.data[o + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  // JPEG, like the device's stored previews; small enough to keep many in localStorage.
  return c.toDataURL('image/jpeg', 0.9)
}
export function pumpThumbs(): void {
  const id = thumbQueue.shift()
  if (id === undefined) return
  const p = patternById(id)
  if (p) {
    const key = thumbKey(p)
    if (p.previewKey !== key || !p.preview) {
      p.preview = makeThumb(p)
      p.previewKey = key
      save()
    }
    for (const div of document.querySelectorAll<HTMLElement>(`[data-thumb="${p.id}"]`)) setThumb(div, p.preview)
  }
  setTimeout(pumpThumbs, 0)
}
export function queuePreview(id: string): void {
  if (thumbQueue.includes(id)) return
  thumbQueue.push(id)
  if (thumbQueue.length === 1) setTimeout(pumpThumbs, 30)
}
let previewTimer = 0
/** Rebuild a pattern's preview shortly after its controls stop changing. */
export function schedulePreview(id: string | null): void {
  if (!id) return
  clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => queuePreview(id), 600)
}
export function setThumb(div: HTMLElement, url: string): void {
  div.classList.remove('pending')
  div.style.backgroundImage = `url("${url}")`
}
export function thumbFor(p: SavedPattern, onClick?: () => void, title = `Play ${p.name}`): HTMLElement {
  const div = el('div', { cls: 'thumb pending', title })
  div.dataset.thumb = p.id
  div.setAttribute('role', 'button')
  // Show the stored preview right away (even if stale) and rebuild it in the background if needed.
  if (p.preview) setThumb(div, p.preview)
  if (!p.preview || p.previewKey !== thumbKey(p)) queuePreview(p.id)
  div.addEventListener('click', onClick ?? (() => activate(p.id)))
  return div
}
