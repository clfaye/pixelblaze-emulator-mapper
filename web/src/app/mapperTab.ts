// Mapper tab: map examples, the map editor, Fill / Contain.

import { $ } from './dom.ts'
import { createCodeEditor } from './codeEditor.ts'
import { restart } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { applyMapText, emu, rt } from './runtime.ts'
import { type State, save, state } from './state.ts'
import stockMaps from './stockMaps.json'
import { onDevice } from './target.ts'

// The five examples firmware 4's Mapper offers, as its page has them (ElectroMage's code; they run as plain,
// non-strict JavaScript, like on the device).
export const MAP_EXAMPLES: Record<string, string> = {
  // Ring
  ring: `function (pixelCount) {
  var map = [];
  for (i = 0; i < pixelCount; i++) {
    c = i / pixelCount * Math.PI * 2
    map.push([Math.cos(c), Math.sin(c)])
  }
  return map
}`,
  // Matrix
  matrix: `function (pixelCount) {
  width = 8
  var map = []
  for (i = 0; i < pixelCount; i++) {
    y = Math.floor(i / width)
    x = i % width
    x = y % 2 == 1 ? width - 1 - x : x //zigzag
    map.push([x, y])
  }
  return map
}`,
  // Multiple Panel Matrix
  panels: `function (pixelCount) {
  //set zigzag to true if every other LED row travels in reverse
  //if they are all straight across, set it to false
  zigzag = false

  //rotate a point (x, y), along a center (cx, cy), by an angle in degrees
  function rotate(cx, cy, x, y, angle) {
    var radians = (Math.PI / 180) * angle,
        cos = Math.cos(radians),
        sin = Math.sin(radians),
        nx = (cos * (x - cx)) + (sin * (y - cy)) + cx,
        ny = (cos * (y - cy)) - (sin * (x - cx)) + cy;
    return [nx, ny];
  }

  //create a set of coordinates for a matrix panel
  //sized (w, h), rotated by an angle, and offset by (sx, sy)
  function panel(w, h, sx, sy, angle) {
    var x, x2, y, p, map = []
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        //for zigzag, flip direction every other row
        if (zigzag && y % 2 == 1)
          x2 = w - 1 - x
        else
          x2 = x
        p = rotate((w-1)/2, (h-1)/2, x2, y, angle);
        p[0] += sx
        p[1] += sy
        map.push(p)
      }
    }
    return map;
  }

  //assemble one or more panels
  var map = [];

  map = map.concat(panel(8, 8, 0, 0, 0))
  map = map.concat(panel(8, 8, 8, 0, 0))
  map = map.concat(panel(8, 8, 0, 8, 0))
  map = map.concat(panel(8, 8, 8, 8, 0))

  return map
}`,
  // Volumetric Cube
  cube: `function (pixelCount) {
  width = 8
  var map = []
  for (i = 0; i < pixelCount; i++) {
    z = Math.floor(i / (width * width))
    y = Math.floor(i / width) % width
    x = i % width
    y = z % 2 == 1 ? width - 1 - y : y //zigzag
    x = y % 2 == 1 ? width - 1 - x : x //zigzag
    map.push([x, y, z])
  }
  return map
}`,
  // Walled Cube
  walled: `function (pixelCount) {
  width = 8
  //generate a 2d matrix in 3d space
  //targets is an array of source coordinates 0 = fixed, 1 = row, 2 = column
  //e.g. [1,2,0] will generate rows = x, cols = y, and z is fixed (at zero)
  //sign indicates direction so -2 is columns in reverse order
  //offsets lets you translate the coordinates by some offset
  function side(targets, offsets) {
    var matrix = [], coords, row, col
    for (i = 0; i < width * width; i++) {
      row = Math.floor(i / width)
      col = i % width
      // col = row % 2 == 1 ? width - 1 - col : col //zigzag
      coords = [0, row, col]
      matrix.push(targets.map(function (target, index) {
        var coord = coords[Math.abs(target)]
        if (target < 0)
          coord = width - 1 - coord
        return coord + offsets[index]
      }))
    }
    return matrix
  }

  var map = []
  var gap = .75
  map = map.concat(side([2, 1, 0], [0, 0, width - 1 + gap]))
  map = map.concat(side([0, 1, 2], [-gap, 0, 0]))
  map = map.concat(side([1, 0, 2], [0, width - 1 + gap, 0]))
  map = map.concat(side([0, -1, 2], [width - 1 + gap, 0, 0]))
  map = map.concat(side([-1, 0, 2], [0, -gap, 0]))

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
/** The status band over the map editor (firmware 4's: blue while live, red for a problem, green once saved). */
export function setMapStatus(ok: boolean, text: string, tone: 'live' | 'saved' | 'muted' = 'live'): void {
  const st = $('mapStatus')
  st.className = 'status mapstatus ' + (ok ? (tone === 'live' ? 'ok' : tone) : 'err')
  st.textContent = text
}
/** "700 pixels mapped and live.", as the device says it. */
export function mapLiveText(): string {
  const n = rt.map?.length ?? 0
  return n ? `${n.toLocaleString()} pixels mapped and live.` : 'No map. Enter one below, or load an example.'
}
/** Like the device: valid edits go live right away (preview and pattern); Save keeps them. */
export function applyMapLive(): void {
  const err = applyMapText(mapText.value)
  if (err) {
    setMapStatus(false, err)
    return
  }
  setMapStatus(true, mapLiveText(), rt.map?.length ? 'live' : 'muted')
}
/** Where a map made elsewhere on the tab (an example, a pasted table) goes when the target is the Pixelblaze: its
 * map editor (deviceMaps.ts sets this). */
export const deviceMapSink: { put: ((text: string) => void) | null } = { put: null }

/** Put map source into the target's map editor: the emulator's (live at once, kept by Save) or the Pixelblaze's. */
export function putMapSource(text: string): void {
  if (onDevice() && deviceMapSink.put) {
    deviceMapSink.put(text)
    return
  }
  mapText.value = text
  rt.mapDirty = true
  refreshMapGutter()
  applyMapLive()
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
  const source = MAP_EXAMPLES[$<HTMLSelectElement>('mapExample').value]
  if (source) putMapSource(source)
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
  setMapStatus(true, 'Saved. This map is what the emulator will start up with.', 'saved')
  renderAll()
}
$('saveMap').addEventListener('click', saveMap)
$<HTMLSelectElement>('mapMode').addEventListener('change', () => {
  state.mapMode = $<HTMLSelectElement>('mapMode').value as State['mapMode']
  emu.setMapMode(state.mapMode)
  save()
})
