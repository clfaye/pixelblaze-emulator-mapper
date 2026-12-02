// The Pixelblaze chip in the top bar: shows which device is connected and what it is playing, and
// opens a small panel to find, connect, refresh or disconnect. Desktop app only.

import { type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'

function describe(d: DeviceInfo): string {
  return `${d.name} at ${d.address}: ${d.pixelCount} pixels, firmware ${d.firmware}`
}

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
      b.textContent = `${d.name} (${d.address})${d.supported ? '' : `, firmware ${d.firmware}`}`
      b.title = describe(d)
      b.addEventListener('click', () => void connect(d.address))
      box.appendChild(b)
    }
  })

  connection.onChange((dev) => {
    const err = connection.error()
    chip.classList.toggle('on', !!dev)
    chip.classList.toggle('warn', !!dev && (!dev.supported || !!err))
    $('devChipText').textContent = dev
      ? `${dev.name}${dev.activeProgramName ? ` · ${dev.activeProgramName}` : ''}`
      : 'No Pixelblaze'
    btn.title = dev
      ? `${describe(dev)}${dev.activeProgramName ? `, playing "${dev.activeProgramName}"` : ''}${err ? `\nLast check failed: ${err}` : ''}`
      : 'Connect to a Pixelblaze'
    $('devDisconnect').hidden = !dev
    $('devRefresh').hidden = !dev
    if (dev && !dev.supported)
      status(`${describe(dev)}. Controlling it needs firmware 3.5 or later; you can still copy things by hand.`, 'err')
    else if (dev) status(`Connected: ${describe(dev)}${err ? `. Last check failed: ${err}` : ''}`, err ? 'err' : 'ok')
    else status(err || 'Not connected.', err ? 'err' : '')
  })

  chip.hidden = false
  void connection.resume()
}
