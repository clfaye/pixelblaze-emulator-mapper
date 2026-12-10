// "Preview settings": the collapsible under the map preview on the Edit and Mapper tabs, as on firmware 4's page.
// Sliders for how the preview draws (the unlit grey, dot sizes and fades, perspective, the spin), grouped General / 2D / 3D, with a
// reset button; kept in this computer's storage and shared by every map preview (mapPreview.ts's PREVIEW).

import { el } from './dom.ts'
import { PREVIEW, PREVIEW_DEFAULTS, type PreviewSettings } from './mapPreview.ts'

interface Spec {
  key: keyof PreviewSettings
  label: string
  help: string
  min: number
  max: number
  step: number
}

// Labels, help and ranges as on firmware 4's page.
const GROUPS: [string, Spec[]][] = [
  [
    'General',
    [
      {
        key: 'huePeriodMs',
        label: 'Hue period (ms)',
        help: 'How long the rainbow preview takes to cycle one full turn of hue.',
        min: 200,
        max: 20000,
        step: 100,
      },
      {
        key: 'unlit',
        label: 'Unlit level',
        help: "Brightness shown for a pixel the color frame doesn't reach, such as a map longer than the strip.",
        min: 0,
        max: 255,
        step: 1,
      },
    ],
  ],
  [
    '2D',
    [
      {
        key: 'dotScale2d',
        label: 'Dot scale',
        help: 'Base dot diameter, before dividing down by how many pixels share the square.',
        min: 50,
        max: 1000,
        step: 5,
      },
      {
        key: 'dotMid2dStop',
        label: 'Dot mid stop',
        help: "Where a dot's bright core ends and its fade begins, as a fraction of its radius.",
        min: 0,
        max: 1,
        step: 0.01,
      },
      { key: 'dotMid2dAlpha', label: 'Dot mid alpha', help: 'Opacity at that fade point.', min: 0, max: 1, step: 0.01 },
    ],
  ],
  [
    '3D',
    [
      {
        key: 'modelScale',
        label: 'Model scale',
        help: 'Scales the map before it is rotated and projected.',
        min: 0.1,
        max: 2,
        step: 0.05,
      },
      {
        key: 'dotScale3d',
        label: 'Dot scale',
        help: 'Base dot diameter, before dividing down by how many pixels share the square.',
        min: 50,
        max: 1200,
        step: 5,
      },
      {
        key: 'dotMid3dStop',
        label: 'Dot mid stop',
        help: "Where a dot's bright core ends and its fade begins, as a fraction of its radius.",
        min: 0,
        max: 1,
        step: 0.01,
      },
      { key: 'dotMid3dAlpha', label: 'Dot mid alpha', help: 'Opacity at that fade point.', min: 0, max: 1, step: 0.01 },
      {
        key: 'focalLength',
        label: 'Focal length',
        help: 'Distance from the eye to the projection plane; smaller values exaggerate perspective.',
        min: 50,
        max: 2000,
        step: 10,
      },
      {
        key: 'scalePow',
        label: 'Scale power',
        help: "Exaggerates how much depth shrinks a dot's size, beyond what the projection alone gives.",
        min: 0.1,
        max: 5,
        step: 0.1,
      },
      {
        key: 'spinXPeriodMs',
        label: 'Spin X period (ms)',
        help: 'How long the automatic tilt takes to complete one back-and-forth cycle.',
        min: 1000,
        max: 60000,
        step: 500,
      },
      {
        key: 'spinZPeriodMs',
        label: 'Spin Z period (ms)',
        help: 'How long the automatic turntable spin takes to complete one full rotation.',
        min: 1000,
        max: 60000,
        step: 500,
      },
      {
        key: 'dragRadPerPx',
        label: 'Drag rad/px',
        help: 'How far dragging the map rotates it, in radians per pixel moved.',
        min: 0.0005,
        max: 0.05,
        step: 0.0005,
      },
    ],
  ],
]

const KEY = 'pbemu:previewSettings'
const inputs: { spec: Spec; range: HTMLInputElement; out: HTMLElement }[] = []

const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 4 })

function load(): void {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    if (!saved || typeof saved !== 'object') return
    // Names before firmware 4's: the turntable spin and the nod.
    const old = saved as Record<string, unknown>
    if (old.spinZPeriodMs === undefined) old.spinZPeriodMs = old.spinPeriodMs
    if (old.spinXPeriodMs === undefined) old.spinXPeriodMs = old.nodPeriodMs
    for (const k of Object.keys(PREVIEW_DEFAULTS) as (keyof PreviewSettings)[]) {
      const v = (saved as Record<string, unknown>)[k]
      if (typeof v === 'number' && Number.isFinite(v)) PREVIEW[k] = v
    }
  } catch {
    /* storage blocked or garbled: the defaults */
  }
}

let saveTimer = 0
function store(): void {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(PREVIEW))
    } catch {
      /* storage blocked */
    }
  }, 500)
}

function sync(): void {
  for (const { spec, range, out } of inputs) {
    if (range !== document.activeElement) range.value = String(PREVIEW[spec.key])
    out.textContent = fmt(PREVIEW[spec.key])
  }
}

function build(host: HTMLElement): void {
  const reset = el('button', {
    cls: 'iconbtn',
    type: 'button',
    title: 'Reset to defaults',
    textContent: '↻',
  })
  reset.setAttribute('aria-label', 'Reset to defaults')
  reset.addEventListener('click', (e) => {
    e.preventDefault() // not the summary's open/close
    Object.assign(PREVIEW, PREVIEW_DEFAULTS)
    sync()
    store()
  })
  const summary = el('summary', {}, el('span', { cls: 'v4collapse-title', textContent: 'Preview settings' }), reset)
  const body = el('div', { cls: 'v4collapse-body' })
  for (const [title, specs] of GROUPS) {
    body.append(el('h4', { textContent: title }))
    for (const spec of specs) {
      const range = el('input', { type: 'range' })
      range.min = String(spec.min)
      range.max = String(spec.max)
      range.step = String(spec.step)
      range.value = String(PREVIEW[spec.key])
      range.setAttribute('aria-label', `${title} ${spec.label}`)
      const out = el('span', { cls: 'pset-val', textContent: fmt(PREVIEW[spec.key]) })
      range.addEventListener('input', () => {
        PREVIEW[spec.key] = Number(range.value)
        sync()
        store()
      })
      const info = el('span', { cls: 'pset-info', textContent: 'ⓘ', title: spec.help })
      body.append(
        el('div', { cls: 'pset' }, info, el('span', { cls: 'pset-label', textContent: spec.label }), range, out)
      )
      inputs.push({ spec, range, out })
    }
  }
  host.append(summary, body)
}

export function setupPreviewSettings(): void {
  load()
  for (const host of document.querySelectorAll<HTMLElement>('[data-preview-settings]'))
    if (!host.childElementCount) build(host)
}
