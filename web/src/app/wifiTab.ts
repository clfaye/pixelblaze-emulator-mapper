// WiFi tab, laid out as firmware 4's: one centred column with the client network and MAC, a Mode menu (join a
// network, make its own, or restart in setup mode), the networks in range, the network name, a password with
// Show/Hide, "Enable discovery service", a note that saving reconfigures its WiFi, and Save. It belongs to the
// connected Pixelblaze; with the Emulator target it says so. Device safety: nothing is sent until the user presses
// Save here and confirms; picking a mode or a network only fills in the form. The password goes to the Pixelblaze
// only (and, if asked, to Windows Credential Manager); it is never logged or kept by the page.

import { type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import { type WifiMode, wifiProblem } from './deviceOptions.ts'
import { confirmInline } from './confirmInline.ts'
import { deviceSettingValue } from './deviceSettings.ts'
import { onDevice, onTargetChange } from './target.ts'
import { hint } from './v4sections.ts'

const MODES: [WifiMode, string][] = [
  ['CLIENT', 'Client: join an existing network'],
  ['AP', 'Access point: create a stand-alone network'],
  ['SETUP', 'Restart in setup mode'],
]
const NAME_HINT: Record<'CLIENT' | 'AP', string> = {
  CLIENT:
    'The network to join. It has to be in range and support 2.4GHz. 5GHz-only networks cannot be seen by ' +
    'Pixelblaze at all. If yours is not on the list, refresh the scan.',
  AP:
    'The name of the network Pixelblaze will create. This mode can be used without any dependency on a network and ' +
    'is good for setups on the move.',
}
/** What happens when it's sent: asked before sending (the Pixelblaze leaves this network). */
const CONFIRM: Record<WifiMode, string> = {
  AP: 'It leaves this network now, and this app loses it until you join its network (usually at 192.168.4.1). To come back, set it to join a network from there, or hold its button a few seconds for setup mode.',
  CLIENT: 'It restarts and gets a new address on that network; with a wrong name or password it ends up in setup mode.',
  SETUP: 'It forgets its WiFi, leaves this network now and has to be set up again from its setup network.',
}

const HOME_KEY = 'pbmapper:homeWifi'
const rememberHome = (ssid: string) => {
  try {
    localStorage.setItem(HOME_KEY, ssid)
  } catch {
    /* storage blocked */
  }
}
const homeNetwork = (): string => {
  try {
    return localStorage.getItem(HOME_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Shown after the Pixelblaze was sent off this network (until another one connects). */
let goneNote = ''
let shownFor = ''

/** Signal bars for a strength in dBm, as a percentage like the device page's. */
const signal = (rssi: number): number => Math.max(0, Math.min(100, 2 * (rssi + 100)))
function bars(rssi: number): HTMLElement {
  const pct = signal(rssi)
  const box = el('span', { cls: 'wifibars', title: `${rssi} dBm, signal ${pct}%` })
  for (let k = 1; k <= 4; k++) box.append(el('i', { cls: pct >= k * 25 - 10 ? 'on' : '' }))
  return box
}

function networksInRange(dev: DeviceInfo, onPick: (ssid: string) => void): HTMLElement {
  const list = el('ul')
  const note = el('p', { cls: 'v4hint', textContent: 'Refresh to scan for networks, or type a name below.' })
  const refresh = el('button', { cls: 'btn ghost xs', type: 'button', textContent: '⟳ Refresh' })
  refresh.title = 'The Pixelblaze lists the networks it can see (2.4 GHz only), strongest first'
  refresh.addEventListener('click', () => {
    refresh.disabled = true
    list.textContent = ''
    note.textContent = 'Scanning…'
    note.hidden = false
    void api()
      .device_wifi_scan(dev.address)
      .then((nets) => {
        const best = new Map<string, (typeof nets)[number]>()
        for (const n of nets) if (n.ssid && (best.get(n.ssid)?.rssi ?? -999) < n.rssi) best.set(n.ssid, n)
        const sorted = [...best.values()].sort((a, b) => b.rssi - a.rssi)
        note.textContent = 'No networks found. Refresh to scan again, or type a name below.'
        note.hidden = sorted.length > 0
        for (const n of sorted) {
          const b = el('button', { type: 'button' }, bars(n.rssi), el('span', { cls: 'ssid', textContent: n.ssid }))
          if (n.secure) b.append(el('span', { cls: 'muted', textContent: '🔒' }))
          b.addEventListener('click', () => onPick(n.ssid))
          list.append(el('li', {}, b))
        }
      })
      .catch((e) => (note.textContent = `Couldn't scan: ${message(e)}`))
      .finally(() => (refresh.disabled = false))
  })
  return el(
    'section',
    { cls: 'wifinets' },
    el('header', {}, el('h5', { textContent: 'Networks in range' }), refresh),
    list,
    note
  )
}

function form(dev: DeviceInfo, ssidNow: string): HTMLElement {
  const box = el('form', { cls: 'v4form', autocomplete: 'off' })
  const mode = el('select', { id: 'wifi-mode' })
  for (const [v, t] of MODES) mode.append(el('option', { value: v, textContent: t }))
  const modeHint = hint('')
  const ssid = el('input', { id: 'wifi-ssid', type: 'text', maxLength: 32, spellcheck: false })
  const ssidHint = hint('')
  const pass = el('input', { id: 'wifi-passphrase', type: 'password', autocomplete: 'new-password', spellcheck: false })
  const show = el('button', { cls: 'btn', type: 'button', textContent: 'Show' })
  show.setAttribute('aria-pressed', 'false')
  show.addEventListener('click', () => {
    const on = pass.type === 'password'
    pass.type = on ? 'text' : 'password'
    show.textContent = on ? 'Hide' : 'Show'
    show.setAttribute('aria-pressed', String(on))
  })
  const passHint = hint('At least 8 characters, or empty for an open network.')
  const remember = el('input', { type: 'checkbox' })
  const savedNote = el('span', { cls: 'small muted' })
  const discover = el('input', { type: 'checkbox', checked: deviceSettingValue('discoveryEnable') !== false })
  const statusLine = hint("Saving reconfigures Pixelblaze's WiFi, so you may need to reconnect to reach it afterward.")
  const save = el('button', { cls: 'btn primary', type: 'submit', textContent: 'Save' })
  const ask = el('div')
  let useSaved = false

  const nets = networksInRange(dev, (name) => {
    ssid.value = name
    checkSaved()
    pass.focus()
  })
  const nameField = el(
    'div',
    { cls: 'v4field' },
    el('label', { htmlFor: 'wifi-ssid', textContent: 'Network name' }),
    ssid,
    ssidHint
  )
  const passField = el(
    'div',
    { cls: 'v4field' },
    el('label', { htmlFor: 'wifi-passphrase', textContent: 'Password' }),
    el('div', { cls: 'v4join' }, pass, show),
    passHint
  )
  const rememberField = el(
    'div',
    { cls: 'v4field' },
    el('label', { cls: 'v4check' }, remember, ' Remember the password on this PC (Windows Credential Manager)'),
    savedNote
  )
  const discoverField = el(
    'div',
    { cls: 'v4field' },
    el('label', { cls: 'v4check' }, discover, ' Enable discovery service'),
    hint('This makes it much easier to find your Pixelblaze on your network later, via discover.electromage.com')
  )
  box.append(
    el('div', { cls: 'v4field' }, el('label', { htmlFor: 'wifi-mode', textContent: 'Mode' }), mode, modeHint),
    nets,
    nameField,
    passField,
    rememberField,
    discoverField,
    el('div', { cls: 'v4field' }, statusLine, el('div', { cls: 'v4btns' }, save), ask)
  )

  /** Whether a password is remembered on this PC for the typed name (the password itself stays in Python). */
  function checkSaved(): void {
    if (mode.value !== 'CLIENT') return
    const name = ssid.value
    void api()
      .wifi_saved(name)
      .then((r) => {
        if (name !== ssid.value) return
        remember.disabled = !r.available
        useSaved = r.saved
        pass.placeholder = r.saved ? 'Saved on this PC (or type a new one)' : ''
        savedNote.textContent = r.saved ? 'A password for this network is saved on this PC.' : ''
        check()
      })
      .catch(() => undefined)
  }
  function check(): void {
    const m = mode.value as WifiMode
    const problem = wifiProblem(m, ssid.value, pass.value || (useSaved ? 'x'.repeat(8) : ''))
    passHint.classList.toggle('err', pass.value.length > 0 && pass.value.length < 8)
    save.disabled = !!problem
    save.title = problem
  }
  function showMode(): void {
    const m = mode.value as WifiMode
    nets.hidden = rememberField.hidden = discoverField.hidden = m !== 'CLIENT'
    nameField.hidden = passField.hidden = m === 'SETUP'
    modeHint.hidden = m !== 'SETUP'
    modeHint.textContent =
      'Pixelblaze restarts and creates an unprotected network called Pixelblaze_XXXXXX, which anyone can connect ' +
      'to in order to set up WiFi. This is how to hand a Pixelblaze to someone else ' +
      "without handing over your network's password."
    if (m !== 'SETUP') ssidHint.textContent = NAME_HINT[m]
    pass.value = ''
    useSaved = false
    pass.placeholder = ''
    savedNote.textContent = ''
    ssid.value = m === 'AP' ? (dev.name || 'Pixelblaze').slice(0, 32) : homeNetwork() || ssidNow
    check()
    checkSaved()
  }
  mode.addEventListener('change', showMode)
  for (const e of [ssid, pass]) e.addEventListener('input', check)
  ssid.addEventListener('change', checkSaved)
  box.addEventListener('submit', async (e) => {
    e.preventDefault()
    const m = mode.value as WifiMode
    if (save.disabled) return
    if (!(await confirmInline(ask, `${dev.name}: ${CONFIRM[m]}`, 'Save and switch'))) return
    save.disabled = true
    if (ssidNow) rememberHome(ssidNow) // so joining a network can offer it later
    statusLine.textContent = 'Saving…'
    try {
      await api().device_wifi(
        dev.address,
        m,
        m === 'SETUP' ? '' : ssid.value,
        m === 'SETUP' ? '' : pass.value,
        m === 'CLIENT' && remember.checked,
        m === 'CLIENT' && !pass.value && useSaved,
        m !== 'CLIENT' || discover.checked
      )
      pass.value = ''
      goneNote =
        m === 'AP'
          ? `Saved. Connect to the new network ${dev.name} has created, "${ssid.value}", then reach it at 192.168.4.1 from the header.`
          : m === 'CLIENT'
            ? `Saved. ${dev.name} has left this network to join "${ssid.value}". Find it again from the header once it's back.`
            : `Setup mode enabled. ${dev.name} is restarting into its own open network.`
      connection.disconnect()
    } catch (err) {
      statusLine.textContent = `Could not save: ${message(err)}`
      statusLine.classList.add('err')
      save.disabled = false
    }
  })
  showMode()
  return box
}

async function render(): Promise<void> {
  const card = $('devWifiCard')
  const dev = connection.device()
  card.textContent = ''
  if (!onDevice() || !dev) {
    if (goneNote) card.append(hint(goneNote, 'ok'))
    card.append(
      hint(
        'WiFi settings belong to a Pixelblaze; the emulator has none. Pick a Pixelblaze in the menu at the top ' +
          'left to see and change its WiFi.'
      )
    )
    shownFor = ''
    return
  }
  goneNote = ''
  if (!connection.full()) {
    card.append(
      // Firmware 2.x has no WiFi page or WiFi commands while it's on your network (checked on 2.29): it changes its
      // WiFi only in setup mode.
      hint(
        `${dev.name} runs firmware ${dev.firmware}, which changes its WiFi only in setup mode, not over this ` +
          'network. Hold its button down until it restarts as its own WiFi network ("Pixelblaze_…"), join that ' +
          'network and pick your WiFi on the setup page it shows.'
      )
    )
    return
  }
  shownFor = dev.address
  const facts = el('dl', { cls: 'wifistat' })
  card.append(facts, el('p', { cls: 'v4hint', textContent: 'Reading its WiFi…' }))
  let ssidNow = ''
  try {
    const w = await api().device_wifi_status(dev.address)
    if (shownFor !== dev.address) return
    ssidNow = String(w.ssid ?? '')
    if (ssidNow) {
      facts.append(el('dt', { textContent: 'Client network' }), el('dd', { textContent: ssidNow }))
      rememberHome(ssidNow)
    }
    facts.append(el('dt', { textContent: 'Address' }), el('dd', { textContent: String(w.ip ?? dev.address) }))
    facts.append(el('dt', { textContent: 'Client MAC' }), el('dd', { textContent: String(w.mac ?? '--') }))
    card.lastElementChild?.remove()
  } catch (e) {
    card.lastElementChild!.textContent = `Couldn't read its WiFi: ${message(e)}`
  }
  card.append(form(dev, ssidNow))
}

export function setupWifiTab(): void {
  const page = $('tab-wifi')
  const again = () => {
    // Don't throw away a half-filled form while the tab is open; build it when the tab is shown.
    if (!page.hidden) void render()
    else shownFor = ''
  }
  onTargetChange(again)
  connection.onChange(() => {
    if (connection.device()?.address !== shownFor) again()
  })
  new MutationObserver(() => {
    if (!page.hidden && !shownFor) void render()
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] })
  void render()
}
