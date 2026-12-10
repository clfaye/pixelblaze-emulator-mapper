// The Mapper tab laid out like firmware 4's: Default | Layout | Coordinates with Save ("Saved" when nothing is
// left to save), "N pixels mapped in 3D" over the preview, the Current Pattern / Rainbow switch (render.ts), Preview
// settings (previewSettings.ts) and Scaling with its hint. It follows the target (target.ts): the emulator's map, or
// the connected Pixelblaze's (deviceMaps.ts). The map editor itself is mapperTab.ts.

import { whenDesktop } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { deviceMapDirty, deviceMapSummary } from './deviceMaps.ts'
import {
  LAYOUT_EXAMPLE,
  type TableMap,
  coordinatesExample,
  parseCoordinates,
  parseLayout,
  tableMapPoints,
  tableStatus,
} from './mapTables.ts'
import { putMapSource, refreshMapGutter } from './mapperTab.ts'
import { emu, rt } from './runtime.ts'
import { showTab } from './tabs.ts'
import { onDevice, onTargetChange } from './target.ts'

const FIT_HINT: Record<string, string> = {
  fill: 'Each dimension is stretched or squished on its own to fill the world.',
  contain: 'The map keeps its proportions and is centered, sized to its largest dimension.',
}

type View = 'default' | 'layout' | 'coordinates'

interface Table {
  view: View
  area: HTMLTextAreaElement
  status: HTMLElement
  clear: HTMLButtonElement
  storageKey: string
  parse: (text: string) => TableMap
  example: () => string
}

const tables: Table[] = []

function table(view: View, parse: (t: string) => TableMap, example: () => string, areaId: string): Table {
  const panel = document.querySelector<HTMLElement>(`[data-mapview-panel="${view}"]`)!
  const t: Table = {
    view,
    area: $<HTMLTextAreaElement>(areaId),
    status: panel.querySelector<HTMLElement>('[data-maptable-status]')!,
    clear: panel.querySelector<HTMLButtonElement>('[data-maptable-clear]')!,
    storageKey: `pbemu:mapper-${view}-text`,
    parse,
    example,
  }
  try {
    t.area.value = localStorage.getItem(t.storageKey) ?? ''
  } catch {
    /* storage blocked */
  }
  const set = (text: string) => {
    t.area.value = text
    changed(t, true)
  }
  t.area.addEventListener('input', () => changed(t, true))
  panel.querySelector('[data-maptable-example]')!.addEventListener('click', () => set(t.example()))
  t.clear.addEventListener('click', () => set(''))
  tables.push(t)
  return t
}

/** Show the table's status; when it makes a whole map, that map goes live (as typing in the editor does). */
function changed(t: Table, apply: boolean): void {
  const text = t.area.value
  try {
    if (text) localStorage.setItem(t.storageKey, text)
    else localStorage.removeItem(t.storageKey)
  } catch {
    /* storage blocked */
  }
  const parsed = t.parse(text)
  const s = tableStatus(parsed)
  t.status.className = 'status mapstatus ' + { muted: 'muted', success: 'ok', warning: 'warn', error: 'err' }[s.tone]
  t.status.textContent = s.text
  t.clear.hidden = !text
  const points = tableMapPoints(parsed)
  if (apply && points) putMapSource(JSON.stringify(points))
}

function showView(view: View): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#mapViews button')) {
    b.classList.toggle('active', b.dataset.mapview === view)
    b.setAttribute('aria-selected', String(b.dataset.mapview === view))
  }
  for (const p of document.querySelectorAll<HTMLElement>('[data-mapview-panel]'))
    p.hidden = p.dataset.mapviewPanel !== view
  try {
    sessionStorage.setItem('pbemu:mapview', view)
  } catch {
    /* storage blocked */
  }
  // Like the device: opening Layout or Coordinates puts its table's map live, if it makes one.
  const t = tables.find((x) => x.view === view)
  if (t) changed(t, true)
  else refreshMapGutter()
}

/** The bits that change as the map does (about twice a second while the Mapper shows). */
function update(): void {
  if (rt.currentTab !== 'mapper') return
  const pb = onDevice()
  const { count, dims } = pb ? deviceMapSummary() : { count: rt.map?.length ?? 0, dims: emu.mapDims }
  $('mapCountLine').textContent = count ? `${count.toLocaleString()} pixels mapped in ${dims}D` : 'No pixels mapped'
  const fit = $<HTMLSelectElement>(pb ? 'pbMapMode' : 'mapMode').value
  $('mapFitHint').textContent =
    'Coordinates are normalized into a 1x1 or 1x1x1 world, which is the range a pattern renders against. ' +
    (FIT_HINT[fit] ?? '')
  const save = $<HTMLButtonElement>('saveMap')
  const dirty = rt.mapDirty
  save.textContent = dirty ? 'Save' : 'Saved'
  save.className = 'btn emu-only ' + (dirty ? 'primary' : 'success')
  const pbSave = $<HTMLButtonElement>('pbMapSave')
  const pbDirty = deviceMapDirty()
  pbSave.textContent = pbDirty ? 'Save to Pixelblaze' : 'Saved'
  pbSave.className = 'btn pb-only ' + (pbDirty ? 'primary' : 'success')
}

export function setupMapperViews(): void {
  table('layout', parseLayout, () => LAYOUT_EXAMPLE, 'mapLayoutText')
  table('coordinates', parseCoordinates, coordinatesExample, 'mapCoordsText')
  for (const t of tables) changed(t, false)
  for (const b of document.querySelectorAll<HTMLButtonElement>('#mapViews button'))
    b.addEventListener('click', () => showView(b.dataset.mapview as View))
  let start: View = 'default'
  try {
    const v = sessionStorage.getItem('pbemu:mapview')
    if (v === 'layout' || v === 'coordinates') start = v
  } catch {
    /* storage blocked */
  }
  if (start !== 'default') {
    // Show it without re-applying its table: the saved map stays what plays until the user changes something.
    for (const b of document.querySelectorAll<HTMLButtonElement>('#mapViews button'))
      b.classList.toggle('active', b.dataset.mapview === start)
    for (const p of document.querySelectorAll<HTMLElement>('[data-mapview-panel]'))
      p.hidden = p.dataset.mapviewPanel !== start
  }
  for (const id of ['mapMode', 'pbMapMode']) $(id).addEventListener('change', update)
  $('mapFromVideos').addEventListener('click', () => showTab('videos'))
  // Only the desktop app imports videos.
  whenDesktop(() => ($('mapFromVideos').hidden = false))
  onTargetChange(() => {
    update()
    refreshMapGutter()
    window.dispatchEvent(new Event('resize')) // the editors re-measure (one was hidden)
  })
  connection.onChange(update)
  window.setInterval(update, 400)
  update()
}
