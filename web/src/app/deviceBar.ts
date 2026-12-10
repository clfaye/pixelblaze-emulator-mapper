// The header menu's Pixelblazes (desktop app only): under "Work on", after the emulator, every Pixelblaze the app
// knows (the connected one, the last search's results, the ones used this session, the last one used), each with
// its firmware, what works and what's wrong (deviceList.ts). Clicking one connects if needed and switches the whole
// app to it; Find on this network refreshes the list (also on its own when the menu opens, at most once a minute);
// the address box connects to one the search doesn't find. Opening and closing the menu: header.ts.

import { type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { type DeviceRow, describeDevice, deviceRows } from './deviceList.ts'
import { $, el } from './dom.ts'
import { onTargetChange, setTarget, target } from './target.ts'

export { noRouterAddress } from './deviceList.ts'

const AUTO_SEARCH_MS = 60_000

// What the menu knows (module-wide, so the AI connector sees the same list and picks the same way).
let found: DeviceInfo[] = []
const seen = new Map<string, DeviceInfo>()
let searched = false
let picker: ((addr: string) => Promise<string>) | null = null

/** The menu's Pixelblaze rows, as the menu shows them (connected one first). */
export function knownPixelblazes(): DeviceRow[] {
  const dev = connection.device()
  return deviceRows({
    connected: dev,
    connectedError: connection.error() && dev ? connection.error() : '',
    found,
    seen: [...seen.values()],
    remembered: connection.rememberedAddress(),
    searched,
  })
}

/** Work on the Pixelblaze at ``addr``, as clicking its row in the menu does: connect if needed (disconnecting
 * another), then switch the app to it. Resolves to '' when it is picked, or what went wrong. */
export function pickPixelblaze(addr: string): Promise<string> {
  return picker ? picker(addr) : Promise.resolve('The Pixelblaze menu is not ready yet.')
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
  const rowsBox = $('devRows')
  const findBtn = $<HTMLButtonElement>('devFind')
  const address = $<HTMLInputElement>('devAddress')

  let searching = false
  let lastSearchAt = 0
  let connecting = ''
  let picks = 0 // connects started (a search's result line doesn't replace what a later connect said)
  let shownSig = ''

  const close = () => {
    menu.hidden = true
    btn.setAttribute('aria-expanded', 'false')
  }

  const status = (text: string, kind: '' | 'ok' | 'err' = '') => {
    const s = $('devMenuState')
    s.textContent = text
    s.className = 'small ' + (kind === 'err' ? 'warn' : kind || 'muted')
  }

  function render(): void {
    const dev = connection.device()
    const rows = knownPixelblazes()
    const picked = target() === 'pixelblaze' && connection.usable() ? dev?.address : ''
    const sig = JSON.stringify([rows, picked, connecting])
    if (sig === shownSig) return
    shownSig = sig
    rowsBox.replaceChildren(
      ...rows.map((r) => {
        const box = el('div', { cls: 'devrow' + (r.connected ? ' connected' : '') })
        const head = el('span', {})
        head.append(el('b', { textContent: r.name }), ' ', el('span', { cls: 'small muted', textContent: r.address }))
        if (r.connected) head.append(el('span', { cls: 'tag on', textContent: 'connected' }))
        const detail = el('span', {
          cls: 'small ' + (r.problem ? 'warn' : 'muted'),
          textContent: connecting === r.address ? 'Connecting…' : r.detail,
        })
        const parts: HTMLElement[] = [head, detail]
        if (r.warn) parts.push(el('span', { cls: 'small warn', textContent: r.warn }))
        let item: HTMLElement
        if (r.usable) {
          const b = el('button', { cls: 'target', type: 'button' })
          b.setAttribute('role', 'radio')
          b.setAttribute('aria-checked', String(r.address === picked))
          b.title = r.connected ? r.title : `${r.title}\nClick to connect and work on it.`
          b.addEventListener('click', () => void pick(r.address))
          item = b
        } else {
          item = el('div', { cls: 'target unusable' })
          item.setAttribute('role', 'radio')
          item.setAttribute('aria-disabled', 'true')
          item.setAttribute('aria-checked', 'false')
          item.title = r.title
        }
        item.append(...parts)
        box.append(item)
        if (r.connected) {
          const disc = el('button', { cls: 'btn xs devrow-disc', type: 'button', textContent: 'Disconnect' })
          disc.title = 'Stop talking to this Pixelblaze and work on the emulator. It keeps playing what it plays.'
          disc.addEventListener('click', (e) => {
            e.stopPropagation()
            connection.disconnect()
          })
          box.append(disc)
        }
        return box
      })
    )
  }

  /** Work on the Pixelblaze at ``addr``: connect if needed (disconnecting another), then switch the app to it.
   * Resolves to '' when picked, or what went wrong (also shown in the menu). */
  async function pick(addr: string): Promise<string> {
    addr = addr.trim()
    if (!addr) return 'No address given.'
    if (connecting) return `Still connecting to ${connecting}; try again in a moment.`
    const dev = connection.device()
    if (dev?.address === addr && connection.usable()) {
      setTarget('pixelblaze')
      close()
      return ''
    }
    connecting = addr
    picks++
    status(`Connecting to ${addr}…`)
    render()
    const got = await connection.connect(addr)
    connecting = ''
    let error = ''
    if (got && connection.usable()) {
      setTarget('pixelblaze') // a deliberate pick switches, even to the unit that was connected before
      address.value = ''
      status('')
      close()
    } else {
      error = got
        ? `${describeDevice(got)}: this app can't work with it.`
        : connection.connectError() || `Couldn't reach ${addr}.`
      status(error, 'err')
    }
    render()
    return error
  }
  picker = pick

  async function search(): Promise<void> {
    if (searching) return
    searching = true
    lastSearchAt = Date.now()
    const picksBefore = picks
    findBtn.disabled = true
    status('Looking for Pixelblazes on this network…')
    try {
      found = await api().device_find()
      searched = true
      if (picks === picksBefore)
        status(
          found.length
            ? `Found ${found.length === 1 ? 'one' : found.length}.`
            : "Didn't find any. Make sure this computer is on the same network, or type the address.",
          found.length ? '' : 'err'
        )
    } catch (e) {
      status(message(e), 'err')
    } finally {
      searching = false
      findBtn.disabled = false
      render()
    }
  }

  findBtn.addEventListener('click', () => void search())
  $('devConnect').addEventListener('click', () => void pick(address.value))
  address.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void pick(address.value)
  })
  // Opening the menu refreshes the list if no search ran in the last minute (header.ts opens it: look once it has).
  btn.addEventListener('click', () =>
    window.setTimeout(() => {
      if (!menu.hidden && Date.now() - lastSearchAt > AUTO_SEARCH_MS) void search()
    })
  )

  connection.onChange((dev) => {
    const err = connection.error()
    if (dev && dev.level !== 'none') seen.set(dev.address, dev)
    chip.classList.toggle('on', !!dev)
    chip.classList.toggle('warn', !!dev && (!connection.usable() || !!err)) // basic (firmware 2.x) is fine
    btn.title = dev
      ? `${describeDevice(dev)}${dev.activeProgramName ? `, playing "${dev.activeProgramName}"` : ''}${err ? `\nLast check failed: ${err}` : ''}`
      : 'Work on the emulator, or connect to a Pixelblaze'
    if (!dev && err && !connecting) status(err, 'err')
    render()
  })
  onTargetChange(render)

  $('devConnectBox').hidden = false
  render()
  void connection.resume()
}
