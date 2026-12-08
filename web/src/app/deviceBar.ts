// The Pixelblaze chip in the top bar: shows which device is connected and what it is playing, and
// opens a small panel to find, connect, refresh or disconnect. Desktop app only.

import { type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'

function describe(d: DeviceInfo): string {
  return `${d.name} at ${d.address}: ${d.pixelCount} pixels, firmware ${d.firmware}`
}

/** What this app can do with it, in one line ('' for everything). */
export function whatWorks(d: DeviceInfo): string {
  if (d.supported) return ''
  if (d.error) return `It announced itself at ${d.address} but this app couldn't reach it (${d.error}).`
  if (d.level === 'basic')
    return `Firmware ${d.firmware}: its preview, patterns (play, edit, save, copy, delete), map, controls, settings and firmware update work here. A playlist, changing its WiFi and whole-device backups need firmware 3.5 or later (a Pixelblaze 3).`
  return `Firmware ${d.firmware}: this app can't connect to it (it needs firmware 2.0 or later). Use its own page at http://${d.address}.`
}

/** A device that gave itself a fallback address (169.254.x.x): it joined WiFi but the router gave it none. */
export const noRouterAddress = (address: string): boolean => address.startsWith('169.254.')

export function openDeviceMenu(): void {
  $('devMenu').hidden = false
  $('devChipBtn').setAttribute('aria-expanded', 'true')
  $<HTMLInputElement>('devAddress').focus()
}

export function setupDeviceBar(): void {
  const chip = $('devChip')
  const menu = $('devMenu')
  const btn = $('devChipBtn')
  const address = $<HTMLInputElement>('devAddress')
  address.value = connection.rememberedAddress()

  const close = () => {
    menu.hidden = true
    btn.setAttribute('aria-expanded', 'false')
  }
  btn.addEventListener('click', () => (menu.hidden ? openDeviceMenu() : close()))
  document.addEventListener('click', (e) => {
    if (!chip.contains(e.target as Node)) close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
  })

  const status = (text: string, kind: '' | 'ok' | 'err' = '') => {
    const s = $('devMenuState')
    s.textContent = text
    s.className = 'small ' + (kind || 'muted')
  }

  async function connect(addr: string): Promise<void> {
    status(`Connecting to ${addr}…`)
    const dev = await connection.connect(addr)
    if (dev) {
      address.value = dev.address
      close()
    }
  }

  $('devConnect').addEventListener('click', () => void connect(address.value))
  address.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void connect(address.value)
  })
  $('devDisconnect').addEventListener('click', () => {
    connection.disconnect()
    close()
  })
  $('devRefresh').addEventListener('click', () => void connection.refresh())
  $('devFind').addEventListener('click', async () => {
    const box = $('devFound')
    box.textContent = ''
    status('Looking for Pixelblazes on this network…')
    let found: DeviceInfo[]
    try {
      found = await api().device_find()
    } catch (e) {
      status(message(e), 'err')
      return
    }
    if (!found.length) {
      status("Didn't find any. Make sure this computer is on the same network, or type the address.", 'err')
      return
    }
    status(found.length === 1 ? 'Found one:' : `Found ${found.length}:`)
    for (const d of found) {
      const b = document.createElement('button')
      b.className = 'btn xs' + (d.supported ? '' : ' muted')
      b.type = 'button'
      const limit = d.supported
        ? ''
        : d.error
          ? ': not reachable'
          : d.level === 'basic'
            ? `, firmware ${d.firmware}: no playlist`
            : `, firmware ${d.firmware}: can't connect`
      b.textContent = `${d.name} (${d.address})${limit}`
      b.title = [describe(d), whatWorks(d)].filter(Boolean).join('\n')
      b.disabled = d.level === 'none'
      b.addEventListener('click', () => void connect(d.address))
      box.appendChild(b)
      if (noRouterAddress(d.address))
        box.appendChild(
          Object.assign(document.createElement('div'), {
            className: 'small warn',
            textContent: `${d.name} joined the WiFi but got no address from the router (${d.address}), so most devices can't reach it. Restart it (power off and on) to ask the router again.`,
          })
        )
      else if (!d.supported)
        box.appendChild(
          Object.assign(document.createElement('div'), { className: 'small muted', textContent: whatWorks(d) })
        )
    }
  })

  connection.onChange((dev) => {
    const err = connection.error()
    chip.classList.toggle('on', !!dev)
    chip.classList.toggle('warn', !!dev && (!connection.usable() || !!err)) // basic (firmware 2.x) is fine
    $('devChipText').textContent = dev
      ? `${dev.name}${dev.activeProgramName ? ` · ${dev.activeProgramName}` : ''}`
      : 'No Pixelblaze'
    btn.title = dev
      ? `${describe(dev)}${dev.activeProgramName ? `, playing "${dev.activeProgramName}"` : ''}${err ? `\nLast check failed: ${err}` : ''}`
      : 'Connect to a Pixelblaze'
    $('devDisconnect').hidden = !dev
    $('devRefresh').hidden = !dev
    if (dev && !dev.supported) status(`${describe(dev)}. ${whatWorks(dev)}`, dev.level === 'basic' ? '' : 'err')
    else if (dev) status(`Connected: ${describe(dev)}${err ? `. Last check failed: ${err}` : ''}`, err ? 'err' : 'ok')
    else status(err || 'Not connected.', err ? 'err' : '')
  })

  chip.hidden = false
  void connection.resume()
}
