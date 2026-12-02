// Mapper tab: map examples, the map editor, Fill / Contain.

import { $ } from './dom.ts'
import { createCodeEditor } from './codeEditor.ts'
import { restart } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { applyMapText, emu, rt } from './runtime.ts'
import { type State, save, state } from './state.ts'
import stockMaps from './stockMaps.json'

// The same five examples the device's Mapper offers, written as mapper functions.
export const MAP_EXAMPLES: Record<string, string> = {
  ring: `function (pixelCount) {
  // A ring: pixels evenly spaced around a circle, starting at the right and going around
  var map = []
  for (var i = 0; i < pixelCount; i++) {
    var angle = i / pixelCount * Math.PI * 2
    map.push([Math.cos(angle), Math.sin(angle)])
  }
  return map
}`,
  matrix: `function (pixelCount) {
  // A 2D matrix with zigzag (serpentine) wiring. width = pixels per row; rows are added
  // until pixelCount is used up.
  var width = 8
  var map = []
  for (var i = 0; i < pixelCount; i++) {
    var y = Math.floor(i / width)
    var x = i % width
    if (y % 2 == 1) x = width - 1 - x // every other row runs backwards
    map.push([x, y])
  }
  return map
}`,
  panels: `function (pixelCount) {
  // Four 8x8 matrix panels arranged in a 2x2 square, chained in reading order:
  // top left, top right, bottom left, bottom right. Each panel is wired row by row.
  var panelSize = 8
  var panelsAcross = 2
  var panelCount = 4
  var map = []
  for (var panel = 0; panel < panelCount; panel++) {
    var left = (panel % panelsAcross) * panelSize
    var top = Math.floor(panel / panelsAcross) * panelSize
    for (var row = 0; row < panelSize; row++) {
      for (var col = 0; col < panelSize; col++) {
        map.push([left + col, top + row])
      }
    }
  }
  return map
}`,
  cube: `function (pixelCount) {
  // A volumetric cube: 8x8 layers stacked along z, as many layers as pixelCount needs.
  // Rows zigzag within each layer, and every other layer runs its rows in reverse,
  // so the strip snakes continuously through the volume.
  var size = 8
  var map = []
  for (var i = 0; i < pixelCount; i++) {
    var z = Math.floor(i / (size * size))
    var j = i % (size * size)
    var row = Math.floor(j / size)
    var y = z % 2 == 0 ? row : size - 1 - row
    var x = j % size
    if (y % 2 == 1) x = size - 1 - x
    map.push([x, y, z])
  }
  return map
}`,
  walled: `function (pixelCount) {
  // A walled cube: five 8x8 panels on the outside of a cube (pixel positions 0..7 inside,
  // panels sit 0.75 outside it). First the back wall, then the left, bottom, right and top
  // walls, which wrap around the cube as one continuous band.
  var size = 8
  var out = size - 1 + 0.75 // far side
  var near = -0.75          // near side
  var map = []
  var a, b
  for (a = 0; a < size; a++) for (b = 0; b < size; b++) map.push([b, a, out])                 // back
  for (a = 0; a < size; a++) for (b = 0; b < size; b++) map.push([near, a, b])                // left
  for (a = 0; a < size; a++) for (b = 0; b < size; b++) map.push([a, out, b])                 // bottom
  for (a = size - 1; a >= 0; a--) for (b = 0; b < size; b++) map.push([out, a, b])            // right
  for (a = size - 1; a >= 0; a--) for (b = 0; b < size; b++) map.push([a, near, b])           // top
  return map
}`,
}

// The map editor is Ace too, like the device's Mapper (plain JavaScript, no Pixelblaze names).
export const mapEditor = createCodeEditor($('mapText'), { pixelblaze: false })
export const mapText = {
  get value(): string {
    return mapEditor.getValue()
  },
  set value(v: string) {
    mapEditor.setValue(v)
  },
}
export function refreshMapGutter(): void {
  mapEditor.resize()
}
export function setMapStatus(ok: boolean, text: string): void {
  const st = $('mapStatus')
  st.className = 'mapstatus ' + (ok ? 'ok' : 'err')
  st.textContent = text
}
/** Like the device: valid edits go live right away (preview and pattern); Save keeps them. */
export function applyMapLive(): void {
  const err = applyMapText(mapText.value)
  if (err) {
    setMapStatus(false, err)
    return
  }
  setMapStatus(true, rt.mapDirty ? 'Looks ok, pixel map is live! (not saved yet)' : 'Looks ok, pixel map is live!')
}
let mapTimer = 0
mapEditor.onChange(() => {
  rt.mapDirty = true
  clearTimeout(mapTimer)
  mapTimer = window.setTimeout(applyMapLive, 300)
})
mapEditor.onSave(() => saveMap())
// Sample shapes from PXLBLZ-IDE (ISC license; see THIRD_PARTY_NOTICES.md): surfaces, shells and
// volumes, each a plain mapper function. They join the picker under their own headings.
{
  const picker = $<HTMLSelectElement>('mapExample')
  const groups = new Map<string, HTMLOptGroupElement>()
  for (const m of stockMaps.maps) {
    const key = `pxlblz:${m.id}`
    MAP_EXAMPLES[key] = m.source
    let g = groups.get(m.group)
    if (!g) {
      g = document.createElement('optgroup')
      g.label = `${m.group} (from PXLBLZ-IDE)`
      groups.set(m.group, g)
      picker.append(g)
    }
    const o = document.createElement('option')
    o.value = key
    o.textContent = m.name
    g.append(o)
  }
}
$('loadMapExample').addEventListener('click', () => {
  mapText.value = MAP_EXAMPLES[$<HTMLSelectElement>('mapExample').value] ?? ''
  rt.mapDirty = true
  refreshMapGutter()
  applyMapLive()
})
export function saveMap(): void {
  const err = applyMapText(mapText.value)
  if (err) {
    setMapStatus(false, err)
    return
  }
  state.mapText = mapText.value
  rt.mapDirty = false
  save()
  restart() // patterns that size arrays from the map start fresh, as after a save on the device
  setMapStatus(true, 'Looks ok, pixel map is live!')
  renderAll()
}
$('saveMap').addEventListener('click', saveMap)
$<HTMLSelectElement>('mapMode').addEventListener('change', () => {
  state.mapMode = $<HTMLSelectElement>('mapMode').value as State['mapMode']
  emu.setMapMode(state.mapMode)
  save()
})
