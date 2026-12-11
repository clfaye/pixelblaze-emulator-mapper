// The Pixelblaze steps inside "Map from videos": match pixel counts, play the scan pattern (compiled
// by the device's own compiler) and later switch back, and send the finished map. Uses the
// connection made in the top bar (deviceBar.ts).

import { reloadLiveMap } from './liveView.ts'
import { reloadDeviceMap } from './deviceMaps.ts'
import { type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { openDeviceMenu } from './deviceBar.ts'
import { $, esc } from './dom.ts'

export interface DeviceHooks {
  pixelCount(): number
  setPixelCount(n: number): void
  mapMode(): 'fill' | 'contain'
}

export interface DevicePanel {
  /** The connected device, if any. */
  device(): DeviceInfo | null
  /** Set the device's pixel count (after "Use N pixels"). */
  setDevicePixels(n: number): Promise<void>
  /** A map was built: offer to send it. */
  mapReady(points: number[][], text: string): void
}

/** Start and stop the scan pattern on the connected Pixelblaze, as the panel's buttons do (the AI connector's
 * start_scan / stop_scan). Each resolves with what the panel then says, or throws with the problem. */
export const deviceScan: {
  start(pixels?: number): Promise<string>
  stop(): Promise<string>
  playing(): boolean
} = {
  start: () => Promise.reject(new Error('The Map from videos page isn’t ready yet.')),
  stop: () => Promise.reject(new Error('The Map from videos page isn’t ready yet.')),
  playing: () => false,
}

export function setupDevicePanel(hooks: DeviceHooks): DevicePanel {
  let scanId: string | null = null // our scan pattern, while it plays
  let previous: { id: string; name: string } | null = null // what was playing before it
  let map: { points: number[][]; text: string } | null = null

  function render(): void {
    const dev = connection.device()
    const n = hooks.pixelCount()
    const usable = connection.usable() // the scan compiles with its own compiler and sends a map: 2.x too
    const status = $('devStatus')
    if (!dev) {
      status.textContent = 'Not connected. You can also do these steps by hand.'
      status.className = 'devstatus small muted'
    } else if (!usable) {
      status.textContent = `${dev.name} has firmware ${dev.firmware}; this app can't control it (it needs firmware 2.0 or later), so do these steps by hand.`
      status.className = 'devstatus small err'
    } else {
      status.textContent = `Connected to ${dev.name} (${dev.address}), ${dev.pixelCount} pixels.`
      status.className = 'devstatus small ok'
    }
    $('scanConnect').textContent = dev ? 'Change…' : 'Connect…'
    $('devScanRow').hidden = !usable
    $('devSendMap').hidden = !(usable && map)
    $<HTMLDetailsElement>('scanByHand').open = !!dev && !usable
    // Where the scan's pixel count comes from, and whether the Pixelblaze agrees.
    const from = `The scan pattern is set up for <b>${n}</b> pixels, this app's pixel count (Settings).`
    const note = $('scanCountNote')
    if (!dev) note.innerHTML = `${from} Set the Pixelblaze to the same number.`
    else if (dev.pixelCount === n) note.innerHTML = `${from} ${esc(dev.name)} is set to ${n} too.`
    else note.innerHTML = `${from} <span class="warn">${esc(dev.name)} is set to <b>${dev.pixelCount}</b>.</span>`
    $('devCountRow').hidden = !dev || dev.pixelCount === n
    if (dev && dev.pixelCount !== n) {
      $('devCountMsg').textContent = usable
        ? 'Use the same number for both?'
        : `Use ${dev.pixelCount} here, or set the Pixelblaze to ${n} by hand.`
      $('devUseTheirs').textContent = usable ? `Use ${dev.pixelCount} for both` : `Use ${dev.pixelCount} here`
      $('devSetTheirs').textContent = `Use ${n} for both`
      $('devSetTheirs').hidden = !usable
    }
    const stop = $<HTMLButtonElement>('devScanStop')
    stop.hidden = !scanId || !previous
    if (previous) stop.textContent = `Stop scan (back to "${previous.name}")`
  }

  async function startScan(): Promise<string> {
    const dev = connection.device()
    if (!dev) throw new Error('No Pixelblaze is connected.')
    const n = hooks.pixelCount()
    const msg = $('devScanMsg')
    const btn = $<HTMLButtonElement>('devScanStart')
    btn.disabled = true
    msg.classList.remove('err')
    try {
      msg.textContent = 'Compiling with the Pixelblaze’s compiler…'
      const [code, now] = await Promise.all([
        api()
          .scan_pattern(n)
          .then((src) => connection.compile(src)),
        api().device_info(dev.address),
      ])
      msg.textContent = 'Sending…'
      // Remember what was playing, unless it is our own scan from before.
      if (now.activeProgramId && now.activeProgramId !== scanId)
        previous = { id: now.activeProgramId, name: now.activeProgramName ?? 'the previous pattern' }
      scanId = await api().device_run(dev.address, code, `Mapper scan (${n} px)`)
      msg.textContent =
        now.pixelCount === n
          ? 'The scan pattern is playing. Film it now.'
          : `Playing, but the Pixelblaze is set to ${now.pixelCount} pixels and the scan to ${n}; match them first.`
      await connection.refresh()
      return msg.textContent
    } catch (e) {
      msg.textContent = message(e)
      msg.classList.add('err')
      throw e
    } finally {
      btn.disabled = false
      render()
    }
  }

  async function stopScan(): Promise<string> {
    const dev = connection.device()
    if (!dev) throw new Error('No Pixelblaze is connected.')
    if (!previous) throw new Error('No scan started from this app is playing, so there is nothing to go back to.')
    try {
      await api().device_play(dev.address, previous.id)
      const said = `Back to "${previous.name}".`
      $('devScanMsg').textContent = said
      scanId = null
      await connection.refresh()
      return said
    } catch (e) {
      $('devScanMsg').textContent = message(e)
      throw e
    } finally {
      render()
    }
  }

  deviceScan.start = (pixels?: number) => {
    if (pixels !== undefined) hooks.setPixelCount(pixels)
    return startScan()
  }
  deviceScan.stop = stopScan
  deviceScan.playing = () => !!scanId

  async function setDevicePixels(n: number): Promise<void> {
    const dev = connection.device()
    if (!dev || !dev.supported) return
    await api().device_set_pixels(dev.address, n)
    await connection.refresh()
  }

  async function sendMap(): Promise<void> {
    const dev = connection.device()
    if (!dev || !map) return
    const out = $('scanMapCopied')
    out.textContent = 'Sending the map…'
    try {
      const n = await api().device_send_map(dev.address, map.points, hooks.mapMode(), map.text)
      out.textContent = `The Pixelblaze now has this ${n}-pixel map (${hooks.mapMode() === 'contain' ? 'Contain' : 'Fill'}).`
      reloadLiveMap() // its preview and its mapper column use the new map
      reloadDeviceMap()
    } catch (e) {
      out.textContent = message(e)
    }
  }

  $('scanConnect').addEventListener('click', (e) => {
    e.stopPropagation()
    openDeviceMenu()
  })
  $('devScanStart').addEventListener('click', () => void startScan().catch(() => undefined)) // the panel says why
  $('devScanStop').addEventListener('click', () => void stopScan().catch(() => undefined))
  $('devUseTheirs').addEventListener('click', () => {
    const dev = connection.device()
    if (dev) hooks.setPixelCount(dev.pixelCount)
    render()
  })
  $('devSetTheirs').addEventListener('click', () => void setDevicePixels(hooks.pixelCount()))
  $('devSendMap').addEventListener('click', () => void sendMap())
  connection.onChange(() => render())
  window.setInterval(render, 1000) // the pixel count can change in Settings
  render()

  return {
    device: () => connection.device(),
    setDevicePixels,
    mapReady(points, text) {
      map = { points, text }
      render()
    },
  }
}
