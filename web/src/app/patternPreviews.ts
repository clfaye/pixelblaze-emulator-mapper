// Saved Patterns' previews, as on firmware 4's page: each row shows its pattern running on the map. With no 2D/3D map
// it is the stored strip preview (100 LEDs x 150 frames, a row per frame), stepped through by CSS. With a map, a
// sprite sheet of the pattern drawn on the map (a 3D map turns once per loop) is made once and stepped through by
// CSS, so a long list costs nothing per frame. Sheets are made only for rows on screen, one at a time, and kept
// between sessions in IndexedDB (previewStore.ts), so a list shows its pictures at once next time. They come from the pattern's code run in the emulator (exact colours) when the code is known, else
// from the stored strip preview (approximate colours: a small yellow dot says so, as on the device). The playing
// pattern's row shows its live colours instead.

import { PixelblazeEmulator } from '../engine/index.ts'
import { applyFw4Extras } from './fw4Controls.ts'
import { makeOrbitProjector } from './mapPreview.ts'
import { previewColumn } from './patternFilter.ts'
import { loadSheet, sheetStoreKey, storeSheet, storedInfo } from './previewStore.ts'

/** Where the LEDs are: normalized 0..1 coordinates (3 per LED), as the emulator and the live view keep them. */
export interface PreviewGeometry {
  world: Float64Array
  /** LEDs on the map. */
  count: number
  dims: number
  /** Smallest over largest span of the map's axes (dot size, as the device works it out). */
  ratio: number
  /** LEDs the pattern renders. */
  pixels: number
  /** The map to give the emulator (raw points); null: build it from ``world``. */
  points: number[][] | null
  mapMode: 'contain' | 'fill'
  /** Changes whenever the map or pixel count does. */
  sig: string
}

export interface ThumbSpec {
  /** The pattern and everything its picture depends on (code, controls, firmware). */
  key: string
  geometry: PreviewGeometry | null
  /** Its stored strip preview (JPEG data URL), if any. */
  strip?: string
  /** A library pattern's id: its strip preview updates in place when thumbs.ts rebuilds it. */
  thumbId?: string
  /** The pattern's code, to run in the emulator (undefined: not known here). */
  code?: () => string | undefined | Promise<string | undefined>
  controls?: Record<string, number[]>
  numberMode: 'fw3' | 'fw4'
  /** The playing pattern: its colours right now (one RGB triple per LED, 0..1). */
  live?: () => Float32Array | null
}

const FRAMES = 75 // 5 s at 15 frames a second
const COLS = 15
const ROWS = FRAMES / COLS
const RES = 96 // pixels per frame
const VIEW = 266 // the device's preview units
const MAX_POINTS = 1500

const GAMMA = new Uint8Array(256)
for (let i = 0; i < 256; i++) GAMMA[i] = Math.round(255 * Math.pow(i / 255, 1 / 2.2))
const g8 = (v: number): number => GAMMA[Math.max(0, Math.min(255, Math.floor(v * 255)))]!

/** Draw one frame of LEDs (colours 0..1, 3 per LED) on the map into a RES x RES cell at (ox, oy). */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  g: PreviewGeometry,
  colors: ArrayLike<number>,
  turn: number
): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(ox, oy, RES, RES)
  ctx.clip()
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#000'
  ctx.fillRect(ox, oy, RES, RES)
  ctx.translate(ox, oy)
  ctx.scale(RES / VIEW, RES / VIEW)
  ctx.globalCompositeOperation = 'lighter'
  const step = Math.ceil(g.count / MAX_POINTS)
  const w = g.world
  const col = (i: number): string | null => {
    const r = colors[i * 3] ?? 0,
      gr = colors[i * 3 + 1] ?? 0,
      b = colors[i * 3 + 2] ?? 0
    if (r <= 0.004 && gr <= 0.004 && b <= 0.004) return null
    return `rgb(${g8(r)},${g8(gr)},${g8(b)})`
  }
  if (g.dims === 2) {
    const s = Math.max(3, ((Math.sqrt(g.ratio) * 425) / Math.sqrt(g.count)) * 0.55)
    for (let i = 0; i < g.count; i += step) {
      const c = col(i)
      if (!c) continue
      ctx.fillStyle = c
      ctx.fillRect(w[i * 3]! * 256 + 5 - s / 2, w[i * 3 + 1]! * 256 + 5 - s / 2, s, s)
    }
  } else {
    const project = makeOrbitProjector(turn, 0.3)
    const p = ((Math.sqrt(g.ratio) * 512) / Math.sqrt(g.count)) * 1.5 * 0.5
    for (let i = 0; i < g.count; i += step) {
      const c = col(i)
      if (!c) continue
      const [x, y, t] = project(w[i * 3]! * 256, w[i * 3 + 1]! * 256, w[i * 3 + 2]! * 256)
      const s = Math.max(3, p * Math.pow(t, 1.5))
      ctx.fillStyle = c
      ctx.fillRect(x - s / 2, y - s / 2, s, s)
    }
  }
  ctx.restore()
}

// ── the sprite sheets ──

interface Sheet {
  url: string
  approx: boolean
  blob?: Blob
}
const sheets = new Map<string, Sheet>()
const SHEETS_KEPT = 400

function keep(key: string, sheet: Sheet): void {
  sheets.set(key, sheet)
  if (sheets.size > SHEETS_KEPT) {
    const [oldKey, old] = sheets.entries().next().value as [string, Sheet]
    sheets.delete(oldKey)
    URL.revokeObjectURL(old.url)
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The stored strip preview's pixels (100 x 150 on the device). */
function readStrip(url: string): Promise<ImageData | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      if (!ctx || !c.width || !c.height) return resolve(null)
      ctx.drawImage(img, 0, 0)
      resolve(ctx.getImageData(0, 0, c.width, c.height))
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/** A frame source: the code in a fresh emulator, else the strip preview (approximate). */
async function frameSource(
  spec: ThumbSpec,
  g: PreviewGeometry
): Promise<{ next: (f: number) => ArrayLike<number>; approx: boolean } | null> {
  let source: string | undefined
  try {
    source = await spec.code?.()
  } catch {
    source = undefined
  }
  if (source) {
    const e = new PixelblazeEmulator({ opLimit: 2_000_000, numberMode: spec.numberMode })
    try {
      applyFw4Extras(e, spec.controls)
      e.setPixelCount(g.pixels)
      e.setMapMode(g.mapMode)
      e.setMap(g.points ?? Array.from({ length: g.count }, (_, i) => worldPoint(g, i)))
      e.load(source)
      for (const [name, args] of Object.entries(spec.controls ?? {}))
        if (e.controls.some((c) => c.name === name)) e.callControl(name, ...args)
      e.renderFrame(1000 / 15) // a first frame, so a pattern that fails at once falls back to the picture
      return { next: () => e.renderFrame(1000 / 15), approx: false }
    } catch {
      /* doesn't run here: use the stored picture */
    }
  }
  if (!spec.strip) return null
  const img = await readStrip(spec.strip)
  if (!img) return null
  const out = new Float32Array(g.pixels * 3)
  return {
    approx: true,
    next: (f) => {
      const row = Math.min(img.height - 1, Math.floor((f * img.height) / FRAMES))
      for (let i = 0; i < g.pixels; i++) {
        const o = (row * img.width + previewColumn(i, g.pixels, img.width)) * 4
        out[i * 3] = img.data[o]! / 255
        out[i * 3 + 1] = img.data[o + 1]! / 255
        out[i * 3 + 2] = img.data[o + 2]! / 255
      }
      return out
    },
  }
}

const worldPoint = (g: PreviewGeometry, i: number): number[] =>
  g.dims === 3 ? [g.world[i * 3]!, g.world[i * 3 + 1]!, g.world[i * 3 + 2]!] : [g.world[i * 3]!, g.world[i * 3 + 1]!]

async function makeSheet(spec: ThumbSpec, g: PreviewGeometry, wanted: () => boolean): Promise<Sheet | null> {
  const src = await frameSource(spec, g)
  if (!src || !wanted()) return null
  const c = document.createElement('canvas')
  c.width = RES * COLS
  c.height = RES * ROWS
  const ctx = c.getContext('2d')
  if (!ctx) return null
  for (let f = 0; f < FRAMES; f++) {
    let colors: ArrayLike<number>
    try {
      colors = src.next(f)
    } catch {
      return null
    }
    drawFrame(ctx, (f % COLS) * RES, Math.floor(f / COLS) * RES, g, colors, (2 * Math.PI * f) / FRAMES)
    if (f % 4 === 3) {
      await sleep(0) // let the page breathe
      if (!wanted()) return null
    }
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85))
  return blob ? { url: URL.createObjectURL(blob), approx: src.approx, blob } : null
}

// ── which rows are on screen, and the queue ──

interface Waiting {
  host: HTMLElement
  spec: ThumbSpec
  geometry: PreviewGeometry
}
const waiting = new Map<HTMLElement, Waiting>()
const onScreen = new Set<HTMLElement>()
let working = false

const observer =
  typeof IntersectionObserver === 'function'
    ? new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            const host = en.target as HTMLElement
            if (en.isIntersecting) onScreen.add(host)
            else onScreen.delete(host)
          }
          void showStored().then(work)
        },
        { rootMargin: '50% 0px' }
      )
    : null

const sheetKey = (spec: ThumbSpec, g: PreviewGeometry) =>
  sheetStoreKey({ pattern: spec.key, geometry: g.sig, numberMode: spec.numberMode, controls: spec.controls })

/** Rows whose picture is being read back from the store (not made again meanwhile). */
const loading = new Set<HTMLElement>()

/** A row on screen whose picture was kept from an earlier session: show it straight away (no queue). */
async function fromStore(w: Waiting): Promise<boolean> {
  const key = sheetKey(w.spec, w.geometry)
  if (!(await storedInfo()).has(key)) return false
  loading.add(w.host)
  try {
    let sheet = sheets.get(key)
    if (!sheet) {
      const got = await loadSheet(key)
      if (!got) return false
      sheet = sheets.get(key) ?? { url: URL.createObjectURL(got.blob), approx: got.approx }
      keep(key, sheet)
    }
    if (waiting.get(w.host) !== w) return true // redrawn meanwhile
    showSheet(w.host, sheet)
    dropHost(w.host)
    return true
  } finally {
    loading.delete(w.host)
  }
}

function showSheet(host: HTMLElement, sheet: Sheet): void {
  host.classList.remove('pending')
  const s = host.querySelector<HTMLElement>('.pv-sheet')
  if (s) s.style.backgroundImage = `url("${sheet.url}")`
  host.querySelector('.pv-dot')?.remove()
  if (sheet.approx) {
    const dot = document.createElement('span')
    dot.className = 'pv-dot'
    dot.title = 'Approximate colours, from the stored preview: play this pattern to see it exactly'
    host.append(dot)
  }
}

/** Rows on screen with a kept picture: read them back together (fast, unlike making one). */
async function showStored(): Promise<void> {
  const info = await storedInfo()
  const jobs = [...waiting.values()].filter(
    (w) => onScreen.has(w.host) && !loading.has(w.host) && info.has(sheetKey(w.spec, w.geometry))
  )
  await Promise.all(jobs.map(fromStore))
}

async function work(): Promise<void> {
  if (working) return
  working = true
  try {
    for (;;) {
      for (const host of [...waiting.keys()]) if (!host.isConnected) dropHost(host)
      const job = [...waiting.values()].find((w) => onScreen.has(w.host) && !loading.has(w.host))
      if (!job) break
      if (await fromStore(job)) continue // kept from an earlier session after all
      if (waiting.get(job.host) !== job) continue
      waiting.delete(job.host)
      const key = sheetKey(job.spec, job.geometry)
      let sheet = sheets.get(key)
      if (!sheet) {
        job.host.classList.add('making')
        // Still wanted while this row is on screen, or the list was redrawn and a new row waits for the same picture.
        const wanted = () =>
          (job.host.isConnected && onScreen.has(job.host)) ||
          [...waiting.values()].some((w) => w.host.isConnected && sheetKey(w.spec, w.geometry) === key)
        const made = await makeSheet(job.spec, job.geometry, wanted)
        job.host.classList.remove('making')
        if (!made) {
          // Left the screen while being made: try again when it comes back. Nothing to show: stays dark.
          if (job.host.isConnected && !onScreen.has(job.host)) waiting.set(job.host, job)
          continue
        }
        keep(key, made)
        if (made.blob) void storeSheet(key, { blob: made.blob, approx: made.approx })
        made.blob = undefined
        sheet = made
      }
      showSheet(job.host, sheet)
      // Other rows waiting for the same picture (the same pattern listed twice) get it too.
      for (const w of [...waiting.values()])
        if (sheetKey(w.spec, w.geometry) === key) {
          showSheet(w.host, sheet)
          dropHost(w.host)
        }
    }
  } finally {
    working = false
  }
}

function dropHost(host: HTMLElement): void {
  waiting.delete(host)
  onScreen.delete(host)
  observer?.unobserve(host)
}

// ── live rows ──

interface Live {
  canvas: HTMLCanvasElement
  geometry: PreviewGeometry
  colors: () => Float32Array | null
}
const lives = new Set<Live>()
let liveTimer = 0

function tickLive(): void {
  for (const l of lives) {
    if (!l.canvas.isConnected) {
      lives.delete(l)
      continue
    }
    if (l.canvas.offsetParent === null) continue // its tab isn't showing
    const ctx = l.canvas.getContext('2d')
    const colors = l.colors()
    if (ctx && colors) drawFrame(ctx, 0, 0, l.geometry, colors, (2 * Math.PI * (Date.now() % 5000)) / 5000)
  }
  if (!lives.size) {
    window.clearInterval(liveTimer)
    liveTimer = 0
  }
}

/** A row's preview: the animated picture of the pattern (see the top of this file). */
export function previewThumb(spec: ThumbSpec): HTMLElement {
  const g = spec.geometry
  if (!g) {
    const host = document.createElement('span')
    host.className = 'pv pv-strip' + (spec.strip ? '' : ' pending')
    if (spec.strip) host.style.backgroundImage = `url("${spec.strip}")`
    if (spec.thumbId) host.dataset.thumb = spec.thumbId // thumbs.ts puts the rebuilt preview here
    return host
  }
  const host = document.createElement('span')
  host.className = 'pv pv-map'
  if (spec.live) {
    const canvas = document.createElement('canvas')
    canvas.width = RES
    canvas.height = RES
    canvas.className = 'pv-live'
    host.append(canvas)
    lives.add({ canvas, geometry: g, colors: spec.live })
    if (!liveTimer) liveTimer = window.setInterval(tickLive, 1000 / 15)
    return host
  }
  const sheet = document.createElement('span')
  sheet.className = 'pv-sheet'
  host.append(sheet)
  const made = sheets.get(sheetKey(spec, g))
  if (made) {
    showSheet(host, made)
    return host
  }
  host.classList.add('pending')
  if (!observer) return host
  waiting.set(host, { host, spec, geometry: g })
  observer.observe(host)
  void storedInfo() // start reading what is kept, so the first rows on screen find it
  return host
}

/** Forget every picture (the map or the pixel count changed: their keys change anyway; this frees the memory). */
export function forgetPreviewSheets(): void {
  for (const s of sheets.values()) URL.revokeObjectURL(s.url)
  sheets.clear()
}
