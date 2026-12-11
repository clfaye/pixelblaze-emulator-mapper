// Under each Pixelblaze preview, desktop app: a yellow notice when what the Pixelblaze plays isn't what the
// Pixelblaze editor has open, the playing pattern's controls (sliders, colour pickers, toggles: moving one changes
// it live on the Pixelblaze, as its own page does, and letting go saves it), and on the Edit tab its Vars Watch.
// Control moves and variable requests go on the live view's own connection, so the preview keeps streaming.

import { type DeviceControls, api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { hexToRgb, hsvToHex, rgbToHex, rgbToHsv } from './controls.ts'
import { el } from './dom.ts'
import { allPanes, paneParts } from './devicePreviews.ts'
import { keptSource } from './devicePatterns.ts'
import { devicePlaylistNow, reloadDevicePlaylist } from './devicePlaylist.ts'
import { readoutListeners, varsListeners } from './liveView.ts'
import { editorOpen, editorSource, playEditorPattern } from './pbEditor.ts'
import { type Control, patternControls } from './pbControlList.ts'
import { paletteMenu } from './palettesTab.ts'
import { rt } from './runtime.ts'
import {
  PALETTE,
  SPEED,
  paletteChoice,
  paletteValue,
  sliderFromSpeed,
  speedFromSlider,
  speedText,
} from './fw4Controls.ts'

const SEND_EVERY_MS = 100 // while dragging: at most this often on the live connection
const VARS_EVERY_MS = 500

let forId = '' // the playing pattern the controls were built for
let building = false
let list: Control[] = []
let values: DeviceControls = {}
const pending = new Map<string, number | number[]>()
let sendTimer = 0

async function send(changes: DeviceControls, save: boolean): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  // Firmware 4 replaces the pattern's stored control values with what a saving message holds (seen on 4.0), so
  // send them all, as its own page does; 3.x keeps the others.
  if (save && dev.level === 'v4') changes = { ...values, ...changes }
  try {
    const live = await api().device_live_send({ setControls: changes, save })
    // No live connection: an ordinary request, but only for the final position (one per release).
    if (!live && save) await api().device_set_active_controls(dev.address, changes, true)
  } catch (e) {
    for (const p of allPanes()) p.controls.title = message(e)
  }
}

/** The header's Speed and Palette (header.ts) follow these: told when they change. */
export const fw4Listeners: (() => void)[] = []
const fw4Changed = () => fw4Listeners.forEach((fn) => fn())

/** Firmware 4: the playing pattern's speed and palette override on the Pixelblaze (null: not firmware 4, or nothing
 * plays). */
export function deviceFw4(): { speed: number; palette: number | null } | null {
  if (connection.device()?.level !== 'v4' || !forId) return null
  const s = values[SPEED]
  const p = (values as Record<string, unknown>)[PALETTE]
  return { speed: typeof s === 'number' ? s : 1, palette: typeof p === 'number' ? p : null }
}

/** Set the Pixelblaze's speed (sent live while dragging, saved on release) or palette (saved). */
export function setDeviceFw4(key: 'speed' | 'palette', value: number | null, done = true): void {
  if (key === 'speed') moved(SPEED, value ?? 1, done)
  else {
    ;(values as Record<string, unknown>)[PALETTE] = value
    for (const p of allPanes()) syncPalette(p.controls, value)
    void send({ [PALETTE]: value } as unknown as DeviceControls, true)
    fw4Changed()
  }
}

function syncPalette(box: HTMLElement, value: number | null): void {
  const menu = box.querySelector<HTMLSelectElement>('select[data-pbctl="__palette"]')
  if (menu && menu !== document.activeElement) menu.value = paletteChoice(value)
}

/** A control moved: send its value soon (throttled); ``done`` (released) also saves it. */
function moved(name: string, value: number | number[], done: boolean): void {
  values[name] = value
  pending.set(name, value)
  for (const p of allPanes()) syncInputs(p.controls, name, value) // the same control on the other tabs
  if (name === SPEED) fw4Changed()
  if (done) {
    clearTimeout(sendTimer)
    sendTimer = 0
    const all = Object.fromEntries(pending)
    pending.clear()
    void send(all, true)
    return
  }
  if (sendTimer) return
  sendTimer = window.setTimeout(() => {
    sendTimer = 0
    const all = Object.fromEntries(pending)
    pending.clear()
    if (Object.keys(all).length) void send(all, false)
  }, SEND_EVERY_MS)
}

function syncInputs(box: HTMLElement, name: string, value: number | number[]): void {
  const input = box.querySelector<HTMLInputElement>(`input[data-pbctl="${CSS.escape(name)}"]`)
  if (!input || input === document.activeElement) return
  const v = Array.isArray(value) ? value : [value]
  if (input.type === 'range' && name === SPEED) {
    input.value = String(sliderFromSpeed(v[0] ?? 1))
    const out = input.parentElement?.querySelector('.val')
    if (out) out.textContent = speedText(v[0] ?? 1)
  } else if (input.type === 'range') {
    input.value = String(v[0] ?? 0)
    const out = input.parentElement?.querySelector('.val')
    if (out) out.textContent = (v[0] ?? 0).toFixed(2)
  } else if (input.type === 'checkbox') input.checked = (v[0] ?? 0) > 0
  else if (input.type === 'color' && v.length >= 3)
    input.value = input.dataset.kind === 'hsvPicker' ? hsvToHex(v[0]!, v[1]!, v[2]!) : rgbToHex(v[0]!, v[1]!, v[2]!)
}

/** Firmware 4: its speed (time() and phasors) and palette override, kept per pattern like the other controls. */
function fw4Rows(box: HTMLElement): void {
  const speed = typeof values[SPEED] === 'number' ? (values[SPEED] as number) : 1
  const row = el('label', { cls: 'control' })
  const input = el('input', {
    type: 'range',
    min: '0',
    max: '1',
    step: '0.005',
    value: String(sliderFromSpeed(speed)),
    title: 'Speed of time() and the phasor functions, 0.2x to 5x',
  })
  input.dataset.pbctl = SPEED
  const out = el('span', { cls: 'val', textContent: speedText(speed) })
  input.addEventListener('input', () => {
    out.textContent = speedText(speedFromSlider(Number(input.value)))
    moved(SPEED, speedFromSlider(Number(input.value)), false)
  })
  input.addEventListener('change', () => moved(SPEED, speedFromSlider(Number(input.value)), true))
  row.append(el('span', { textContent: 'Speed' }), input, out)
  const prow = el('label', { cls: 'control' })
  const menu = el('select', { title: 'Recolour patterns that use paint() or hsv() with a palette' })
  menu.dataset.pbctl = PALETTE
  menu.append(
    el('option', { value: 'off', textContent: 'Off' }),
    el('option', { value: 'cycle', textContent: 'Cycle' })
  )
  for (const [id, name] of paletteMenu('pixelblaze'))
    menu.append(el('option', { value: String(id), textContent: name }))
  const now = paletteChoice((values as Record<string, unknown>)[PALETTE])
  if (![...menu.options].some((o) => o.value === now))
    menu.append(el('option', { value: now, textContent: `Palette ${now}` })) // one made on the device
  menu.value = now
  menu.addEventListener('change', () => setDeviceFw4('palette', paletteValue(menu.value)))
  prow.append(el('span', { textContent: 'Palette' }), menu, el('span'))
  box.append(row, prow)
}

function render(box: HTMLElement): void {
  box.textContent = ''
  const fw4 = connection.device()?.level === 'v4' && !!forId
  if (!list.length && !fw4) return
  box.append(el('h3', { textContent: 'Pixelblaze controls' }))
  if (fw4) fw4Rows(box)
  for (const c of list) {
    const row = el('label', { cls: 'control' })
    row.append(el('span', { textContent: c.label, title: c.name }))
    const now = values[c.name]
    const v = Array.isArray(now) ? now : now === undefined ? [] : [now]
    if (c.kind === 'slider') {
      const input = el('input', { type: 'range', min: '0', max: '1', step: '0.001', value: String(v[0] ?? 0) })
      input.dataset.pbctl = c.name
      const out = el('span', { cls: 'val', textContent: (v[0] ?? 0).toFixed(2) })
      input.addEventListener('input', () => {
        out.textContent = Number(input.value).toFixed(2)
        moved(c.name, Number(input.value), false)
      })
      input.addEventListener('change', () => moved(c.name, Number(input.value), true))
      row.append(input, out)
    } else if (c.kind === 'toggle') {
      const input = el('input', { type: 'checkbox', checked: (v[0] ?? 0) > 0 })
      input.dataset.pbctl = c.name
      input.addEventListener('change', () => moved(c.name, input.checked ? 1 : 0, true))
      row.append(input, el('span'))
    } else if (c.kind === 'trigger') {
      // A button: the pattern's trigger function runs once each press (not kept, as on the Pixelblaze's page).
      const b = el('button', { cls: 'btn xs', type: 'button', textContent: 'Trigger' })
      b.addEventListener('click', (ev) => {
        ev.preventDefault()
        const dev = connection.device()
        if (!dev) return
        void api()
          .device_live_send({ setControls: { [c.name]: 1 } })
          .then((live) => (live ? undefined : api().device_set_active_controls(dev.address, { [c.name]: 1 }, false)))
          .catch((e) => (b.title = message(e)))
      })
      row.append(b, el('span'))
    } else if (c.kind === 'inputNumber') {
      const input = el('input', { type: 'number', step: 'any', value: String(v[0] ?? 0) })
      input.dataset.pbctl = c.name
      input.addEventListener('change', () => moved(c.name, Number(input.value) || 0, true))
      row.append(input, el('span'))
    } else if (c.kind === 'showNumber' || c.kind === 'gauge') {
      // Readouts: the pattern's own values, asked for a few times a second while they show (askReadouts).
      const out =
        c.kind === 'gauge' ? el('div', { cls: 'gauge' }, el('div')) : el('span', { cls: 'val', textContent: '…' })
      out.dataset.pbreadout = c.name
      row.append(out, c.kind === 'gauge' ? el('span', { cls: 'val', textContent: '' }) : el('span'))
    } else {
      const start =
        v.length >= 3
          ? c.kind === 'hsvPicker'
            ? hsvToHex(v[0]!, v[1]!, v[2]!)
            : rgbToHex(v[0]!, v[1]!, v[2]!)
          : '#ff0000'
      const input = el('input', { type: 'color', value: start })
      input.dataset.pbctl = c.name
      input.dataset.kind = c.kind
      const pick = () => {
        const rgb = hexToRgb(input.value)
        return c.kind === 'hsvPicker' ? rgbToHsv(...rgb) : rgb
      }
      input.addEventListener('input', () => moved(c.name, pick(), false))
      input.addEventListener('change', () => moved(c.name, pick(), true))
      row.append(input, el('span'))
    }
    box.append(row)
  }
}

/** Build the controls for the pattern the Pixelblaze plays now (when it changes). */
async function follow(): Promise<void> {
  const dev = connection.device()
  const id = connection.usable() ? (dev?.activeProgramId ?? '') : ''
  if (id === forId || building) return
  building = true
  forId = id
  try {
    list = []
    values = {}
    if (id) {
      const open = editorOpen()
      // A live edit from the Pixelblaze editor isn't saved anywhere yet: its controls are in the editor.
      const source = open && open.runId === id ? editorSource() : await keptSource(id)
      list = source ? patternControls(source) : []
      const fw4 = dev?.level === 'v4' // speed and palette are kept with the controls there
      if ((list.length || fw4) && dev && !(open && open.runId === id))
        values = await api().device_controls(dev.address, id)
    }
  } catch {
    values = {} // positions unknown: the controls still work
  } finally {
    building = false
  }
  if (forId !== id) return
  for (const p of allPanes()) render(p.controls)
  fw4Changed()
}

let noticeText = ''

/** The yellow notice: the Pixelblaze plays something other than what its editor has open. */
function updateNotice(): void {
  const dev = connection.device()
  const open = editorOpen()
  const active = dev?.activeProgramId ?? null
  // Only on the Edit tab, next to the editor: elsewhere the preview plainly shows whatever plays.
  const differs = rt.currentTab === 'edit' && !!open && !!active && active !== open.pid && active !== open.runId
  const pl = devicePlaylistNow()
  const sequencing = !!pl && pl.mode !== 0 && pl.running
  const text = differs
    ? `Playing ${dev?.activeProgramName ? `"${dev.activeProgramName}"` : 'another pattern'}, not "${open!.name}" open in the Pixelblaze editor${sequencing ? ' (its sequencer moved on)' : ''}.`
    : ''
  if (text === noticeText) return
  noticeText = text
  for (const p of allPanes()) {
    p.notice.textContent = ''
    p.notice.hidden = !text
    if (!text) continue
    const play = el('button', { cls: 'btn xs', type: 'button', textContent: `Play "${open!.name}"` })
    play.addEventListener('click', () => playEditorPattern())
    p.notice.append(text + ' ', play)
    if (sequencing) {
      const pause = el('button', { cls: 'btn xs', type: 'button', textContent: 'Pause sequencer' })
      pause.title = 'Stop the Pixelblaze’s sequencer moving on while you edit'
      pause.addEventListener('click', () => {
        if (!dev) return
        void api()
          .device_set_settings(dev.address, { runSequencer: false })
          .then(() => reloadDevicePlaylist())
          .then(() => connection.refresh())
      })
      p.notice.append(' ', pause)
    }
  }
}

// -- Vars Watch ----------------------------------------------------------------------------------------

// As firmware 4's: off until Enable is pressed (Stop turns it off again), one row per variable and per array element
// (name[0], name[1]…), sorted by name, read only.
let varsOn = false
let varsAsked = 0

function varsBox(): HTMLElement | null {
  return paneParts('edit')?.vars ?? null
}

/** The Vars Watch rows: [name, value] for each variable, each array element its own row, sorted by name. */
export function varsRows(got: Record<string, unknown>): [string, string][] {
  const fmt = (v: unknown) => (typeof v === 'number' ? (Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(4)) : String(v))
  const rows: [string, string][] = []
  for (const n of Object.keys(got).sort()) {
    const v = got[n]
    if (Array.isArray(v)) v.forEach((x, k) => rows.push([`${n}[${k}]`, fmt(x)]))
    else rows.push([n, fmt(v)])
  }
  return rows
}

function renderVars(got: Record<string, unknown>): void {
  const box = varsBox()?.querySelector<HTMLElement>('.pbvarstable')
  if (!box || !varsOn) return
  const rows = varsRows(got)
  if (!rows.length) {
    box.innerHTML = '<p class="muted small">This pattern has no variables to watch.</p>'
    return
  }
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  box.innerHTML = `<table class="vars"><tr><th>Name</th><th>Value</th></tr>${rows
    .map(([n, v]) => `<tr><td>${esc(n)}</td><td>${esc(v)}</td></tr>`)
    .join('')}</table>`
}

function setupVars(): void {
  const box = varsBox()
  if (!box) return
  const toggle = el('button', { cls: 'btn xs success', type: 'button', textContent: 'Enable' })
  toggle.addEventListener('click', () => {
    varsOn = !varsOn
    toggle.textContent = varsOn ? 'Stop' : 'Enable'
    toggle.className = 'btn xs ' + (varsOn ? 'danger' : 'success')
    if (!varsOn) box.querySelector('.pbvarstable')!.textContent = ''
  })
  const head = el('h3', { textContent: 'Vars Watch ' }, toggle)
  head.style.cssText = 'display: flex; align-items: center; gap: 8px'
  box.append(head, el('div', { cls: 'pbvarstable' }))
  varsListeners.push(renderVars)
}

function askVars(now: number): void {
  if (!varsOn || rt.currentTab !== 'edit' || !connection.usable() || now - varsAsked < VARS_EVERY_MS) return
  varsAsked = now
  void api()
    .device_live_send({ getVars: true })
    .catch(() => undefined)
}

// -- Readouts (showNumber / gauge) ---------------------------------------------------------------

let readoutsAsked = 0

function showReadouts(got: Record<string, number>): void {
  for (const p of allPanes())
    for (const out of p.controls.querySelectorAll<HTMLElement>('[data-pbreadout]')) {
      const v = got[out.dataset.pbreadout!]
      if (typeof v !== 'number') continue
      const text = Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(4)
      if (out.classList.contains('gauge')) {
        ;(out.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, v)) * 100}%`
        const label = out.nextElementSibling
        if (label) label.textContent = `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`
      } else out.textContent = text
    }
}

function askReadouts(now: number): void {
  if (!connection.usable() || !list.some((c) => c.kind === 'showNumber' || c.kind === 'gauge')) return
  if (now - readoutsAsked < VARS_EVERY_MS) return
  readoutsAsked = now
  void api()
    .device_live_send({ getControls: '*' })
    .catch(() => undefined)
}

/** About four times a second (frame.ts): follow the playing pattern, the notice, and ask for its variables. */
export function updateDeviceExtras(now: number): void {
  void follow()
  updateNotice()
  askVars(now)
  askReadouts(now)
}

export function setupPbControls(): void {
  setupVars()
  readoutListeners.push(showReadouts)
  connection.onChange(() => void follow())
}
