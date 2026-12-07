// Map from videos tab: a preview of the map just built, on its own (neither the emulator's map nor the Pixelblaze's),
// so it can be looked at, and its coverage checked, before it's sent to either. Rainbow shows the wiring order (as
// the Mapper's test rainbow does); Coverage colours each LED the way the build report does (scanReport.ts): green
// found by two or more clips, blue found by one clip only, yellow filled in, red never seen (pulsing).

import { PixelblazeEmulator } from '../engine/index.ts'
import { $, el } from './dom.ts'
import { MapPreview } from './mapPreview.ts'
import { addPreview, updateViewButtons } from './runtime.ts'
import { COVERAGE, NEVER_SEEN, kindOf } from './scanReport.ts'

const VIEWS: [string, string][] = [
  ['front', 'Front'],
  ['back', 'Back'],
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
  ['right', 'Right'],
  ['spin', 'Spin'],
]

let preview: MapPreview | null = null
let built: {
  norm: Float64Array
  count: number
  dims: number
  ratio: number
  status: number[]
  views: number[]
} | null = null
let show: 'rainbow' | 'coverage' = 'rainbow'
let colors = new Float32Array(0)

/** Show a newly built map (and how each LED was placed). */
export function showBuiltMap(points: number[][], status: number[], views: number[], fit: 'fill' | 'contain'): void {
  const dims = points.some((p) => p.length >= 3) ? 3 : 2
  const scratch = new PixelblazeEmulator() // normalized exactly as a map in the emulator would be
  scratch.setPixelCount(points.length)
  scratch.setMapMode(fit)
  scratch.setMap(points)
  const spans = [0, 1, 2].slice(0, dims).map((d) => {
    const v = points.map((p) => p[d] ?? 0)
    return Math.max(...v) - Math.min(...v)
  })
  const big = Math.max(...spans)
  built = {
    norm: scratch.normMap,
    count: points.length,
    dims,
    ratio: big > 0 ? Math.min(...spans) / big : 1,
    status,
    views,
  }
  colors = new Float32Array(points.length * 3)
  $('scanPrevEmpty').hidden = true
  $('scanPrevBox').hidden = false
  $('scanPrevModes').hidden = false
  updateViewButtons()
}

/** Show the coverage colours (the Show coverage button). */
export function showCoverage(): void {
  setShow('coverage')
}

function setShow(next: 'rainbow' | 'coverage'): void {
  show = next
  for (const b of document.querySelectorAll<HTMLButtonElement>('#scanPrevModes button'))
    b.classList.toggle('primary', b.dataset.show === show)
  $('scanPrevLegend').hidden = show !== 'coverage'
}

/** Draw it (each frame while the Map from videos tab shows). */
export function drawScanPreview(now: number): void {
  if (!preview || !built) return
  if (show === 'rainbow') {
    preview.draw(built.norm, built.count, built.dims, built.ratio, now) // the Mapper's wiring-order rainbow
    return
  }
  const pulse = 0.55 + 0.45 * Math.sin(now / 400)
  const palette = [COVERAGE.found, COVERAGE.oneClip, COVERAGE.filledIn, COVERAGE.neverSeen]
  for (let i = 0; i < built.count; i++) {
    const kind = kindOf(built.status[i] ?? NEVER_SEEN, built.views[i] ?? 0)
    const c = palette[kind]!
    const k = kind === 3 ? pulse : 1
    colors[i * 3] = c[0] * k
    colors[i * 3 + 1] = c[1] * k
    colors[i * 3 + 2] = c[2] * k
  }
  preview.draw(built.norm, built.count, built.dims, built.ratio, now, colors)
}

export function setupScanPreview(): void {
  const host = $('scanPreviewPane')
  const canvas = el('canvas', { cls: 'view' })
  canvas.setAttribute('aria-label', 'The built map (drag to rotate)')
  const btns = el('div', { cls: 'viewbtns', id: 'scanViewBtns' })
  for (const [view, label] of VIEWS) {
    const b = el('button', { type: 'button', textContent: label })
    b.dataset.view = view
    btns.append(b)
  }
  const box = el('div', { cls: 'preview-box square', id: 'scanPrevBox' }, canvas, btns)
  box.hidden = true
  const modes = el('div', { cls: 'btn-group', id: 'scanPrevModes' })
  for (const [key, label] of [
    ['rainbow', 'Rainbow'],
    ['coverage', 'Coverage'],
  ]) {
    const b = el('button', { cls: 'btn', type: 'button', textContent: label })
    b.dataset.show = key
    b.addEventListener('click', () => setShow(key as 'rainbow' | 'coverage'))
    modes.append(b)
  }
  modes.hidden = true
  host.append(
    el('h3', { textContent: 'Built map preview' }),
    el('p', {
      cls: 'small muted',
      id: 'scanPrevEmpty',
      textContent:
        'The map you build shows here, on its own: look it over and check its coverage before you send it to the emulator or the Pixelblaze.',
    }),
    box,
    el('div', { cls: 'toolbar' }, modes),
    el('p', {
      cls: 'small muted',
      id: 'scanPrevLegend',
      innerHTML: [
        [COVERAGE.found, 'found by two or more clips'],
        [COVERAGE.oneClip, 'found by one clip only'],
        [COVERAGE.filledIn, 'filled in'],
        [COVERAGE.neverSeen, 'never seen (pulsing)'],
      ]
        .map(
          ([c, t]) =>
            `<span class="swatch" style="background: rgb(${(c as readonly number[]).map((v) => Math.round(v * 255)).join(', ')})"></span> ${t as string}`
        )
        .join('<br>'),
    })
  )
  preview = new MapPreview(canvas)
  addPreview('scanViewBtns', preview, () => built?.dims ?? 0)
  setShow('rainbow')
}
