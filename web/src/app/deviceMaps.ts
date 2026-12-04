// Mapper tab, desktop app: get the connected Pixelblaze's map into the editor, or send this app's
// map to it, and show what map the Pixelblaze has.

import { reloadLiveMap } from './liveView.ts'
import { startupReached, startupUntil } from './deviceStartup.ts'
import { api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { loadMapText, mapXferSay } from './mapFiles.ts'
import { mapText } from './mapperTab.ts'
import { rt } from './runtime.ts'
import { state } from './state.ts'

async function showDeviceMap(): Promise<void> {
  const dev = connection.device()
  const line = $('mapDevState')
  if (!dev || !dev.supported) {
    line.textContent = ''
    return
  }
  line.textContent = `${dev.name}'s map is read after its pattern previews…`
  await startupUntil('map', dev.address) // one thing at a time after connecting (deviceStartup.ts)
  if (connection.device()?.address !== dev.address) return
  try {
    const m = await api().device_map(dev.address)
    startupReached('map', dev.address)
    line.textContent = m.count
      ? `${dev.name} has a ${m.count}-point ${m.dims}D map (${m.fit === 'contain' ? 'Contain' : 'Fill'}).`
      : `${dev.name} has no map.`
  } catch (e) {
    startupReached('map', dev.address) // the live view keeps trying; the next step goes ahead
    line.textContent = `Couldn't read ${dev.name}'s map: ${message(e)}`
  }
}

function setMode(fit: 'fill' | 'contain'): void {
  const sel = $<HTMLSelectElement>('mapMode')
  if (sel.value === fit) return
  sel.value = fit
  sel.dispatchEvent(new Event('change'))
}

async function getFromDevice(): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  mapXferSay(`Reading ${dev.name}'s map…`)
  try {
    const m = await api().device_map(dev.address)
    if (!m.count && !m.text) {
      mapXferSay(`${dev.name} has no map.`, 'err')
      return
    }
    // The text is what the Pixelblaze's Mapper shows; without it, use its stored points (0..1).
    const text =
      m.text ||
      '[\n' +
        m.points
          .map((p) => '  [' + p.map((v) => (Math.round(v * 10000) / 10000).toString()).join(', ') + ']')
          .join(',\n') +
        '\n]'
    loadMapText(text)
    setMode(m.fit)
    const note =
      dev.pixelCount !== state.settings.pixelCount
        ? ` It is set up for ${dev.pixelCount} pixels; this app uses ${state.settings.pixelCount}.`
        : ''
    mapXferSay(
      `Loaded ${dev.name}'s map (${m.count} points, ${m.fit === 'contain' ? 'Contain' : 'Fill'}). Click Save to keep it.${note}`,
      'ok'
    )
  } catch (e) {
    mapXferSay(message(e), 'err')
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
    void showDeviceMap()
    reloadLiveMap() // a preview showing the Pixelblaze uses its new map
  } catch (e) {
    mapXferSay(message(e), 'err')
  }
}

export function setupDeviceMaps(): void {
  $('mapFromDev').addEventListener('click', () => void getFromDevice())
  $('mapToDev').addEventListener('click', () => void sendToDevice())
  let shownFor = ''
  connection.onChange((dev) => {
    $('mapDevBox').hidden = !connection.usable()
    const key = dev ? dev.address : ''
    if (key !== shownFor) {
      shownFor = key
      void showDeviceMap()
    }
  })
}
