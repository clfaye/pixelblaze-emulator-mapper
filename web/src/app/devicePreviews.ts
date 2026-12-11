// The "Pixelblaze preview" on the Patterns, Edit and Mapper tabs: the picked Pixelblaze's live LEDs on its own map
// (or as a strip when it has none), drawn the way the emulator's are. It follows the header menu's pick
// (target.ts): the tabs show it while a Pixelblaze is picked and the "Emulator preview" otherwise.

import { CanvasView, type ViewOptions } from './canvasView.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import { liveFrame } from './liveView.ts'
import { MapPreview } from './mapPreview.ts'
import { addPreview, rt, updateViewButtons } from './runtime.ts'

export type PaneTab = 'patterns' | 'edit' | 'mapper'

interface Pane {
  host: HTMLElement
  off: HTMLElement
  notice: HTMLElement // yellow: what plays isn't what the Pixelblaze editor has open
  controls: HTMLElement // the playing pattern's sliders and pickers (pbControls.ts)
  vars: HTMLElement | null // Vars Watch (Edit tab only, like the emulator's)
  stripBox: HTMLElement
  mapBox: HTMLElement
  strip: CanvasView
  map: MapPreview
  dims: number
}

const panes = new Map<PaneTab, Pane>()

const VIEWS: [string, string, string][] = [
  ['front', 'Front', 'Look at the front (from +z: z points toward the front)'],
  ['back', 'Back', 'Look at the back (from -z)'],
  ['top', 'Top', 'Look down from the top'],
  ['bottom', 'Bottom', 'Look up from the bottom'],
  ['left', 'Left', 'Look at the left side (from -x)'],
  ['right', 'Right', 'Look at the right side (from +x)'],
  ['spin', 'Spin', 'Spin slowly (also: double-click the preview)'],
]

function build(host: HTMLElement, tab: PaneTab): Pane {
  const heading = el(tab === 'patterns' ? 'h2' : 'h3', { textContent: 'Pixelblaze preview' })
  const src = el('span', { cls: 'previewsrc' })
  src.dataset.previewSrc = '' // liveView.ts puts the Resume button and the status note here
  heading.append(src)
  const off = el('div', {
    cls: 'card small muted',
    textContent: 'Pick a Pixelblaze in the menu at the top left to see its LEDs here.',
  })
  const stripCanvas = el('canvas', { cls: 'view' })
  stripCanvas.setAttribute('aria-label', 'The Pixelblaze’s LEDs as a strip')
  stripCanvas.style.height = '120px'
  const stripBox = el('div', { cls: 'preview-box' }, stripCanvas)
  const mapCanvas = el('canvas', { cls: 'view' })
  mapCanvas.setAttribute('aria-label', 'The Pixelblaze’s LEDs on its map (drag to rotate)')
  const btns = el('div', { cls: 'viewbtns', id: `pbViewBtns-${tab}` })
  btns.setAttribute('role', 'group')
  btns.setAttribute('aria-label', 'View')
  for (const [view, label, title] of VIEWS) {
    const b = el('button', { type: 'button', textContent: label, title })
    b.dataset.view = view
    btns.append(b)
  }
  const mapBox = el('div', { cls: 'preview-box square' }, mapCanvas, btns)
  mapBox.hidden = true
  const notice = el('div', { cls: 'pbnotice small warn' })
  notice.hidden = true
  const controls = el('div', { cls: 'controls pbcontrols' })
  host.append(heading, off, notice, stripBox, mapBox, controls)
  let vars: HTMLElement | null = null
  if (tab === 'edit') {
    vars = el('div', { cls: 'pbvars' })
    host.append(vars)
  }
  const pane: Pane = {
    host,
    off,
    notice,
    controls,
    vars,
    stripBox,
    mapBox,
    strip: new CanvasView(stripCanvas),
    map: new MapPreview(mapCanvas),
    dims: 1,
  }
  addPreview(btns.id, pane.map, () => pane.dims)
  return pane
}

/** Draw the Pixelblaze preview on ``tab`` (each frame while that tab shows). */
export function drawDevicePreview(tab: PaneTab, opts: ViewOptions): void {
  const pane = panes.get(tab)
  if (!pane) return
  const on = connection.usable()
  pane.off.hidden = on
  const live = on ? liveFrame() : null
  const g = live?.geom
  const onMap = !!g?.normMap && g.dims >= 2
  const dims = g ? (g.normMap ? g.dims : 1) : 1
  if (dims !== pane.dims) {
    pane.dims = dims
    updateViewButtons()
  }
  if (pane.mapBox.hidden === onMap || pane.stripBox.hidden !== (!live || onMap)) {
    pane.mapBox.hidden = !onMap
    pane.stripBox.hidden = !live || onMap
    updateViewButtons()
  }
  if (!live || !g) return
  if (onMap) {
    const w = g.whole ?? { world: g.normMap!, count: g.pixels } // past the strip's end: the Unlit level
    // The Mapper's Rainbow switch (render.ts) shows the test rainbow on its map instead of its LEDs, as on firmware 4.
    const rainbow = tab === 'mapper' && rt.mapShow === 'rainbow'
    pane.map.draw(w.world, w.count, g.dims, g.ratio, Date.now(), rainbow ? undefined : live.colors)
  } else {
    pane.strip.setPoints(null, g.pixels) // the device's pixel count, in wiring order
    pane.strip.draw(live.colors, { ...opts, view: '1d' })
  }
}

/** The parts of the Pixelblaze preview on ``tab`` that other modules fill in. */
export function paneParts(
  tab: PaneTab
): { notice: HTMLElement; controls: HTMLElement; vars: HTMLElement | null } | null {
  const pane = panes.get(tab)
  return pane ? { notice: pane.notice, controls: pane.controls, vars: pane.vars } : null
}

/** All the Pixelblaze previews' parts (every tab), for changes that show everywhere. */
export const allPanes = (): { notice: HTMLElement; controls: HTMLElement; vars: HTMLElement | null }[] =>
  [...panes.values()].map((p) => ({ notice: p.notice, controls: p.controls, vars: p.vars }))

/** The canvas the Pixelblaze preview on ``tab`` draws into right now (for the AI connector's picture). */
export function devicePreviewCanvas(tab: PaneTab): HTMLCanvasElement | null {
  const pane = panes.get(tab)
  if (!pane || !pane.off.hidden) return null
  const box = pane.mapBox.hidden ? pane.stripBox : pane.mapBox
  return box.hidden ? null : box.querySelector('canvas')
}

export function setupDevicePreviews(): void {
  for (const tab of ['patterns', 'edit', 'mapper'] as PaneTab[]) panes.set(tab, build($(`pbPane-${tab}`), tab))
}
