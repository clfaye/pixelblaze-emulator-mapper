// Settings tab, desktop app: the connected Pixelblaze's own settings, its WiFi and whole-device
// backups, each on the same row as the matching app setting. Desktop app only. Each change is saved to the device straight away (as its own Settings
// page does); WiFi changes are guarded by a confirmation because the device leaves the network.

import { addSplitter } from './splitters.ts'
import { type BackupSummary, type DeviceInfo, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import { state } from './state.ts'
import {
  COLOR_ORDERS,
  LED_TYPES,
  type Opt,
  type WifiMode,
  dataSpeeds,
  defaultSpeed,
  wifiProblem,
} from './deviceOptions.ts'

interface Field {
  key: string
  label: string
  kind: 'text' | 'number' | 'select' | 'check' | 'time' | 'range' | 'timezone'
  options?: Opt[]
  min?: number
  max?: number
  step?: number
  hint?: string
}

const GROUPS: [string, Field[]][] = [
  [
    'Controller',
    [
      { key: 'name', label: 'Name', kind: 'text', hint: 'Shown in discovery and in the top bar.' },
      { key: 'brandName', label: 'Brand name', kind: 'text', hint: 'Replaces "Pixelblaze" on its web page.' },
      { key: 'discoveryEnable', label: 'Discovery and clock sync', kind: 'check' },
      { key: 'timezone', label: 'Time zone', kind: 'timezone', hint: 'Used by the auto-off timer and clock patterns.' },
    ],
  ],
  [
    'LEDs',
    [
      { key: 'pixelCount', label: 'Pixels', kind: 'number', min: 1, max: 5000, step: 1 },
      { key: 'ledType', label: 'LED type', kind: 'select', options: LED_TYPES },
      { key: 'dataSpeed', label: 'Data speed', kind: 'select' },
      { key: 'colorOrder', label: 'Color order', kind: 'select', options: COLOR_ORDERS.map((c) => [c, c]) },
      { key: 'maxBrightness', label: 'Brightness limit %', kind: 'number', min: 0, max: 100, step: 1 },
      { key: 'brightness', label: 'Brightness', kind: 'range', min: 0, max: 1, step: 0.01 },
    ],
  ],
  [
    'Sequencer',
    [
      {
        key: 'sequencerMode',
        label: 'Mode',
        kind: 'select',
        options: [
          [0, 'Off'],
          [1, 'Shuffle all'],
          [2, 'Playlist'],
        ],
        hint: "Changing the mode doesn't start or stop it.",
      },
      { key: 'runSequencer', label: 'Running', kind: 'check' },
      { key: 'sequenceTimer', label: 'Shuffle time (s)', kind: 'number', min: 1, max: 86400, step: 1 },
    ],
  ],
  [
    'Auto off',
    [
      { key: 'autoOffEnable', label: 'Turn LEDs off on a timer', kind: 'check' },
      { key: 'autoOffStart', label: 'Turn off at', kind: 'time' },
      { key: 'autoOffEnd', label: 'Turn on at', kind: 'time' },
    ],
  ],
  [
    'Power',
    [
      {
        key: 'cpuSpeed',
        label: 'CPU speed',
        kind: 'select',
        options: [
          [240, '240 MHz (fastest)'],
          [160, '160 MHz'],
          [80, '80 MHz (lowest power)'],
        ],
      },
      {
        key: 'networkPowerSave',
        label: 'Disable WiFi on startup',
        kind: 'check',
        hint: 'Saves power, but this app can no longer reach it. Hold the button 5 s to get WiFi back.',
      },
    ],
  ],
  [
    'Device web page',
    [
      {
        key: 'savePatternOnButton',
        label: 'Button remembers pattern',
        kind: 'check',
        hint: 'The pattern picked with the button plays again after a restart.',
      },
      {
        key: 'simpleUiMode',
        label: 'Simple UI mode',
        kind: 'check',
        hint: 'Its web page can only switch patterns (add ?setup to the address to edit).',
      },
      {
        key: 'learningUiMode',
        label: 'Learning UI mode',
        kind: 'check',
        hint: 'Its web page hides editing, deleting, brightness, Mapper and Settings.',
      },
    ],
  ],
]

let values: Record<string, unknown> = {}
let needsRestart = new Set<string>()
let restartPending = false
let loadedFor = ''
/** Shown in place of the panel after the device was sent off this network. */
let goneNote = ''

function status(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const s = $('devSetStatus')
  s.textContent = text
  s.className = 'small ' + (kind || 'muted')
}

async function write(changes: Record<string, unknown>): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  status('Saving…')
  try {
    const sent = await api().device_set_settings(dev.address, changes)
    Object.assign(values, changes)
    if (sent.some((k) => needsRestart.has(k))) restartPending = true
    status(
      restartPending
        ? 'Saved. Some changes take effect after the Pixelblaze restarts (power it off and on).'
        : 'Saved.',
      'ok'
    )
    if ('name' in changes || 'pixelCount' in changes) void connection.refresh()
  } catch (e) {
    status(`Couldn't save: ${message(e)}`, 'err')
    renderForm() // put the controls back to what the device has
  }
}

function control(f: Field): HTMLElement {
  const v = values[f.key]
  const id = `devset_${f.key}`
  if (f.kind === 'check') {
    const c = el('input', { id, type: 'checkbox', checked: !!v })
    c.addEventListener('change', () => void write({ [f.key]: c.checked }))
    return c
  }
  if (f.kind === 'select') {
    const opts = f.key === 'dataSpeed' ? dataSpeeds(Number(values.ledType)) : (f.options ?? [])
    const s = el('select', { id })
    for (const [ov, label] of opts) s.append(el('option', { value: String(ov), textContent: label }))
    if (v !== undefined && !opts.some(([ov]) => String(ov) === String(v)))
      s.append(el('option', { value: String(v), textContent: String(v) }))
    s.value = String(v ?? '')
    s.disabled = opts.length === 0
    s.addEventListener('change', () => {
      const raw = s.value
      const val: string | number = typeof opts[0]?.[0] === 'number' ? Number(raw) : raw
      if (f.key === 'ledType') {
        const speed = defaultSpeed(Number(val))
        void write(speed === undefined ? { ledType: val } : { ledType: val, dataSpeed: speed }).then(renderForm)
      } else void write({ [f.key]: val })
    })
    return s
  }
  const input = el('input', { id })
  if (f.kind === 'number' || f.kind === 'range') {
    input.type = f.kind
    if (f.min !== undefined) input.min = String(f.min)
    if (f.max !== undefined) input.max = String(f.max)
    if (f.step !== undefined) input.step = String(f.step)
  } else if (f.kind === 'time') input.type = 'time'
  else {
    input.type = 'text'
    if (f.kind === 'timezone') {
      input.setAttribute('list', 'devTimezones')
      input.placeholder = 'e.g. America/Chicago'
    }
  }
  input.value = String(v ?? '')
  input.addEventListener('change', () => {
    const val = f.kind === 'number' || f.kind === 'range' ? Number(input.value) : input.value
    void write({ [f.key]: val })
  })
  return input
}

/** One setting as label, control and hint (a row in the aligned Settings layout). */
function devRow(f: Field): HTMLElement {
  const row = el('div', { cls: 'form srow devset' })
  const label = el('label', { htmlFor: `devset_${f.key}`, textContent: f.label })
  if (needsRestart.has(f.key)) label.title = 'Takes effect after the Pixelblaze restarts'
  row.append(label)
  if (f.key === 'pixelCount') {
    const line = el('div', { cls: 'row2' }, control(f))
    const app = state.settings.pixelCount
    if (Number(values.pixelCount) !== app) {
      const b = el('button', { cls: 'btn xs', type: 'button', textContent: `Use ${app} (this app)` })
      b.addEventListener('click', () => void write({ pixelCount: app }).then(renderForm))
      line.append(b)
    } else line.append(el('span', { cls: 'muted small', textContent: 'same as this app' }))
    row.append(line)
  } else row.append(control(f))
  const hint = [f.hint, needsRestart.has(f.key) ? 'Takes effect after a restart.' : ''].filter(Boolean).join(' ')
  if (hint) row.append(el('div', { cls: 'hint muted small', textContent: hint }))
  return row
}

function renderForm(): void {
  for (const [, fields] of GROUPS)
    for (const f of fields) {
      const cell = document.querySelector<HTMLElement>(`[data-dev="${f.key}"]`)
      if (cell) cell.replaceChildren(...(f.key in values ? [devRow(f)] : []))
    }
}

// ── aligned layout: each app setting on the same row as the matching Pixelblaze setting ──────

/** Device setting -> the app's control for the same thing. */
const PAIRS: Record<string, string> = {
  name: 'setName',
  pixelCount: 'setPixels',
  ledType: 'setLedType',
  colorOrder: 'setOrder',
  maxBrightness: 'setMaxBright',
}
interface Row {
  app?: HTMLElement
  dev?: string
}

/** Move an app setting (its label, control and hint) out of the plain form into its own row. */
function appRow(id: string): HTMLElement {
  const control = $(id)
  const label = document.querySelector(`label[for="${id}"]`)
  const next = control.nextElementSibling
  const hint = next?.classList.contains('hint') ? next : null
  const row = el('div', { cls: 'form srow' })
  row.append(...([label, control, hint].filter(Boolean) as Element[]))
  return row
}

function buildAligned(): HTMLElement {
  const sections: { title: string; rows: Row[] }[] = GROUPS.map(([title, fields]) => ({
    title,
    rows: fields.map((f) => ({ dev: f.key, app: f.key in PAIRS ? appRow(PAIRS[f.key]!) : undefined })),
  }))
  const display = ['setView', 'setDot', 'setGamma', 'setOff', 'setSpeed', 'setTips'].map((id) => ({ app: appRow(id) }))
  sections.splice(2, 0, { title: 'Display', rows: display })
  const backupCard = $('backupBtn').closest('.card') as HTMLElement
  const supportCard = $('supportBox').querySelector('.card') as HTMLElement
  sections.push(
    { title: 'WiFi', rows: [{ dev: '#devWifiCard' }] },
    { title: 'Backup', rows: [{ app: backupCard, dev: '#devBackupCard' }] },
    { title: 'Support', rows: [{ app: supportCard }] }
  )

  const box = el('div', { id: 'alignedSettings', cls: 'aligned' })
  const devHead = el('div', { cls: 'acell' }, el('h3', {}, 'Pixelblaze settings ', $('devSetWho')))
  devHead.append($('devSetStatus'), $('devSettingsOff'))
  const appHead = el('div', { cls: 'acell' }, el('h3', { textContent: 'Emulator settings' }))
  // Frozen at the top while the settings scroll: the tab's title and the two column headings
  // (with the firmware / saving line). Each section's own heading sticks below it (index.html).
  const head = el('div', { cls: 'sethead' }, $('tab-settings').querySelector('h2')!)
  head.append(el('div', { cls: 'arow ahead' }, appHead, devHead))
  box.append(head)
  const setH = () => {
    if (head.offsetHeight) document.documentElement.style.setProperty('--set-h', `${head.offsetHeight}px`)
  }
  new ResizeObserver(setH).observe(head)
  for (const sec of sections) {
    const card = el('div', { cls: 'card' })
    for (const r of sec.rows) {
      const left = el('div', { cls: 'acell' })
      if (r.app) {
        r.app.classList.remove('card')
        left.append(r.app)
      }
      const right = el('div', { cls: 'acell dcell' })
      if (r.dev?.startsWith('#')) {
        const c = $(r.dev.slice(1))
        c.classList.remove('card')
        right.append(c)
        c.dataset.whole = '1'
      } else if (r.dev) right.dataset.dev = r.dev
      card.append(el('div', { cls: 'arow' }, left, right))
    }
    const wrap = el('div', { cls: 'asec' }, el('h3', { textContent: sec.title }), card)
    if (sec.rows.every((r) => !r.app)) wrap.dataset.devOnly = '1'
    box.append(wrap)
  }
  return box
}

/** A setting of the connected Pixelblaze as last read (undefined before its settings were read). */
export const deviceSettingValue = (key: string): unknown => values[key]

/** Note a setting changed elsewhere (the top bar's brightness), so the Settings tab shows it too. */
export function setDeviceSettingValue(key: string, value: unknown): void {
  if (!(key in values) || values[key] === value) return
  values[key] = value
  renderForm()
}

async function load(dev: DeviceInfo): Promise<void> {
  loadedFor = dev.address
  status('Reading settings…')
  try {
    const res = await api().device_settings(dev.address)
    if (loadedFor !== dev.address) return
    values = res.values
    needsRestart = new Set(res.needsRestart)
    status(`Firmware ${String(values.ver ?? dev.firmware)}. Changes save to the Pixelblaze straight away.`)
    renderForm()
  } catch (e) {
    status(`Couldn't read its settings: ${message(e)}`, 'err')
  }
  void renderWifi(dev)
}

// ── WiFi ────────────────────────────────────────────────────────────────────────────────────

const HOME_KEY = 'pbmapper:homeWifi'
const remember = (ssid: string) => {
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

const WIFI_TEXT: Record<WifiMode, { button: string; intro: string; confirm: string }> = {
  AP: {
    button: 'Switch to its own network (access point)…',
    intro:
      'The Pixelblaze makes its own WiFi network, for using it away from home. Join that network from your phone or computer to reach it, usually at 192.168.4.1.',
    confirm:
      'I understand it leaves this network now and this app loses contact until I join its network. To come back, join its network and use "Join a network", or hold its button for a few seconds to put it back in setup mode.',
  },
  CLIENT: {
    button: 'Join a network…',
    intro:
      'The Pixelblaze joins this WiFi network instead. The password goes to the device only; this app never saves it.',
    confirm:
      'I understand it restarts and gets a new address on that network; if the name or password is wrong it ends up in setup mode.',
  },
  SETUP: {
    button: 'Restart in setup mode…',
    intro: 'The Pixelblaze forgets its WiFi and opens its setup network ("Pixelblaze_…"), as when it was new.',
    confirm: 'I understand it leaves this network now and has to be set up again from its setup network.',
  },
}

function wifiForm(dev: DeviceInfo, mode: WifiMode, ssidNow: string): HTMLElement {
  const t = WIFI_TEXT[mode]
  const form = el('div', { cls: 'wifiform' }, el('p', { cls: 'muted small', textContent: t.intro }))
  const grid = el('div', { cls: 'form devset' })
  const ssid = el('input', { type: 'text', maxLength: 32 })
  const pass = el('input', { type: 'password', autocomplete: 'new-password' })
  if (mode === 'AP') {
    ssid.value = String(values.name ?? dev.name).slice(0, 32)
    grid.append(el('label', { textContent: 'Network name' }), ssid)
    grid.append(el('label', { textContent: 'Password' }), pass)
    grid.append(
      el('div', { cls: 'hint muted small', textContent: '8 or more characters, or empty for an open network.' })
    )
  } else if (mode === 'CLIENT') {
    ssid.value = homeNetwork() || ssidNow
    grid.append(el('label', { textContent: 'Network name' }), ssid)
    grid.append(el('label', { textContent: 'Password' }), pass)
  }
  if (grid.childElementCount) form.append(grid)
  const tick = el('input', { type: 'checkbox' })
  form.append(el('label', { cls: 'confirm small' }, tick, el('span', { textContent: t.confirm })))
  const go = el('button', { cls: 'btn danger', type: 'button', textContent: 'Switch now', disabled: true })
  const cancel = el('button', { cls: 'btn', type: 'button', textContent: 'Cancel' })
  const msg = el('span', { cls: 'small muted' })
  form.append(el('div', { cls: 'toolbar' }, go, cancel, msg))
  const check = () => {
    const problem = wifiProblem(mode, ssid.value, pass.value)
    msg.textContent = problem
    msg.className = 'small ' + (problem ? 'err' : 'muted')
    go.disabled = !tick.checked || !!problem
  }
  for (const e of [ssid, pass]) e.addEventListener('input', check)
  tick.addEventListener('change', check)
  cancel.addEventListener('click', () => void renderWifi(dev))
  go.addEventListener('click', async () => {
    go.disabled = true
    if (ssidNow) remember(ssidNow) // so "Join a network" can offer it later
    msg.textContent = 'Sending…'
    try {
      await api().device_wifi(dev.address, mode, mode === 'SETUP' ? '' : ssid.value, mode === 'SETUP' ? '' : pass.value)
      pass.value = ''
      const where =
        mode === 'AP'
          ? `Join the "${ssid.value}" network, then connect to 192.168.4.1 from the top bar.`
          : mode === 'CLIENT'
            ? `It's joining "${ssid.value}". Find it again from the top bar once it's back.`
            : 'Join its setup network to set it up again.'
      goneNote = `Sent. ${dev.name} is leaving this network. ${where}`
      connection.disconnect()
    } catch (e) {
      msg.textContent = `Couldn't switch: ${message(e)}`
      msg.className = 'small err'
      go.disabled = false
    }
  })
  return form
}

async function renderWifi(dev: DeviceInfo): Promise<void> {
  const card = $('devWifiCard')
  card.textContent = 'Reading WiFi…'
  let ssidNow = ''
  let line: string
  try {
    const w = await api().device_wifi_status(dev.address)
    ssidNow = String(w.ssid ?? '')
    line = ssidNow
      ? `On the network "${ssidNow}" at ${String(w.ip ?? dev.address)}.`
      : `Running its own network at ${String(w.ip ?? dev.address)}.`
    if (ssidNow) remember(ssidNow)
  } catch (e) {
    line = `Couldn't read its WiFi: ${message(e)}`
  }
  card.textContent = ''
  card.append(el('div', { textContent: line }))
  const bar = el('div', { cls: 'toolbar' })
  const slot = el('div')
  for (const mode of ['AP', 'CLIENT', 'SETUP'] as WifiMode[]) {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: WIFI_TEXT[mode].button })
    b.addEventListener('click', () => {
      slot.textContent = ''
      slot.append(wifiForm(dev, mode, ssidNow))
    })
    bar.append(b)
  }
  card.append(bar, slot)
}

// ── Device backup ───────────────────────────────────────────────────────────────────────────

let progressBar: HTMLProgressElement | null = null
let progressText: HTMLElement | null = null

function busy(on: boolean): void {
  for (const b of $('devBackupCard').querySelectorAll('button')) b.disabled = on
}

function showRestore(dev: DeviceInfo, sum: BackupSummary): void {
  const slot = $('devBackupSlot')
  slot.textContent = ''
  const from = sum.device.name
    ? `${sum.device.name}${sum.device.chipId === dev.chipId ? ' (this Pixelblaze)' : ''}`
    : 'a Pixelblaze'
  const box = el('div', { cls: 'backupsum wifiform' })
  box.append(
    el('div', {
      textContent: `Backup of ${from}, made ${sum.created.replace('T', ' ').slice(0, 16) || 'at an unknown time'}.`,
    })
  )
  const parts: [string, string][] = [
    [
      'settings',
      `Settings (${Object.keys(sum.settings).length})${sum.device.chipId !== dev.chipId ? ', except the name' : ''}`,
    ],
    ['map', sum.mapPoints ? `Map (${sum.mapPoints} points), replacing the current one` : 'Map (none in this backup)'],
    ['patterns', `Patterns (${sum.patterns.length}), added or replaced; nothing is deleted`],
  ]
  const ticks: Record<string, HTMLInputElement> = {}
  for (const [key, label] of parts) {
    const c = el('input', {
      type: 'checkbox',
      checked: key !== 'map' || sum.mapPoints > 0,
      disabled: key === 'map' && !sum.mapPoints,
    })
    ticks[key] = c
    box.append(el('label', { cls: 'confirm small' }, c, el('span', { textContent: label })))
  }
  const go = el('button', { cls: 'btn danger', type: 'button', textContent: `Restore onto ${dev.name}` })
  const cancel = el('button', { cls: 'btn', type: 'button', textContent: 'Cancel' })
  cancel.addEventListener('click', () => (slot.textContent = ''))
  go.addEventListener('click', async () => {
    const chosen = Object.keys(ticks).filter((k) => ticks[k]!.checked && !ticks[k]!.disabled)
    if (!chosen.length) return
    busy(true)
    progressText!.textContent = 'Restoring…'
    progressBar!.hidden = false
    try {
      const done = await api().device_restore(dev.address, chosen)
      const said = [
        done.settings ? `${done.settings.length} settings` : '',
        done.map ? 'the map' : '',
        done.patterns !== undefined ? `${String(done.patterns)} patterns` : '',
      ].filter(Boolean)
      progressText!.textContent = `Restored ${said.join(', ') || 'nothing'}.`
      progressText!.className = 'small ok'
      slot.textContent = ''
      void connection.refresh()
      void load(dev)
    } catch (e) {
      progressText!.textContent = `Restore stopped: ${message(e)}`
      progressText!.className = 'small err'
    } finally {
      progressBar!.hidden = true
      busy(false)
    }
  })
  box.append(el('div', { cls: 'toolbar' }, go, cancel))
  slot.append(box)
}

function renderBackup(dev: DeviceInfo): void {
  const card = $('devBackupCard')
  card.textContent = ''
  card.append(
    el('p', {
      cls: 'muted small',
      textContent:
        'One file with its settings, map and every saved pattern (WiFi details are never included). Restore it onto this or another Pixelblaze.',
    })
  )
  const backup = el('button', { cls: 'btn', type: 'button', textContent: 'Back up this Pixelblaze…' })
  const restore = el('button', { cls: 'btn', type: 'button', textContent: 'Restore from a backup…' })
  progressText = el('span', { cls: 'small muted' })
  progressBar = el('progress', { cls: 'devprogress', max: 1, value: 0, hidden: true })
  card.append(
    el('div', { cls: 'toolbar' }, backup, restore, progressText),
    progressBar,
    el('div', { id: 'devBackupSlot' })
  )
  backup.addEventListener('click', async () => {
    busy(true)
    progressText!.className = 'small muted'
    progressText!.textContent = 'Choose where to save…'
    progressBar!.hidden = false
    try {
      const path = await api().device_backup(dev.address)
      progressText!.textContent = path ? `Saved ${path}` : ''
      progressText!.className = 'small ok'
    } catch (e) {
      progressText!.textContent = `Backup stopped: ${message(e)}`
      progressText!.className = 'small err'
    } finally {
      progressBar!.hidden = true
      busy(false)
    }
  })
  restore.addEventListener('click', async () => {
    progressText!.className = 'small muted'
    progressText!.textContent = ''
    try {
      const sum = await api().device_backup_open()
      if (sum) showRestore(dev, sum)
    } catch (e) {
      progressText!.textContent = message(e)
      progressText!.className = 'small err'
    }
  })
}

// ── setup ───────────────────────────────────────────────────────────────────────────────────

export function setupDeviceSettings(): void {
  const OFF_TEXT = $('devSettingsOff').textContent.trim()
  const aligned = buildAligned()
  $('settingsCols').hidden = true
  $('settingsCols').after(aligned)
  addSplitter('settings', aligned, () => aligned.querySelector<HTMLElement>('.card .arow > .acell'))
  $('tab-settings').classList.add('wide')
  const showDevice = (on: boolean) => {
    for (const sec of aligned.querySelectorAll<HTMLElement>('[data-dev-only]')) sec.hidden = !on
    for (const c of aligned.querySelectorAll<HTMLElement>('[data-whole]')) c.hidden = !on
    $('devSetStatus').hidden = !on
    if (!on) {
      values = {}
      renderForm()
    }
  }
  showDevice(false)

  const zones = el('datalist', { id: 'devTimezones' })
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
  for (const z of intl.supportedValuesOf?.('timeZone') ?? []) zones.append(el('option', { value: z }))
  document.body.append(zones)

  window.pbDevice = {
    progress(frac, msg) {
      if (progressBar) progressBar.value = frac
      if (progressText) progressText.textContent = msg
    },
  }

  connection.onChange((dev) => {
    const on = !!dev?.supported
    $('devSettingsOff').hidden = on
    showDevice(on)
    $('devSetWho').textContent = dev ? `${dev.name} (${dev.address})` : ''
    $('devSettingsOff').textContent = goneNote || OFF_TEXT
    if (!dev) {
      loadedFor = ''
      restartPending = false
      return
    }
    goneNote = ''
    if (!dev.supported) {
      $('devSettingsOff').textContent = `${dev.name} has firmware ${dev.firmware}; this app needs 3.5 or newer.`
      return
    }
    if (loadedFor !== dev.address) {
      void load(dev)
      renderBackup(dev)
    } else if (values.name !== dev.name || values.pixelCount !== dev.pixelCount) {
      values.name = dev.name
      values.pixelCount = dev.pixelCount
      renderForm()
    }
  })
}
