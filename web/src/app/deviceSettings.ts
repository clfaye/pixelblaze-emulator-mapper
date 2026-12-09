// Settings tab, desktop app: the connected Pixelblaze's own settings, its WiFi and whole-device
// backups, each on the same row as the matching app setting. Desktop app only. Each change is saved to the device straight away (as its own Settings
// page does); WiFi changes are guarded by a confirmation because the device leaves the network.

import { addSplitter } from './splitters.ts'
import { type BackupSummary, type DeviceInfo, api, message } from './bridge.ts'
import { connection, needsNewerFirmware } from './connection.ts'
import { $, el } from './dom.ts'
import { state } from './state.ts'
import {
  COLOR_ORDERS,
  LED_TYPES,
  type Opt,
  type WifiMode,
  dataSpeeds,
  defaultSpeed,
  ledTypes,
  wifiProblem,
} from './deviceOptions.ts'
import { type ExtrasContext, expanderRow, firmwareRow, followersRow, leaderRow } from './deviceExtras.ts'
import { confirmInline } from './confirmInline.ts'

interface Field {
  key: string
  label: string
  kind: 'text' | 'number' | 'select' | 'check' | 'time' | 'range' | 'timezone'
  options?: Opt[]
  min?: number
  max?: number
  step?: number
  hint?: string
  /** A row built by deviceExtras.ts instead of one control. */
  custom?: (ctx: ExtrasContext) => HTMLElement
  /** Shown only when this says so (default: when the Pixelblaze reports the setting). */
  show?: (v: Record<string, unknown>) => boolean
  /** Ask before saving a change (it takes control away from this app). */
  confirm?: (value: unknown) => string
}

const SOURCE: Opt[] = [
  [0, 'Prefer the leader’s'],
  [1, 'Prefer its own'],
]
const following = (v: Record<string, unknown>) => Number(v.leaderId ?? 0) !== 0

const GROUPS: [string, Field[]][] = [
  [
    'Controller',
    [
      { key: 'name', label: 'Name', kind: 'text', hint: 'Shown in discovery and in the top bar.' },
      { key: 'brandName', label: 'Brand name', kind: 'text', hint: 'Replaces "Pixelblaze" on its web page.' },
      { key: 'discoveryEnable', label: 'Discovery and clock sync', kind: 'check' },
      {
        key: 'crashReportEnable',
        label: 'Send crash reports',
        kind: 'check',
        hint: 'After a crash, sends ElectroMage a small record: device ID, firmware, uptime and the code around the crash.',
      },
      { key: 'timezone', label: 'Time zone', kind: 'timezone', hint: 'Used by the auto-off timer and clock patterns.' },
      {
        key: 'remoteServer',
        label: 'Remote server',
        kind: 'text',
        hint: 'A websocket server (URL) that may control it. Leave empty for none.',
        confirm: (v) =>
          v
            ? 'A remote server can then change what this Pixelblaze plays and its settings, from outside this app.'
            : '',
      },
    ],
  ],
  [
    'LEDs',
    [
      { key: 'pixelCount', label: 'Pixels', kind: 'number', min: 1, max: 5000, step: 1 },
      { key: 'pixelCountO1', label: 'Pixels on output 1', kind: 'number', min: 0, max: 5000, step: 1 },
      { key: 'pixelCountO2', label: 'Pixels on output 2', kind: 'number', min: 0, max: 5000, step: 1 },
      { key: 'ledType', label: 'LED type', kind: 'select', options: LED_TYPES },
      { key: 'dataSpeed', label: 'Data speed', kind: 'select' },
      { key: 'colorOrder', label: 'Color order', kind: 'select', options: COLOR_ORDERS.map((c) => [c, c]) },
      { key: 'maxBrightness', label: 'Brightness limit %', kind: 'number', min: 0, max: 100, step: 1 },
      { key: 'brightness', label: 'Brightness', kind: 'range', min: 0, max: 1, step: 0.01 },
      {
        key: '_expander',
        label: 'Output Expander',
        kind: 'text',
        custom: expanderRow,
        show: (v) => Number(v.ledType) === 5,
        hint: 'Each board’s eight outputs: LED type, first pixel and how many. The pixel count is their total.',
      },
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
      { key: 'sequencerEnable', label: 'Shuffle patterns', kind: 'check' },
      { key: 'sequenceTimer', label: 'Shuffle time (s)', kind: 'number', min: 1, max: 86400, step: 1 },
      {
        key: 'transitionDuration',
        label: 'Crossfade (s)',
        kind: 'number',
        min: 0,
        max: 3600,
        step: 0.1,
        hint: 'How long one pattern fades into the next. 0 switches straight away.',
      },
    ],
  ],
  [
    'Palettes',
    [
      {
        key: 'paletteTimer',
        label: 'Palette cycle (s)',
        kind: 'number',
        min: 0.5,
        max: 600,
        step: 0.5,
        hint: 'How long each palette holds while the palette override cycles (firmware 4).',
      },
      {
        key: 'paletteBlendMs',
        label: 'Palette blend (ms)',
        kind: 'number',
        min: 0,
        max: 5000,
        step: 50,
        hint: 'How long a palette change crossfades. 0 switches straight away.',
      },
    ],
  ],
  [
    'Group sync',
    [
      {
        key: 'nodeId',
        label: 'Node ID',
        kind: 'number',
        min: 0,
        max: 65535,
        step: 1,
        hint: 'Its number in a group; patterns read it with nodeId().',
      },
      {
        key: 'leaderId',
        label: 'Follow',
        kind: 'select',
        custom: leaderRow,
        hint: 'A follower plays what its leader plays, in time, and shares its sensor board.',
      },
      {
        key: 'leaderGoneTimeout',
        label: 'Leader gone after (s)',
        kind: 'number',
        min: 60,
        max: 86400,
        step: 1,
        show: (v) => 'leaderGoneTimeout' in v && following(v),
        hint: 'How long it waits before playing its own patterns again when the leader is gone (at least 60).',
      },
      {
        key: 'soundSrc',
        label: 'Sound from',
        kind: 'select',
        options: SOURCE,
        show: (v) => 'soundSrc' in v && following(v),
      },
      {
        key: 'lightSrc',
        label: 'Light from',
        kind: 'select',
        options: SOURCE,
        show: (v) => 'lightSrc' in v && following(v),
      },
      {
        key: 'accelSrc',
        label: 'Motion from',
        kind: 'select',
        options: SOURCE,
        show: (v) => 'accelSrc' in v && following(v),
      },
      {
        key: 'analogSrc',
        label: 'Analog inputs from',
        kind: 'select',
        options: SOURCE,
        show: (v) => 'analogSrc' in v && following(v),
        hint: 'Sensor board readings: the leader’s, or this Pixelblaze’s own board.',
      },
      {
        key: '_followers',
        label: 'Followers',
        kind: 'text',
        custom: followersRow,
        show: (v) => 'leaderId' in v,
      },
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
  ['Firmware', [{ key: '_firmware', label: 'Firmware', kind: 'text', custom: firmwareRow, show: (v) => 'ver' in v }]],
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

/** Save one setting, asking first when the field says so. */
function save(f: Field, value: unknown, ask: HTMLElement): void {
  const question = f.confirm?.(value)
  if (!question) return void write({ [f.key]: value })
  void confirmInline(ask, question, 'Change it').then((ok) => (ok ? write({ [f.key]: value }) : renderForm()))
}

function control(f: Field, ask: HTMLElement): HTMLElement {
  const v = values[f.key]
  const id = `devset_${f.key}`
  if (f.kind === 'check') {
    const c = el('input', { id, type: 'checkbox', checked: !!v })
    c.addEventListener('change', () => void write({ [f.key]: c.checked }))
    return c
  }
  if (f.kind === 'select') {
    const fw4 = connection.device()?.level === 'v4'
    const opts =
      f.key === 'dataSpeed'
        ? dataSpeeds(Number(values.ledType), fw4)
        : f.key === 'ledType'
          ? ledTypes(fw4)
          : (f.options ?? [])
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
    save(f, val, ask)
  })
  return input
}

/** One setting as label, control and hint (a row in the aligned Settings layout). */
function devRow(f: Field): HTMLElement {
  const row = el('div', { cls: 'form srow devset' })
  const label = el('label', { htmlFor: `devset_${f.key}`, textContent: f.label })
  if (needsRestart.has(f.key)) label.title = 'Takes effect after the Pixelblaze restarts'
  row.append(label)
  const ask = el('div')
  if (f.custom && connection.device()) {
    row.append(f.custom(extrasContext(connection.device()!)))
  } else if (f.key === 'pixelCount') {
    const line = el('div', { cls: 'row2' }, control(f, ask))
    const app = state.settings.pixelCount
    if (Number(values.pixelCount) !== app) {
      const b = el('button', { cls: 'btn xs', type: 'button', textContent: `Use ${app} (this app)` })
      b.addEventListener('click', () => void write({ pixelCount: app }).then(renderForm))
      line.append(b)
    } else line.append(el('span', { cls: 'muted small', textContent: 'same as this app' }))
    row.append(line)
    if (Number(values.ledType) === 5 || 'pixelCountO1' in values) {
      const c = line.querySelector('input')
      if (c) {
        c.readOnly = true
        c.title = 'The outputs below add up to this'
      }
    }
  } else row.append(control(f, ask))
  row.append(ask)
  const hint = [f.hint, needsRestart.has(f.key) ? 'Takes effect after a restart.' : ''].filter(Boolean).join(' ')
  if (hint) row.append(el('div', { cls: 'hint muted small', textContent: hint }))
  return row
}

function extrasContext(dev: DeviceInfo): ExtrasContext {
  return {
    dev,
    values,
    write,
    rerender: renderForm,
    status,
    reload: () => {
      loadedFor = ''
      void load(dev)
    },
  }
}

const shown = (f: Field): boolean => (f.show ? f.show(values) : f.key in values)

function renderForm(): void {
  for (const [, fields] of GROUPS)
    for (const f of fields) {
      const cell = document.querySelector<HTMLElement>(`[data-dev="${f.key}"]`)
      if (!cell) continue
      cell.replaceChildren(...(shown(f) ? [devRow(f)] : []))
      // A row with nothing on either side (a setting this Pixelblaze doesn't have, no app counterpart) is hidden.
      const row = cell.closest<HTMLElement>('.arow')
      if (row) row.hidden = !cell.childElementCount && !row.firstElementChild?.childElementCount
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
const remember_ = (ssid: string) => {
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
      'It leaves this network now, and this app loses it until you join its network. To come back, use "Join a network" from there, or hold its button a few seconds for setup mode.',
  },
  CLIENT: {
    button: 'Join a network…',
    intro: 'The Pixelblaze joins this WiFi network instead. It only uses 2.4 GHz networks.',
    confirm:
      'It restarts and gets a new address on that network; with a wrong name or password it ends up in setup mode.',
  },
  SETUP: {
    button: 'Restart in setup mode…',
    intro: 'The Pixelblaze forgets its WiFi and opens its setup network ("Pixelblaze_…"), as when it was new.',
    confirm: 'It leaves this network now and has to be set up again from its setup network.',
  },
}

/** Networks the Pixelblaze can see, as buttons that fill in the name. */
function scanList(dev: DeviceInfo, ssid: HTMLInputElement, onPick: () => void): HTMLElement {
  const box = el('div', { cls: 'wifiscan' })
  const go = el('button', { cls: 'btn xs', type: 'button', textContent: 'Look for networks' })
  go.title = 'The Pixelblaze lists the networks it can see (2.4 GHz only), strongest first'
  const list = el('div', { cls: 'small' })
  go.addEventListener('click', () => {
    go.disabled = true
    list.textContent = 'The Pixelblaze is looking…'
    void api()
      .device_wifi_scan(dev.address)
      .then((nets) => {
        list.textContent = nets.length ? '' : 'It sees no networks.'
        for (const n of nets) {
          const bars = n.rssi >= -60 ? '▂▄▆█' : n.rssi >= -70 ? '▂▄▆' : n.rssi >= -80 ? '▂▄' : '▂'
          const b = el('button', {
            cls: 'btn xs',
            type: 'button',
            textContent: `${bars} ${n.ssid}${n.secure ? ' 🔒' : ''}`,
            title: `${n.rssi} dBm`,
          })
          b.addEventListener('click', () => {
            ssid.value = n.ssid
            onPick()
          })
          list.append(b, ' ')
        }
      })
      .catch((e) => (list.textContent = message(e)))
      .finally(() => (go.disabled = false))
  })
  box.append(go, list)
  return box
}

function wifiForm(dev: DeviceInfo, mode: WifiMode, ssidNow: string): HTMLElement {
  const t = WIFI_TEXT[mode]
  const form = el('div', { cls: 'wifiform' }, el('p', { cls: 'muted small', textContent: t.intro }))
  const grid = el('div', { cls: 'form devset' })
  const ssid = el('input', { type: 'text', maxLength: 32 })
  const pass = el('input', { type: 'password', autocomplete: 'new-password' })
  const remember = el('input', { type: 'checkbox' })
  const saved = el('span', { cls: 'small muted' })
  let useSaved = false
  /** Whether a password is remembered on this PC for the typed name (the password itself stays in Python). */
  const checkSaved = () => {
    if (mode !== 'CLIENT') return
    const name = ssid.value
    void api()
      .wifi_saved(name)
      .then((r) => {
        if (name !== ssid.value) return
        remember.disabled = !r.available
        useSaved = r.saved
        pass.placeholder = r.saved ? 'Saved on this PC (or type a new one)' : ''
        saved.textContent = r.saved ? 'A password for this network is saved on this PC.' : ''
        check()
      })
      .catch(() => undefined)
  }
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
    grid.append(el('div', { cls: 'hint' }, scanList(dev, ssid, checkSaved)))
    grid.append(el('label', { textContent: 'Password' }), pass)
    grid.append(
      el(
        'div',
        { cls: 'hint small' },
        el('label', {}, remember, ' Remember it on this PC (Windows Credential Manager)'),
        ' ',
        saved
      )
    )
  }
  if (grid.childElementCount) form.append(grid)
  const go = el('button', { cls: 'btn danger', type: 'button', textContent: 'Switch…' })
  const cancel = el('button', { cls: 'btn', type: 'button', textContent: 'Cancel' })
  const msg = el('span', { cls: 'small muted' })
  const ask = el('div')
  form.append(el('div', { cls: 'toolbar' }, go, cancel, msg), ask)
  const check = () => {
    const problem = wifiProblem(mode, ssid.value, pass.value || (useSaved ? 'x'.repeat(8) : ''))
    msg.textContent = problem
    msg.className = 'small ' + (problem ? 'err' : 'muted')
    go.disabled = !!problem
  }
  for (const e of [ssid, pass]) e.addEventListener('input', check)
  ssid.addEventListener('change', checkSaved)
  cancel.addEventListener('click', () => void renderWifi(dev))
  go.addEventListener('click', async () => {
    if (!(await confirmInline(ask, `${dev.name}: ${t.confirm}`, 'Switch now'))) return
    go.disabled = true
    if (ssidNow) remember_(ssidNow) // so "Join a network" can offer it later
    msg.textContent = 'Sending…'
    try {
      await api().device_wifi(
        dev.address,
        mode,
        mode === 'SETUP' ? '' : ssid.value,
        mode === 'SETUP' ? '' : pass.value,
        remember.checked,
        mode === 'CLIENT' && !pass.value && useSaved
      )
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
  check()
  checkSaved()
  return form
}

async function renderWifi(dev: DeviceInfo): Promise<void> {
  const card = $('devWifiCard')
  if (!connection.full()) {
    card.textContent =
      needsNewerFirmware('changing its WiFi here') + ` Use its own page at http://${dev.address} for that.`
    return
  }
  card.textContent = 'Reading WiFi…'
  let ssidNow = ''
  let line: string
  try {
    const w = await api().device_wifi_status(dev.address)
    ssidNow = String(w.ssid ?? '')
    line = ssidNow
      ? `On the network "${ssidNow}" at ${String(w.ip ?? dev.address)}.`
      : `Running its own network at ${String(w.ip ?? dev.address)}.`
    if (ssidNow) remember_(ssidNow)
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
  const fw4 = dev.level === 'v4'
  // Patterns made for the other firmware family can't be copied as they are: compile their code again.
  const convert = sum.patternsFw4 !== null && sum.patternsFw4 !== undefined && sum.patternsFw4 !== fw4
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
    [
      'patterns',
      convert
        ? `Patterns (${sum.patterns.length}), made for ${family(!!sum.patternsFw4)}: compiled again for ${dev.name} (${family(fw4)}), then added or replaced; nothing is deleted`
        : `Patterns (${sum.patterns.length}), added or replaced; nothing is deleted`,
    ],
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
      const plain = convert ? chosen.filter((k) => k !== 'patterns') : chosen
      const done = plain.length ? await api().device_restore(dev.address, plain) : {}
      let failed: string[] = []
      if (convert && chosen.includes('patterns')) {
        const r = await convertPatterns(dev)
        done.patterns = r.converted
        failed = r.failed
      }
      const said = [
        done.settings ? `${done.settings.length} settings` : '',
        done.map ? 'the map' : '',
        done.patterns !== undefined ? `${String(done.patterns)} patterns${convert ? ' (compiled again)' : ''}` : '',
      ].filter(Boolean)
      progressText!.textContent =
        `Restored ${said.join(', ') || 'nothing'}.` +
        (failed.length ? ` ${failed.length} pattern(s) didn't compile for ${dev.name}: ${failed.join('; ')}` : '')
      progressText!.className = failed.length ? 'small warn' : 'small ok'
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

const family = (fw4: boolean): string => (fw4 ? 'firmware 4' : 'firmware 2.x/3.x')

/** Compile each of the open backup's patterns with this Pixelblaze's own compiler and save it there (same id). */
async function convertPatterns(dev: DeviceInfo): Promise<{ converted: number; failed: string[] }> {
  const sources = await api().device_backup_sources()
  const failed: string[] = []
  let converted = 0
  for (const [k, p] of sources.entries()) {
    progressText!.textContent = `Compiling ${p.name} for ${dev.name} (${k + 1} of ${sources.length})…`
    progressBar!.value = k / Math.max(1, sources.length)
    try {
      const code = await connection.compile(p.source)
      await api().device_save_pattern(dev.address, p.name, p.source, code, '', p.id)
      converted++
    } catch (e) {
      failed.push(`${p.name} (${message(e)})`)
    }
  }
  return { converted, failed }
}

function renderBackup(dev: DeviceInfo): void {
  const card = $('devBackupCard')
  card.textContent = ''
  if (!connection.full()) {
    card.textContent = needsNewerFirmware('a whole-device backup (its map is in an older format)')
    return
  }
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
    const on = connection.usable() // settings work on firmware 2.x too: only the ones it reports show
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
    if (!on) {
      $('devSettingsOff').textContent = `${dev.name} has firmware ${dev.firmware}; this app needs 2.0 or newer.`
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
