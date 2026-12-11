// Mapper tab, desktop app: the picked Pixelblaze's map in its own editor (Save to Pixelblaze, Send to emulator),
// shown while a Pixelblaze is picked in the header menu, and the emulator mapper's Send to Pixelblaze.

import { reloadLiveMap } from './liveView.ts'
import { startupReached, startupUntil } from './deviceStartup.ts'
import { api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { loadMapText, mapXferSay } from './mapFiles.ts'
import { deviceMapSink, mapText, saveMap } from './mapperTab.ts'
import { createCodeEditor } from './codeEditor.ts'
import { parseMap } from './layouts.ts'
import { rt } from './runtime.ts'
import { state } from './state.ts'

// -- The Pixelblaze pixel mapper (middle column): its map in its own editor -----------------------------

export const pbMapEditor = createCodeEditor($('pbMapText'), { pixelblaze: false })
let pbLoadedFor = ''
let pbDirty = false

let summary: { count: number; dims: number } = { count: 0, dims: 0 }
/** The Pixelblaze's map as last read or saved (the Mapper's "700 pixels mapped in 3D"). */
export const deviceMapSummary = (): { count: number; dims: number } => summary
/** The Pixelblaze's map editor has changes not saved on it. */
export const deviceMapDirty = (): boolean => pbDirty

function pbStatus(ok: boolean, text: string, tone: 'ok' | 'saved' | 'muted' = 'ok'): void {
  const st = $('pbMapStatus')
  st.className = 'status mapstatus ' + (ok ? (text ? tone : 'muted') : 'err')
  st.textContent = text
}

/** The text of a device map: what its Mapper shows (a JSON array laid out one point per line, as the emulator's
 * mapper shows one), or its stored points (0..1) when it has no text. */
function mapTextOf(m: { text: string; points: number[][] }): string {
  const lines = (pts: number[][], round: (v: number) => number) =>
    '[\n' + pts.map((p) => '  [' + p.map((v) => String(round(v))).join(', ') + ']').join(',\n') + '\n]'
  if (!m.text) return lines(m.points, (v) => Math.round(v * 10000) / 10000)
  try {
    const pts: unknown = JSON.parse(m.text)
    if (Array.isArray(pts) && pts.every((p) => Array.isArray(p) && p.every((v) => typeof v === 'number')))
      return lines(pts as number[][], (v) => v)
  } catch {
    /* a map function: keep it as written */
  }
  return m.text
}

/** Check the Pixelblaze editor's map; returns its points, or null (and says why). */
function pbPoints(): number[][] | null {
  const dev = connection.device()
  if (!dev) return null
  const text = pbMapEditor.getValue().trim()
  if (!text) {
    pbStatus(false, 'Empty: type or paste a map, or Send to Pixelblaze from the emulator’s mapper.')
    return null
  }
  try {
    const pts = parseMap(text, dev.pixelCount)
    const dims = pts.some((p) => p.length >= 3) ? 3 : 2
    pbStatus(
      true,
      `${pts.length.toLocaleString()} pixels mapped in ${dims}D${pbDirty ? ': not saved on the Pixelblaze yet' : ''}.`
    )
    return pts
  } catch (e) {
    pbStatus(false, message(e))
    return null
  }
}

/** Read the Pixelblaze's map into its editor (after its pattern previews, one thing at a time). */
async function loadDeviceMap(force = false): Promise<void> {
  const dev = connection.device()
  const line = $('mapDevState')
  if (!dev || !connection.usable()) {
    line.textContent = ''
    return
  }
  if (pbDirty && !force) return // don't throw away edits
  line.textContent = `${dev.name}'s map is read after its pattern previews…`
  await startupUntil('map', dev.address) // one thing at a time after connecting (deviceStartup.ts)
  if (connection.device()?.address !== dev.address) return
  try {
    const m = await api().device_map(dev.address)
    startupReached('map', dev.address)
    pbLoadedFor = dev.address
    summary = { count: m.count, dims: m.dims }
    line.textContent = m.count
      ? `${dev.name} has a ${m.count}-point ${m.dims}D map (${m.fit === 'contain' ? 'Contain' : 'Fill'}).`
      : `${dev.name} has no map.`
    pbMapEditor.setValue(m.count || m.text ? mapTextOf(m) : '')
    $<HTMLSelectElement>('pbMapMode').value = m.fit
    pbDirty = false
    if (m.count || m.text) pbPoints()
    else pbStatus(true, '')
  } catch (e) {
    startupReached('map', dev.address) // the live view keeps trying; the next step goes ahead
    line.textContent = `Couldn't read ${dev.name}'s map: ${message(e)}`
  }
}

/** Read the Pixelblaze's map again (after a map was sent to it from elsewhere). */
export function reloadDeviceMap(): void {
  pbDirty = false
  void loadDeviceMap(true)
}

function setMode(fit: 'fill' | 'contain'): void {
  const sel = $<HTMLSelectElement>('mapMode')
  if (sel.value === fit) return
  sel.value = fit
  sel.dispatchEvent(new Event('change'))
}

/** Pixelblaze pixel mapper → emulator: its map (as in its editor) becomes the emulator's, saved. */
function sendToEmulator(): void {
  const dev = connection.device()
  if (!dev) return
  if (!pbPoints()) {
    mapXferSay('The Pixelblaze’s map has a problem (see under it); nothing sent.', 'err')
    return
  }
  loadMapText(pbMapEditor.getValue())
  setMode($<HTMLSelectElement>('pbMapMode').value as 'fill' | 'contain')
  saveMap()
  const note =
    dev.pixelCount !== state.settings.pixelCount
      ? ` It is set up for ${dev.pixelCount} pixels; the emulator uses ${state.settings.pixelCount}.`
      : ''
  mapXferSay(`The emulator now has ${dev.name}'s map.${note}`, 'ok')
}

/** Save the Pixelblaze editor's map on the Pixelblaze. */
async function saveOnDevice(): Promise<void> {
  const dev = connection.device()
  const points = pbPoints()
  if (!dev || !points) return
  const fit = $<HTMLSelectElement>('pbMapMode').value as 'fill' | 'contain'
  try {
    pbStatus(true, `Saving the map on ${dev.name}…`)
    const n = await api().device_send_map(dev.address, points, fit, pbMapEditor.getValue())
    pbDirty = false
    summary = { count: n, dims: points.some((p) => p.length >= 3) ? 3 : 2 }
    pbStatus(
      true,
      `Saved: ${dev.name} now has this ${n}-point map (${fit === 'contain' ? 'Contain' : 'Fill'}).`,
      'saved'
    )
    await connection.refresh()
    reloadLiveMap() // the Pixelblaze preview uses its new map
    void loadDeviceMap(true)
  } catch (e) {
    pbStatus(false, message(e))
  }
}

async function sendToDevice(fixCount = false): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  const points = rt.map
  if (!points || !points.length) {
    mapXferSay('There is no valid map to send. Open, type or build one first.', 'err')
    return
  }
  if (points.length !== dev.pixelCount && !fixCount) {
    // The Pixelblaze ignores a map whose size doesn't match its pixel count.
    const msg = $('mapXferMsg')
    msg.className = 'small err'
    msg.textContent = `The map has ${points.length} points but ${dev.name} is set to ${dev.pixelCount} pixels, and it ignores maps that don't match. `
    const b = document.createElement('button')
    b.className = 'btn xs primary'
    b.type = 'button'
    b.textContent = `Set it to ${points.length} pixels and send`
    b.addEventListener('click', () => void sendToDevice(true))
    msg.append(b)
    return
  }
  try {
    if (fixCount) {
      mapXferSay(`Setting ${dev.name} to ${points.length} pixels…`)
      await api().device_set_pixels(dev.address, points.length)
    }
    mapXferSay(`Sending the map to ${dev.name}…`)
    const n = await api().device_send_map(dev.address, points, state.mapMode, mapText.value)
    mapXferSay(`${dev.name} now has this ${n}-point map (${state.mapMode === 'contain' ? 'Contain' : 'Fill'}).`, 'ok')
    await connection.refresh()
    reloadDeviceMap()
    reloadLiveMap() // the Pixelblaze preview uses its new map
  } catch (e) {
    mapXferSay(message(e), 'err')
  }
}

export function setupDeviceMaps(): void {
  // Examples and pasted tables (Layout, Coordinates) go into this editor while the Pixelblaze is the target.
  deviceMapSink.put = (text) => {
    pbMapEditor.setValue(text)
    pbDirty = true
    pbMapEditor.resize()
    pbPoints()
  }
  $('mapFromDev').addEventListener('click', () => sendToEmulator())
  $('mapToDev').addEventListener('click', () => void sendToDevice())
  $('pbMapSave').addEventListener('click', () => void saveOnDevice())
  $('pbMapRefresh').addEventListener('click', () => reloadDeviceMap())
  let checkTimer = 0
  pbMapEditor.onChange(() => {
    pbDirty = true
    clearTimeout(checkTimer)
    checkTimer = window.setTimeout(() => void pbPoints(), 300)
  })
  pbMapEditor.onSave(() => void saveOnDevice())
  $('pbMapMode').addEventListener('change', () => {
    pbDirty = true
    pbPoints()
  })
  connection.onChange((dev) => {
    const usable = connection.usable() // firmware 2.x too (its older map format, always Fill)
    $('mapDevBox').hidden = !usable
    $('pbMapBox').hidden = !usable
    $('pbMapOff').hidden = usable
    // Firmware 2.x has no Contain: its maps always fill each axis.
    const fitSel = $<HTMLSelectElement>('pbMapMode')
    fitSel.disabled = usable && !connection.full()
    fitSel.title = fitSel.disabled ? `Firmware ${dev?.firmware ?? ''} always stretches each axis (Fill)` : ''
    if (fitSel.disabled) fitSel.value = 'fill'
    const key = dev && usable ? dev.address : ''
    if (key !== pbLoadedFor && key) {
      pbDirty = false
      void loadDeviceMap(true)
    }
    if (!key) pbLoadedFor = ''
  })
}
