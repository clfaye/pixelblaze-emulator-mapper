// Settings tab, Pixelblaze target: the connected Pixelblaze's own settings and whole-device backups, grouped as on
// firmware 4's own Settings tab (Controller, LEDs, Group sync, Power saving, Update, Backup; a label above each
// control and a grey hint below). Settings its firmware 4 page keeps elsewhere (sequencer, palette timing, the
// button and page modes of older firmware) are under "More". Desktop app only. Each change is saved to the device
// straight away, as its own page does; changes that take control away from this app ask first. Its WiFi is on the
// WiFi tab (wifiTab.ts).

import { type ArchiveSummary, type BackupSummary, type DeviceInfo, api, message } from './bridge.ts'
import { connection, needsNewerFirmware } from './connection.ts'
import { $, el } from './dom.ts'
import { state } from './state.ts'
import { COLOR_ORDERS, LED_TYPES, type Opt, dataSpeeds, defaultSpeed, ledTypes } from './deviceOptions.ts'
import { type ExtrasContext, expanderRow, firmwareRow, followersRow, leaderRow } from './deviceExtras.ts'
import { confirmInline } from './confirmInline.ts'
import { refreshSettingsTabs } from './settingsTab.ts'
import { section } from './v4sections.ts'

interface Field {
  key: string
  label: string
  kind: 'text' | 'number' | 'select' | 'check' | 'time' | 'timezone' | 'percent'
  options?: Opt[]
  min?: number
  max?: number
  step?: number
  placeholder?: string
  hint?: string | ((v: Record<string, unknown>) => string)
  /** A row built by deviceExtras.ts (or here) instead of one control. */
  custom?: (ctx: ExtrasContext) => HTMLElement
  /** Shown only when this says so (default: when the Pixelblaze reports the setting). */
  show?: (v: Record<string, unknown>) => boolean
  /** Ask before saving a change (it takes control away from this app). */
  confirm?: (value: unknown) => string
}

const SOURCE: Opt[] = [
  [0, 'Prefer remote (the leader’s)'],
  [1, 'Prefer local'],
]
const following = (v: Record<string, unknown>) => Number(v.leaderId ?? 0) !== 0
const fw4 = (): boolean => connection.device()?.level === 'v4'

/** Firmware 4's text for the name: it becomes the hostname. */
function nameHint(v: Record<string, unknown>): string {
  const n = String(v.name ?? 'Pixelblaze').replace(/[^A-Za-z0-9-]/g, '') || 'Pixelblaze'
  return fw4()
    ? `This name is sanitized (up to 31 letters, digits and hyphens only) and set as the device's hostname, so you ` +
        `can usually connect at ${n}.local. Depending on your router, ${n} or ${n}.lan may also work.`
    : 'Shown in discovery and in the header.'
}

/** Sub-tab label, section title, fields. */
const SECTIONS: [string, string, Field[]][] = [
  [
    'Controller',
    'Controller',
    [
      { key: 'name', label: 'Name', kind: 'text', placeholder: 'Name your Pixelblaze', hint: nameHint },
      {
        key: 'brandName',
        label: 'Brand name',
        kind: 'text',
        hint: 'Replaces "Pixelblaze" on its web page.',
        show: (v) => 'brandName' in v && !fw4(),
      },
      {
        key: 'discoveryEnable',
        label: 'Enable discovery service and clock sync',
        kind: 'check',
        hint:
          'Announces this device to discover.electromage.com, which makes it findable by name on your network ' +
          'without knowing its address, and sets the time for clock functions.',
      },
      {
        key: 'crashReportEnable',
        label: 'Send crash reports',
        kind: 'check',
        hint:
          'After a crash, sends a small diagnostic record to ElectroMage. It holds the device ID, firmware version, ' +
          'CPU registers, uptime, crash and reboot counts, and the bytes of code around the crash.',
      },
      {
        key: 'remoteServer',
        label: 'Remote server URL',
        kind: 'text',
        placeholder: 'http://myserver.com/ws',
        hint: 'A websocket server to accept control from, for a device driven by something other than this page.',
        confirm: (v) =>
          v
            ? 'A remote server can then change what this Pixelblaze plays and its settings, from outside this app.'
            : '',
      },
      {
        key: 'timezone',
        label: 'Time zone',
        kind: 'timezone',
        hint:
          'What the clock functions in a pattern read, and the only thing that makes a time-of-day pattern land at ' +
          'the right hour.',
      },
      { key: 'autoOffEnable', label: 'Auto off timer', kind: 'check' },
      {
        key: '_autoOffTimes',
        label: '',
        kind: 'time',
        custom: () => autoOffTimes(),
        show: (v) => 'autoOffStart' in v,
        hint: 'If checked, automatically turn off the LEDs between the specified times.',
      },
    ],
  ],
  [
    'LEDs',
    'LEDs',
    [
      {
        key: 'maxBrightness',
        label: 'Limit brightness',
        kind: 'percent',
        min: 0,
        max: 100,
        step: 1,
        hint: 'A ceiling on the overall brightness slider, which is how output is held under what the power supply can deliver.',
      },
      { key: 'ledType', label: 'LED type', kind: 'select', options: LED_TYPES },
      { key: 'pixelCount', label: 'Pixels', kind: 'number', min: 1, max: 5000, step: 1 },
      { key: 'pixelCountO1', label: 'Pixels on output 1', kind: 'number', min: 0, max: 5000, step: 1 },
      { key: 'pixelCountO2', label: 'Pixels on output 2', kind: 'number', min: 0, max: 5000, step: 1 },
      {
        key: 'dataSpeed',
        label: 'Data speed',
        kind: 'select',
        hint: 'How fast pixel data is clocked out. Long or poorly terminated runs need a slower rate than short ones.',
      },
      {
        key: 'colorOrder',
        label: 'Color order',
        kind: 'select',
        options: COLOR_ORDERS.map((c) => [c, c]),
        hint: 'The order the LEDs expect their channels in. Wrong here shows as swapped colors: red where blue was asked for.',
      },
      {
        key: '_expander',
        label: 'Output expander configuration',
        kind: 'text',
        custom: expanderRow,
        show: (v) => Number(v.ledType) === 5,
        hint:
          'Each channel drives a slice of the strip, and the slices have to cover it with no gap and no overlap. ' +
          'The pixel count above is the total of every channel here.',
      },
    ],
  ],
  [
    'Group sync',
    'Group sync',
    [
      {
        key: 'nodeId',
        label: 'Node ID',
        kind: 'number',
        min: 0,
        max: 65535,
        step: 1,
        hint: 'An identifier for this controller within its group, readable from pattern code as nodeId().',
      },
      {
        key: 'leaderId',
        label: 'Group sync mode',
        kind: 'select',
        custom: leaderRow,
        hint: 'Follow another controller to run the patterns it runs. Sensor expansion board data is shared along with them.',
      },
      {
        key: 'leaderGoneTimeout',
        label: 'Leader gone timeout',
        kind: 'number',
        min: 60,
        max: 86400,
        step: 1,
        show: (v) => 'leaderGoneTimeout' in v && following(v),
        hint:
          'Seconds of silence before this device assumes the leader is gone and returns to its own patterns. The ' +
          'device will not accept less than 60.',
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
        hint: "Prefer local to use the expansion board attached to this device rather than the leader's.",
      },
      {
        key: '_followers',
        label: 'Follower management',
        kind: 'text',
        custom: followersRow,
        show: (v) => 'leaderId' in v,
        hint: 'Adding a follower sets this controller as its leader, which is a change made on that controller rather than on this one.',
      },
    ],
  ],
  [
    'Power saving',
    'Power saving',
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
        hint: 'A lower clock draws less power and renders fewer frames per second. Takes effect on the next startup.',
      },
      {
        key: 'networkPowerSave',
        label: 'Disable WiFi on startup',
        kind: 'check',
        hint:
          'Cuts power use substantially and makes the device hard to reach again: this app can no longer reach it. ' +
          'To bring WiFi back for one session, hold the button for five seconds. The status LED flashes twice and the ' +
          'last WiFi mode starts.',
      },
    ],
  ],
  ['Update', 'Update', [{ key: '_firmware', label: '', kind: 'text', custom: firmwareRow, show: (v) => 'ver' in v }]],
  ['Backup', 'Backup', []],
  [
    'More',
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
        hint: "Changing the mode doesn't start or stop it. Firmware 4's own page has these on its Playlist tab.",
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
    'More',
    'Palettes',
    [
      {
        key: 'paletteTimer',
        label: 'Palette cycle (s)',
        kind: 'number',
        min: 0.5,
        max: 600,
        step: 0.5,
        hint: 'How long each palette holds while the palette override cycles. Also on the Palettes tab.',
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
    'More',
    'Button and web page',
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
        show: (v) => 'simpleUiMode' in v && !fw4(),
      },
      {
        key: 'learningUiMode',
        label: 'Learning UI mode',
        kind: 'check',
        hint: 'Its web page hides editing, deleting, brightness, Mapper and Settings.',
        show: (v) => 'learningUiMode' in v && !fw4(),
      },
    ],
  ],
]

let values: Record<string, unknown> = {}
let needsRestart = new Set<string>()
let restartPending = false
let loadedFor = ''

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
        ? 'Setting saved. Some changes take effect after the Pixelblaze restarts (power it off and on).'
        : 'Setting saved.',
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
    const opts =
      f.key === 'dataSpeed'
        ? dataSpeeds(Number(values.ledType), fw4())
        : f.key === 'ledType'
          ? ledTypes(fw4())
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
  if (f.kind === 'timezone') {
    // A drop-down list of the time zones, as on firmware 4 (blank: none set).
    const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
    const zones = intl.supportedValuesOf?.('timeZone') ?? []
    const s = el('select', { id })
    s.append(el('option', { value: '', textContent: '' }))
    for (const z of zones) s.append(el('option', { value: z, textContent: z }))
    if (v && !zones.includes(String(v))) s.append(el('option', { value: String(v), textContent: String(v) }))
    s.value = String(v ?? '')
    s.addEventListener('change', () => save(f, s.value, ask))
    return s
  }
  const input = el('input', { id })
  if (f.kind === 'number' || f.kind === 'percent') {
    input.type = 'number'
    if (f.min !== undefined) input.min = String(f.min)
    if (f.max !== undefined) input.max = String(f.max)
    if (f.step !== undefined) input.step = String(f.step)
  } else if (f.kind === 'time') input.type = 'time'
  else {
    input.type = 'text'
  }
  if (f.placeholder) input.placeholder = f.placeholder
  input.value = String(v ?? '')
  input.addEventListener('change', () => {
    const val = f.kind === 'number' || f.kind === 'percent' ? Number(input.value) : input.value
    save(f, val, ask)
  })
  if (f.kind === 'percent') return el('span', { cls: 'v4unit' }, input, el('i', { textContent: '%' }))
  return input
}

/** Firmware 4's "Turn off at [ ] Turn on at [ ]" line under the Auto off timer box. */
function autoOffTimes(): HTMLElement {
  const ask = el('div')
  const t = (key: string, label: string) => {
    const f: Field = { key, label, kind: 'time' }
    return el('label', { cls: 'v4inline', htmlFor: `devset_${key}` }, `${label} `, control(f, ask))
  }
  return el('div', { cls: 'v4btns' }, t('autoOffStart', 'Turn off at'), t('autoOffEnd', 'Turn on at'), ask)
}

/** One setting as firmware 4 lays it out: label above, control, grey hint below (a checkbox has its label beside). */
function devRow(f: Field): HTMLElement {
  const row = el('div', { cls: 'v4field devset' })
  const ask = el('div')
  const hintText = typeof f.hint === 'function' ? f.hint(values) : f.hint
  const dev = connection.device()
  if (f.kind === 'check' && !f.custom) {
    row.append(el('label', { cls: 'v4check', htmlFor: `devset_${f.key}` }, control(f, ask), ` ${f.label}`))
  } else {
    if (f.label) {
      const label = el('label', { htmlFor: `devset_${f.key}`, textContent: f.label })
      if (needsRestart.has(f.key)) label.title = 'Takes effect after the Pixelblaze restarts'
      row.append(label)
    }
    if (f.custom && dev) row.append(f.custom(extrasContext(dev)))
    else if (f.key === 'pixelCount') row.append(pixelCountLine(f, ask))
    else row.append(control(f, ask))
  }
  row.append(ask)
  const restart = needsRestart.has(f.key) && !/startup/.test(hintText ?? '') ? 'Takes effect after a restart.' : ''
  const hint = [hintText, restart].filter(Boolean).join(' ')
  if (hint) row.append(el('p', { cls: 'v4hint', textContent: hint }))
  return row
}

function pixelCountLine(f: Field, ask: HTMLElement): HTMLElement {
  const line = el('div', { cls: 'v4btns' }, control(f, ask))
  const app = state.settings.pixelCount
  if (Number(values.pixelCount) !== app) {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: `Use ${app} (the emulator's)` })
    b.addEventListener('click', () => void write({ pixelCount: app }).then(renderForm))
    line.append(b)
  } else line.append(el('span', { cls: 'muted small', textContent: 'same as the emulator' }))
  if (Number(values.ledType) === 5 || 'pixelCountO1' in values) {
    const c = line.querySelector('input')
    if (c) {
      c.readOnly = true
      c.title = 'The outputs below add up to this'
    }
  }
  return line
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

/** Build the sections once (empty cells), so renderForm only fills them in. */
function buildSections(): void {
  const box = $('devSettingsBox')
  for (const [sub, title, fields] of SECTIONS) {
    const sec = section(sub, title)
    for (const f of fields) {
      const cell = el('div')
      cell.dataset.dev = f.key
      sec.append(cell)
    }
    if (sub === 'Backup') sec.append($('devBackupCard'))
    // Firmware 4's order: Update and Backup at the end of its own tabs, then this app's extra "More".
    box.append(sec)
  }
}

/** Told whenever the Pixelblaze's settings were read or changed (followerMode.ts follows leaderId). */
export const settingsListeners: (() => void)[] = []

function renderForm(): void {
  for (const fn of settingsListeners) fn()
  const connected = Object.keys(values).length > 0
  for (const [, , fields] of SECTIONS)
    for (const f of fields) {
      const cell = document.querySelector<HTMLElement>(`[data-dev="${f.key}"]`)
      if (cell) cell.replaceChildren(...(connected && shown(f) ? [devRow(f)] : []))
    }
  // A section with nothing to show (settings this firmware doesn't have) is hidden, Backup unless connected.
  for (const sec of $('devSettingsBox').querySelectorAll<HTMLElement>('section.v4sec')) {
    const cells = [...sec.querySelectorAll<HTMLElement>('[data-dev]')]
    sec.hidden = !connected || (cells.length > 0 && cells.every((c) => !c.childElementCount))
  }
  refreshSettingsTabs()
}

/** A setting of the connected Pixelblaze as last read (undefined before its settings were read). */
export const deviceSettingValue = (key: string): unknown => values[key]

/** Note a setting changed elsewhere (the header's brightness or power), so the Settings tab shows it too. */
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
}

// ── Device backup ───────────────────────────────────────────────────────────────────────────

let progressBar: HTMLProgressElement | null = null
let progressText: HTMLElement | null = null

function busy(on: boolean): void {
  for (const b of $('devBackupCard').querySelectorAll('button')) b.disabled = on
}

/** Firmware 4's restore of an archive (.pbb): everything on the device is replaced, as its page does it. */
export function showArchiveRestore(dev: DeviceInfo, sum: ArchiveSummary): void {
  const slot = $('devBackupSlot')
  slot.textContent = ''
  const box = el('div', { cls: 'backupsum v4box' })
  const name = sum.path.split(/[\\/]/).pop() ?? sum.path
  box.append(
    el('div', {
      textContent: `${name}: ${sum.files} files, ${sum.patterns} pattern${sum.patterns === 1 ? '' : 's'}, ${Math.round(sum.bytes / 1024).toLocaleString()} KB.`,
    }),
    el('p', {
      cls: 'v4hint warn',
      textContent:
        `Every pattern and setting on ${dev.name} is deleted and replaced with the archive's. Do not power the ` +
        'device off while this runs; the device restarts when it is done.',
    }),
    el('p', {
      cls: 'v4hint',
      textContent:
        'WiFi credentials are not in an archive, so the device may need to be put back on the network afterwards.',
    })
  )
  if (dev.level !== 'v4')
    box.append(
      el('p', { cls: 'v4hint err', textContent: `Archives are firmware 4's; ${dev.name} runs ${dev.firmware}.` })
    )
  const go = el('button', { cls: 'btn danger', type: 'button', textContent: 'Delete everything and restore' })
  go.disabled = dev.level !== 'v4'
  const cancel = el('button', { cls: 'btn', type: 'button', textContent: 'Close' })
  cancel.addEventListener('click', () => (slot.textContent = ''))
  go.addEventListener('click', async () => {
    const ok = await confirmInline(
      box,
      `Really delete everything on ${dev.name} and restore ${name}?`,
      'Delete everything'
    )
    if (!ok) return
    busy(true)
    progressBar!.hidden = false
    try {
      await api().device_archive_restore(dev.address)
      progressText!.textContent = `Restored. ${dev.name} is restarting; it comes back in a few seconds.`
      progressText!.className = 'small ok'
      slot.textContent = ''
    } catch (e) {
      progressText!.textContent = `Restore stopped: ${message(e)}`
      progressText!.className = 'small err'
    } finally {
      progressBar!.hidden = true
      busy(false)
    }
  })
  box.append(el('div', { cls: 'v4btns' }, go, cancel))
  slot.append(box)
}

function showRestore(dev: DeviceInfo, sum: BackupSummary): void {
  const slot = $('devBackupSlot')
  slot.textContent = ''
  const from = sum.device.name
    ? `${sum.device.name}${sum.device.chipId === dev.chipId ? ' (this Pixelblaze)' : ''}`
    : 'a Pixelblaze'
  const isFw4 = dev.level === 'v4'
  // Patterns made for the other firmware family can't be copied as they are: compile their code again.
  const convert = sum.patternsFw4 !== null && sum.patternsFw4 !== undefined && sum.patternsFw4 !== isFw4
  const box = el('div', { cls: 'backupsum v4box' })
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
        ? `Patterns (${sum.patterns.length}), made for ${family(!!sum.patternsFw4)}: compiled again for ${dev.name} (${family(isFw4)}), then added or replaced; nothing is deleted`
        : `Patterns (${sum.patterns.length}), added or replaced; nothing is deleted (unlike a firmware 4 archive's restore, which replaces everything)`,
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
  box.append(el('div', { cls: 'v4btns' }, go, cancel))
  slot.append(box)
}

const family = (isFw4: boolean): string => (isFw4 ? 'firmware 4' : 'firmware 2.x/3.x')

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
    card.append(
      el('p', {
        cls: 'v4hint',
        textContent: needsNewerFirmware('a whole-device backup (its map is in an older format)'),
      })
    )
    return
  }
  // Firmware 4: its own archive (.pbb), as its page makes it; this app's backup (every firmware, and the one that can
  // move patterns between firmware 3 and 4) as a second choice.
  const fw4 = dev.level === 'v4'
  const backup = el('button', { cls: 'btn primary', type: 'button', textContent: 'Download backup archive' })
  const appBackup = el('button', { cls: 'btn', type: 'button', textContent: 'Download app backup (.json)' })
  appBackup.hidden = !fw4
  const restore = el('button', { cls: 'btn danger', type: 'button', textContent: 'Restore from backup' })
  progressText = el('span', { cls: 'small muted' })
  progressBar = el('progress', { cls: 'devprogress', max: 1, value: 0, hidden: true })
  card.append(
    el('div', { cls: 'v4btns' }, backup, appBackup, restore, progressText),
    progressBar,
    el('p', {
      cls: 'v4hint',
      textContent: fw4
        ? 'An archive (.pbb) holds every pattern and setting, and can be written back to this device or to another ' +
          'one; WiFi credentials are not in it. The app backup (.json) holds the patterns, map and settings in a form ' +
          'that can also go to a firmware 3 Pixelblaze. Restore from backup opens either.'
        : 'An archive holds every pattern, the map and its settings (never WiFi details), and can be written back to ' +
          'this device or to another one.',
    }),
    el('div', { id: 'devBackupSlot' })
  )
  const save = async (archive: boolean) => {
    busy(true)
    progressText!.className = 'small muted'
    progressText!.textContent = 'Choose where to save…'
    progressBar!.hidden = false
    try {
      const path = archive ? await api().device_archive(dev.address) : await api().device_backup(dev.address)
      progressText!.textContent = path ? `Saved ${path}` : ''
      progressText!.className = 'small ok'
    } catch (e) {
      progressText!.textContent = `Backup stopped: ${message(e)}`
      progressText!.className = 'small err'
    } finally {
      progressBar!.hidden = true
      busy(false)
    }
  }
  appBackup.addEventListener('click', () => void save(false))
  backup.addEventListener('click', async () => {
    if (fw4) return void save(true)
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
      if (sum?.kind === 'pbb') showArchiveRestore(dev, sum)
      else if (sum) showRestore(dev, sum)
    } catch (e) {
      progressText!.textContent = message(e)
      progressText!.className = 'small err'
    }
  })
}

// ── setup ───────────────────────────────────────────────────────────────────────────────────

export function setupDeviceSettings(): void {
  const OFF_TEXT = $('devSettingsOff').textContent.trim()
  buildSections()
  renderForm()

  window.pbDevice = {
    progress(frac, msg) {
      if (progressBar) progressBar.value = frac
      if (progressText) progressText.textContent = msg
    },
  }

  connection.onChange((dev) => {
    const on = connection.usable() // settings work on firmware 2.x too: only the ones it reports show
    $('devSettingsOff').hidden = on
    $('devSetStatus').hidden = !on
    $('devSetWho').textContent = dev ? `${dev.name} (${dev.address})` : ''
    $('devSettingsOff').textContent = OFF_TEXT
    if (!on) {
      values = {}
      renderForm()
    }
    if (!dev) {
      loadedFor = ''
      restartPending = false
      return
    }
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
