// Controls tab, laid out as firmware 4's: sub-tabs Hardware, Placement, Remotes, OSC and DMX over one column.
//
// Emulator target: the emulator's own placed inputs. Add buttons, analog inputs, touch pads and rotary encoders,
// place them on the map (drag their pins), then press, slide or turn them here: patterns read them with
// buttonIsDown(), analog(), touch(), rotary() and the rest (firmware 4 emulation; see engine/inputs.ts). Each input
// can also be bound to an action (next pattern, brightness...). They are kept in this browser's storage.
//
// Pixelblaze target: the Pixelblaze's own configuration, read from it (device/inputs.py). Inputs, placements,
// remotes and bindings are shown read only (change them on its own Controls tab); the OSC port and DMX settings
// are ordinary settings and can be changed here.

import { type InputKind, type PlacedInput } from '../engine/index.ts'
import { api, isDesktop, message } from './bridge.ts'
import { connection } from './connection.ts'
import {
  DMX_PERSONALITIES,
  DMX_PROTOCOLS,
  type DeviceControlsConfig,
  INPUT_TYPES,
  actionText,
  addressBindings,
  artNetAddress,
  artNetParts,
  bindingsOf,
  inputName,
  remoteBindings,
  remoteTypeName,
  triggerText,
  wiring,
} from './deviceControls.ts'
import { $, el } from './dom.ts'
import { emuMode } from './emuFirmware.ts'
import { step } from './patternsTab.ts'
import { emu } from './runtime.ts'
import { onDevice, onTargetChange } from './target.ts'
import { field, hint, section, subTabs } from './v4sections.ts'

// ── the emulator's inputs ─────────────────────────────────────────────────────────────────────

interface EmuInput {
  id: string
  kind: InputKind
  /** Its number among inputs of its kind ("Button 2"). */
  n: number
  holdMs: number
  action: string
  level: number
}
interface Placement {
  id: string
  x: number
  y: number
}
interface Saved {
  inputs: EmuInput[]
  placed: Placement[]
}

const STORE = 'pbemu:inputs:v1'
const MAX_PLACED = 16
const KINDS: [InputKind, string, string][] = [
  ['button', 'Buttons', 'Button'],
  ['analog', 'Analog', 'Analog'],
  ['touch', 'Touch', 'Touch'],
  ['rotary', 'Rotary', 'Rotary'],
]
const ACTIONS: Record<InputKind, [string, string][]> = {
  button: [
    ['none', 'None: only patterns read it'],
    ['next', 'Sequencer next (on click)'],
    ['prev', 'Sequencer previous (on click)'],
  ],
  analog: [
    ['none', 'None: only patterns read it'],
    ['brightness', 'Brightness'],
  ],
  touch: [
    ['none', 'None: only patterns read it'],
    ['brightness', 'Brightness'],
  ],
  rotary: [
    ['none', 'None: only patterns read it'],
    ['brightness', 'Brightness step'],
    ['pattern', 'Sequencer step'],
  ],
}
const READS: Record<InputKind, string> = {
  button: 'buttonIsDown(i), buttonIsHeld(i), buttonClickedEvent(i), buttonHoldEvent(i)',
  analog: 'analog(i)',
  touch: 'touch(i)',
  rotary: 'rotary(i)',
}

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null
    if (s && Array.isArray(s.inputs) && Array.isArray(s.placed)) return s
  } catch {
    /* storage blocked or damaged: start empty */
  }
  return { inputs: [], placed: [] }
}
const saved = loadSaved()
function persist(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(saved))
  } catch {
    /* storage blocked */
  }
}
const nameOf = (i: EmuInput) => `${KINDS.find((k) => k[0] === i.kind)![2]} ${i.n}`
const inputById = (id: string) => saved.inputs.find((i) => i.id === id)
/** Its index as a pattern counts it (placed inputs of its kind, in placement order), or -1. */
function patternIndex(i: EmuInput): number {
  return saved.placed.filter((p) => inputById(p.id)?.kind === i.kind).findIndex((p) => p.id === i.id)
}

/** Tell the emulator which inputs are placed, where. */
function applyToEmulator(): void {
  const list: PlacedInput[] = []
  for (const p of saved.placed) {
    const i = inputById(p.id)
    if (i) list.push({ id: i.id, kind: i.kind, x: p.x, y: p.y, holdMs: i.holdMs })
  }
  emu.inputs.set(list)
  for (const i of saved.inputs) if (i.kind === 'analog' || i.kind === 'touch') emu.inputs.setLevel(i.id, i.level)
}

function setBrightness(v: number): void {
  const b = $<HTMLInputElement>('brightness')
  b.value = String(Math.max(0, Math.min(1, v)))
  b.dispatchEvent(new Event('input'))
}

/** The live control: press a button, slide an analog or touch level, turn a rotary. */
function liveControl(i: EmuInput): HTMLElement {
  if (i.kind === 'button') {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: 'Press' })
    b.title = 'Hold the mouse down to hold the button'
    let downAt = 0
    const up = () => {
      if (!emu.inputs.isDown(i.id) && !downAt) return
      emu.inputs.release(i.id)
      b.classList.remove('active')
      const click = !i.holdMs || performance.now() - downAt < i.holdMs
      downAt = 0
      if (click && i.action === 'next') step(1)
      if (click && i.action === 'prev') step(-1)
    }
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId)
      downAt = performance.now()
      emu.inputs.press(i.id)
      b.classList.add('active')
    })
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    return b
  }
  if (i.kind === 'rotary') {
    const turn = (d: number) => {
      emu.inputs.turn(i.id, d)
      if (i.action === 'brightness') setBrightness(Number($<HTMLInputElement>('brightness').value) + d * 0.05)
      if (i.action === 'pattern') step(d > 0 ? 1 : -1)
    }
    const l = el('button', { cls: 'btn xs', type: 'button', textContent: '⟲', title: 'Turn one detent back' })
    const r = el('button', { cls: 'btn xs', type: 'button', textContent: '⟳', title: 'Turn one detent forward' })
    l.addEventListener('click', () => turn(-1))
    r.addEventListener('click', () => turn(1))
    const box = el('span', { cls: 'v4btns' }, l, r)
    box.addEventListener('wheel', (e) => {
      e.preventDefault()
      turn(e.deltaY < 0 ? 1 : -1)
    })
    return box
  }
  const s = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(i.level) })
  s.title = 'Its level (0 to 1)'
  s.addEventListener('input', () => {
    i.level = Number(s.value)
    emu.inputs.setLevel(i.id, i.level)
    if (i.action === 'brightness') setBrightness(i.level)
  })
  s.addEventListener('change', persist)
  return s
}

function emuItem(i: EmuInput): HTMLElement {
  const idx = patternIndex(i)
  const where = idx < 0 ? 'unplaced' : `${i.kind}${i.kind === 'button' ? 'IsDown' : ''}(${idx})`
  const summary = el(
    'summary',
    {},
    el('b', { textContent: nameOf(i) }),
    el('span', { cls: idx < 0 ? 'tagx warn' : 'tagx', textContent: where })
  )
  const action = el('select')
  for (const [v, t] of ACTIONS[i.kind]) action.append(el('option', { value: v, textContent: t }))
  action.value = i.action
  action.addEventListener('change', () => {
    i.action = action.value
    persist()
  })
  const more = el(
    'div',
    { cls: 'ctlmore' },
    field('Action', action, 'What the controller does with it, besides patterns reading it.')
  )
  if (i.kind === 'button') {
    const hold = el('input', { type: 'number', min: '0', max: '25.5', step: '0.1', value: String(i.holdMs / 1000) })
    hold.addEventListener('change', () => {
      i.holdMs = Math.round(Math.max(0, Math.min(25.5, Number(hold.value) || 0)) * 10) * 100
      hold.value = String(i.holdMs / 1000)
      persist()
      applyToEmulator()
    })
    more.append(field('Hold s, 0 off', hold, 'How long a press lasts before the button counts as held.'))
  }
  more.append(hint(`A pattern reads it with ${READS[i.kind]}, i being its index among placed ${i.kind} inputs.`))
  const remove = el('button', { cls: 'btn xs danger', type: 'button', textContent: 'Remove' })
  remove.addEventListener('click', () => {
    saved.inputs = saved.inputs.filter((x) => x !== i)
    saved.placed = saved.placed.filter((p) => p.id !== i.id)
    persist()
    applyToEmulator()
    render()
  })
  more.append(el('div', { cls: 'v4btns' }, remove))
  const d = el('details', {}, summary, more)
  return el('div', { cls: 'ctlitem' }, d, el('div', { cls: 'ctllive' }, liveControl(i)))
}

function addInput(kind: InputKind): void {
  const n = Math.max(0, ...saved.inputs.filter((i) => i.kind === kind).map((i) => i.n)) + 1
  const id = `${kind}${n}-${Date.now().toString(36)}`
  saved.inputs.push({ id, kind, n, holdMs: kind === 'button' ? 1000 : 0, action: 'none', level: 0 })
  persist()
  render()
}

function group(title: string, count: number, add: (() => void) | null, ...items: HTMLElement[]): HTMLElement {
  const head = el(
    'div',
    { cls: 'ctlgroup' },
    el('span', {}, title, ' ', el('span', { cls: 'muted', textContent: String(count) }))
  )
  if (add) {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: '+ Add' })
    b.addEventListener('click', add)
    head.append(b)
  }
  return el('div', {}, head, ...(items.length ? [el('div', { cls: 'ctllist' }, ...items)] : []))
}

// ── placement on the map ─────────────────────────────────────────────────────────────────────

const PIN_COLORS: Record<InputKind, string> = {
  button: '#605dff',
  analog: '#00d390',
  touch: '#fcb700',
  rotary: '#ff627d',
}
let mapCanvas: HTMLCanvasElement | null = null
let mapPins: { id: string; kind: InputKind; label: string; x: number; y: number }[] = []
let mapEditable = false
let onPinMoved: (() => void) | null = null

function drawMap(): void {
  const c = mapCanvas
  if (!c?.isConnected || c.offsetParent === null) return
  const w = c.clientWidth
  const h = c.clientHeight
  const dpr = window.devicePixelRatio || 1
  if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr)
  if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr)
  const g = c.getContext('2d')!
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.fillStyle = '#15191e'
  g.fillRect(0, 0, w, h)
  const pad = 14
  const X = (x: number) => pad + x * (w - 2 * pad)
  const Y = (y: number) => pad + (1 - y) * (h - 2 * pad) // y up, as the map's axes
  // The pixels (the emulator's map, coloured as they are now when it is the target).
  const nm = emu.normMap
  const cols = emu.colors
  const live = !onDevice()
  for (let k = 0; k < emu.pixelCount; k++) {
    const r = live ? cols[k * 3]! : 0.3
    const gg = live ? cols[k * 3 + 1]! : 0.3
    const b = live ? cols[k * 3 + 2]! : 0.3
    g.fillStyle = `rgb(${Math.round(60 + 195 * r)},${Math.round(60 + 195 * gg)},${Math.round(60 + 195 * b)})`
    g.fillRect(X(nm[k * 3]!) - 1.5, Y(nm[k * 3 + 1]!) - 1.5, 3, 3)
  }
  g.font = '600 10px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const p of mapPins) {
    const down = p.kind === 'button' && emu.inputs.isDown(p.id)
    g.fillStyle = PIN_COLORS[p.kind]
    g.beginPath()
    g.arc(X(p.x), Y(p.y), down ? 11 : 9, 0, Math.PI * 2)
    g.fill()
    g.fillStyle = '#fff'
    g.fillText(p.label, X(p.x), Y(p.y))
  }
}
function mapLoop(): void {
  if (!mapCanvas?.isConnected) return
  drawMap()
  requestAnimationFrame(mapLoop)
}

function mapView(pins: typeof mapPins, editable: boolean, moved: (() => void) | null): HTMLElement {
  mapPins = pins
  mapEditable = editable
  onPinMoved = moved
  const c = el('canvas', { cls: 'ctlmap' })
  mapCanvas = c
  let drag: (typeof mapPins)[number] | null = null
  const at = (e: PointerEvent) => {
    const r = c.getBoundingClientRect()
    const pad = 14
    return {
      x: Math.max(0, Math.min(1, (e.clientX - r.left - pad) / (r.width - 2 * pad))),
      y: Math.max(0, Math.min(1, 1 - (e.clientY - r.top - pad) / (r.height - 2 * pad))),
      px: e.clientX - r.left,
      py: e.clientY - r.top,
      r,
    }
  }
  c.addEventListener('pointerdown', (e) => {
    if (!mapEditable) return
    const p = at(e)
    const pad = 14
    drag =
      mapPins.find(
        (q) =>
          Math.hypot(pad + q.x * (p.r.width - 2 * pad) - p.px, pad + (1 - q.y) * (p.r.height - 2 * pad) - p.py) < 12
      ) ?? null
    if (drag) c.setPointerCapture(e.pointerId)
  })
  c.addEventListener('pointermove', (e) => {
    if (!drag) return
    const p = at(e)
    drag.x = Math.round(p.x * 1000) / 1000
    drag.y = Math.round(p.y * 1000) / 1000
  })
  const end = () => {
    if (drag) onPinMoved?.()
    drag = null
  }
  c.addEventListener('pointerup', end)
  c.addEventListener('pointercancel', end)
  requestAnimationFrame(mapLoop)
  return c
}

const shortLabel = (kind: InputKind | string, n: number | string) => `${String(kind)[0]!.toUpperCase()}${n}`

function emuPlacement(): HTMLElement {
  const unplaced = saved.inputs.filter((i) => !saved.placed.some((p) => p.id === i.id))
  const pick = el('select')
  for (const i of unplaced) pick.append(el('option', { value: i.id, textContent: nameOf(i) }))
  if (!unplaced.length) pick.append(el('option', { value: '', textContent: 'No unplaced inputs' }))
  pick.disabled = !unplaced.length
  const place = el('button', { cls: 'btn xs', type: 'button', textContent: '+ Place' })
  place.disabled = !unplaced.length || saved.placed.length >= MAX_PLACED
  place.addEventListener('click', () => {
    if (!pick.value) return
    // Side by side across the middle, so new pins don't hide each other; drag them where they belong.
    saved.placed.push({ id: pick.value, x: 0.1 + (saved.placed.length % 9) * 0.1, y: 0.5 })
    persist()
    applyToEmulator()
    render()
  })
  const showMap = el('button', { cls: 'btn xs', type: 'button', textContent: '⌖ Position on map' })
  const rows = el('div', { cls: 'ctllist' })
  for (const p of saved.placed) {
    const i = inputById(p.id)
    if (!i) continue
    const num = (axis: 'x' | 'y') => {
      const e = el('input', { type: 'number', min: '0', max: '1', step: '0.01', value: String(p[axis]) })
      e.addEventListener('change', () => {
        p[axis] = Math.max(0, Math.min(1, Number(e.value) || 0))
        e.value = String(p[axis])
        persist()
        applyToEmulator()
      })
      return el('label', { cls: 'v4inline' }, `${axis.toUpperCase()} `, e)
    }
    const remove = el('button', { cls: 'iconbtn danger', type: 'button', textContent: '✕', title: 'Unplace' })
    remove.addEventListener('click', () => {
      saved.placed = saved.placed.filter((q) => q !== p)
      persist()
      applyToEmulator()
      render()
    })
    rows.append(el('div', { cls: 'ctlplace' }, el('b', { textContent: nameOf(i) }), num('x'), num('y'), remove))
  }
  const mapBox = el('div', { hidden: true })
  showMap.addEventListener('click', () => {
    mapBox.hidden = !mapBox.hidden
    showMap.classList.toggle('active', !mapBox.hidden)
    if (!mapBox.hidden && !mapBox.childElementCount) {
      const pins = saved.placed.map((p) => {
        const i = inputById(p.id)!
        return { id: p.id, kind: i.kind, label: shortLabel(i.kind, i.n), x: p.x, y: p.y }
      })
      mapBox.append(
        el('h5', { textContent: 'Position inputs' }),
        mapView(pins, true, () => {
          for (const q of pins) {
            const p = saved.placed.find((x) => x.id === q.id)
            if (p) Object.assign(p, { x: q.x, y: q.y })
          }
          persist()
          applyToEmulator()
          for (const inp of rows.querySelectorAll<HTMLInputElement>('input[type=number]')) inp.blur()
          render(true)
        }),
        hint("Drag a pin to set its X and Y in the pixel map's coordinate space.")
      )
    }
  })
  if (mapOpen) showMap.click()
  return el(
    'div',
    {},
    el(
      'div',
      { cls: 'v4btns' },
      pick,
      place,
      el('span', { cls: 'muted small', textContent: `${saved.placed.length} / ${MAX_PLACED}` }),
      showMap
    ),
    mapBox,
    rows
  )
}
let mapOpen = false

// ── the Pixelblaze's configuration ────────────────────────────────────────────────────────────

let devCfg: DeviceControlsConfig | null = null
let devCfgFor = ''
let devError = ''
let devLoading = false

async function loadDevice(force = false): Promise<void> {
  const dev = connection.device()
  if (!dev || (!force && devCfgFor === dev.address) || devLoading) return
  devLoading = true
  devError = ''
  render()
  try {
    devCfg = await api().device_controls_config(dev.address)
    devCfgFor = dev.address
  } catch (e) {
    devError = `Couldn't read its controls: ${message(e)}`
    devCfg = null
  } finally {
    devLoading = false
  }
  render()
}

async function saveDevSetting(changes: Record<string, number>, msg: HTMLElement): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  msg.textContent = 'Saving…'
  msg.className = 'v4hint'
  try {
    await api().device_set_settings(dev.address, changes)
    if (devCfg) Object.assign(devCfg.settings, changes)
    msg.textContent = 'Setting saved.'
    msg.className = 'v4hint ok'
  } catch (e) {
    msg.textContent = `Couldn't save: ${message(e)}`
    msg.className = 'v4hint err'
  }
}

function bindingList(rows: ReturnType<typeof bindingsOf>): HTMLElement {
  if (!rows.length) return hint('No bindings.')
  return el(
    'ul',
    { cls: 'ctlbind' },
    ...rows.map((r) => el('li', {}, el('span', { cls: 'tagx', textContent: triggerText(r) }), ` ${actionText(r)}`))
  )
}

function devHardware(cfg: DeviceControlsConfig): HTMLElement[] {
  const ins = cfg.inputs!
  const out: HTMLElement[] = []
  const lists: [keyof typeof ins, number, string][] = [
    ['buttons', 1, 'Buttons'],
    ['analogs', 2, 'Analog'],
    ['touches', 3, 'Touch'],
    ['rotaries', 4, 'Rotary'],
  ]
  for (const [key, type, title] of lists) {
    const items: HTMLElement[] = []
    // The board's own button is always there (firmware 4's page lists it even when the device keeps no settings
    // for it, which is how a 4.0 unit comes).
    const slots: (unknown | null)[] =
      key === 'buttons' && !ins.buttons[0] ? ['board', ...ins.buttons.slice(1)] : ins[key]
    slots.forEach((cfgIn, slot) => {
      if (!cfgIn) return
      const binds = bindingsOf(cfg, type, slot)
      const summary = el(
        'summary',
        {},
        el('b', { textContent: inputName(type, slot) }),
        el('span', { cls: 'muted small', textContent: `${binds.length} binding${binds.length === 1 ? '' : 's'}` })
      )
      items.push(
        el(
          'div',
          { cls: 'ctlitem' },
          el(
            'details',
            {},
            summary,
            el(
              'div',
              { cls: 'ctlmore' },
              hint(cfgIn === 'board' ? 'The button on the Pixelblaze itself.' : wiring(key, cfgIn as never)),
              bindingList(binds)
            )
          )
        )
      )
    })
    out.push(group(title, items.length, null, ...items))
  }
  return out
}

function devPlacement(cfg: DeviceControlsConfig): HTMLElement {
  const pl = cfg.placements ?? []
  if (!pl.length) return hint('No inputs are placed on its map.')
  const rows = pl.map((p) =>
    el(
      'div',
      { cls: 'ctlplace' },
      el('b', { textContent: inputName(p.inputType, p.slot) }),
      el('span', { textContent: `X ${p.x.toFixed(3)}` }),
      el('span', { textContent: `Y ${p.y.toFixed(3)}` })
    )
  )
  const pins = pl.map((p) => ({
    id: `${p.inputType}:${p.slot}`,
    kind: (['button', 'analog', 'touch', 'rotary'][p.inputType - 1] ?? 'button') as InputKind,
    label: shortLabel(INPUT_TYPES[p.inputType] ?? '?', p.slot),
    x: p.x,
    y: p.y,
  }))
  return el('div', {}, el('div', { cls: 'ctllist' }, ...rows), mapView(pins, false, null))
}

function devDmx(cfg: DeviceControlsConfig): HTMLElement[] {
  const s = cfg.settings
  const msg = hint('')
  const proto = el('select', { id: 'dmx-protocol' })
  for (const [v, t] of DMX_PROTOCOLS) proto.append(el('option', { value: String(v), textContent: t }))
  proto.value = String(s.dmxProtocol ?? 0)
  proto.addEventListener('change', () => {
    const p = Number(proto.value)
    void saveDevSetting(p === 2 && !s.dmxUniverse ? { dmxProtocol: p, dmxUniverse: 1 } : { dmxProtocol: p }, msg).then(
      () => render()
    )
  })
  const out = [field('Protocol', proto)]
  const p = Number(s.dmxProtocol ?? 0)
  const num = (id: string, key: string, min: number, max: number, stepBy = 1) => {
    const e = el('input', { id, type: 'number', min: String(min), max: String(max), step: String(stepBy) })
    e.value = String(s[key] ?? (key === 'dmxStartChannel' ? 1 : 0))
    e.addEventListener('change', () => {
      const v = Math.round(Number(e.value))
      if (Number.isFinite(v) && v >= min && v <= max) void saveDevSetting({ [key]: v }, msg)
      else e.value = String(s[key] ?? '')
    })
    return e
  }
  if (p === 1) {
    const parts = artNetParts(Number(s.dmxUniverse ?? 0))
    const box = el('div', { cls: 'v4btns' })
    const names = ['Net', 'Subnet', 'Universe']
    const maxes = [127, 15, 15]
    const inputs = names.map((n, k) => {
      const e = el('input', { type: 'number', min: '0', max: String(maxes[k]), step: '1', value: String(parts[k]) })
      if (k === 0) e.id = 'dmx-net'
      box.append(el('label', { cls: 'v4inline' }, `${n} `, e))
      return e
    })
    for (const e of inputs)
      e.addEventListener('change', () => {
        const [a, b, c] = inputs.map((x) => Math.round(Number(x.value)) || 0) as [number, number, number]
        void saveDevSetting({ dmxUniverse: artNetAddress(a, b, c) }, msg)
      })
    out.push(field('Port address', box, undefined, 'dmx-net'))
  }
  if (p === 2) out.push(field('Universe', num('dmx-universe', 'dmxUniverse', 1, 63999)))
  if (p !== 0) {
    const pers = el('select', { id: 'dmx-personality' })
    for (const [v, t] of DMX_PERSONALITIES) pers.append(el('option', { value: String(v), textContent: t }))
    pers.value = String(s.dmxPersonality === 2 ? 2 : 1)
    pers.addEventListener('change', () => void saveDevSetting({ dmxPersonality: Number(pers.value) }, msg))
    out.push(
      field('Personality', pers),
      field('Start channel', num('dmx-start-channel', 'dmxStartChannel', 1, 512)),
      field('Timeout, ms', num('dmx-timeout', 'dmxTimeout', 100, 65535, 100))
    )
  }
  out.push(msg)
  return out
}

// ── the page ──────────────────────────────────────────────────────────────────────────────────

let tabs: ReturnType<typeof subTabs> | null = null

function emulatorSections(): HTMLElement[] {
  const fw3 = emuMode() !== 'fw4'
  const hw = section('Hardware', 'Hardware')
  if (fw3)
    hw.append(
      hint(
        'Patterns read these inputs in firmware 4 emulation only: pick Firmware 4 in the header (the emulator runs ' +
          'firmware 3 now). Actions work either way.',
        'warn'
      )
    )
  for (const [kind, title] of KINDS) {
    const list = saved.inputs.filter((i) => i.kind === kind)
    hw.append(group(title, list.length, () => addInput(kind), ...list.map(emuItem)))
  }
  hw.append(
    hint(
      'Press, slide or turn them here (a rotary also turns with the mouse wheel). Place them on the map to let patterns read them.'
    )
  )

  const place = section('Placement', 'Placement', emuPlacement())
  place.append(
    hint(
      "X and Y place the input in the same coordinate space the pixel map renders in, so a pattern can draw at an input's position on any layout."
    )
  )
  const remotes = section(
    'Remotes',
    'Remotes',
    el('div', {
      cls: 'v4box muted',
      textContent: 'The emulator has no radio: WiZmote remotes work with a Pixelblaze.',
    }),
    hint(
      'On a Pixelblaze, a remote is listed here when one of its keys is pressed nearby. Every remote shares one set of bindings.'
    )
  )
  const port = el('input', { type: 'number', placeholder: 'Off', disabled: true })
  const osc = section(
    'OSC',
    'OSC',
    field('OSC port', port, 'The UDP port an OSC controller sends to. Empty or 0 turns the OSC server off.'),
    hint('The emulator has no OSC server; pick a connected Pixelblaze in the header to set up its OSC.')
  )
  const proto = el('select', { disabled: true }, el('option', { textContent: 'Off' }))
  const dmx = section(
    'DMX',
    'DMX',
    field('Protocol', proto),
    hint('The emulator takes no DMX; pick a connected Pixelblaze in the header to set up Art-Net or E1.31 input.')
  )
  return [hw, place, remotes, osc, dmx]
}

function deviceSections(): HTMLElement[] {
  const dev = connection.device()
  const head = el('div', { cls: 'v4btns' })
  const refresh = el('button', { cls: 'btn xs', type: 'button', textContent: '⟳ Read again' })
  refresh.addEventListener('click', () => void loadDevice(true))
  head.append(el('span', { cls: 'v4who', textContent: dev ? `${dev.name} (${dev.address})` : '' }), refresh)
  const note = hint(
    `Inputs, placements, remotes and bindings are shown as the Pixelblaze has them; change those on its own Controls tab${
      dev ? ` (http://${dev.address}/)` : ''
    }. The OSC port and DMX settings can be changed here.`
  )
  const hw = section('Hardware', 'Hardware', head, note)
  if (devLoading || !devCfg) {
    hw.append(hint(devLoading ? 'Reading its controls…' : devError || 'Not read yet.', devError ? 'err' : ''))
    return [hw]
  }
  const cfg = devCfg
  for (const p of cfg.problems) hw.append(hint(p, 'warn'))
  if (!cfg.inputs && dev?.level !== 'v4') {
    hw.append(
      hint(
        `Controls are new in firmware 4; ${dev?.name ?? 'this Pixelblaze'} runs ${dev?.firmware ?? 'older firmware'}.`
      )
    )
    return [hw]
  }
  if (cfg.inputs) hw.append(...devHardware(cfg))
  hw.append(hint('With forward, the action is also sent to the leader while following.'))

  const place = section('Placement', 'Placement', devPlacement(cfg))
  place.append(
    hint(
      "X and Y place the input in the same coordinate space the pixel map renders in, so a pattern can draw at an input's position on any layout. An unbound placement's input has been removed and the controller skips it."
    )
  )
  const rem = cfg.remotes ?? []
  const remotes = section(
    'Remotes',
    'Remotes',
    rem.length
      ? el(
          'div',
          { cls: 'ctllist' },
          ...rem.map((r) =>
            el(
              'div',
              { cls: 'ctlplace' },
              el('b', { textContent: remoteTypeName(r.type) }),
              el('span', { cls: 'muted', textContent: r.mac })
            )
          )
        )
      : el('div', { cls: 'v4box muted', textContent: 'Press a key on a remote nearby to list it on its own page.' }),
    hint('Every remote shares one set of bindings:'),
    bindingList(remoteBindings(cfg))
  )
  const msg = hint('')
  const port = el('input', { id: 'osc-port', type: 'number', min: '0', max: '65535', step: '1', placeholder: 'Off' })
  port.value = cfg.settings.oscPort ? String(cfg.settings.oscPort) : ''
  port.addEventListener('change', () => {
    const v = port.value === '' ? 0 : Number(port.value)
    if (Number.isInteger(v) && v >= 0 && v <= 65535) void saveDevSetting({ oscPort: v }, msg)
  })
  const addrs = cfg.routes?.addresses ?? []
  const osc = section(
    'OSC',
    'OSC',
    field('OSC port', port, 'The UDP port an OSC controller sends to. Empty or 0 turns the OSC server off.'),
    msg,
    el('h5', { textContent: 'Custom addresses' }),
    addrs.length
      ? el(
          'div',
          { cls: 'ctllist' },
          ...addrs.map((a, k) =>
            el(
              'div',
              { cls: 'ctlitem' },
              el(
                'details',
                {},
                el(
                  'summary',
                  {},
                  el('b', { textContent: `/${a.address}` }),
                  el('span', { cls: 'tagx', textContent: a.type || '?' })
                ),
                el('div', { cls: 'ctlmore' }, bindingList(addressBindings(cfg, k)))
              )
            )
          )
        )
      : hint('None.'),
    hint('Method addresses such as slider/0/set work without an entry here.')
  )
  const dmx = section('DMX', 'DMX', ...devDmx(cfg))
  return [hw, place, remotes, osc, dmx]
}

function render(keepMap = false): void {
  const body = $('ctlBody')
  const y = window.scrollY
  // Keep "Position on map" open across a redraw.
  mapOpen = keepMap || (body.querySelector<HTMLElement>('.ctlmap')?.offsetParent ?? null) !== null
  body.replaceChildren(...(onDevice() ? deviceSections() : emulatorSections()))
  window.scrollTo({ top: y })
  tabs?.refresh()
}

export function setupControlsTab(): void {
  applyToEmulator()
  const page = $('tab-controls')
  tabs = subTabs(page, $('ctlSubtabs'))
  const follow = () => {
    if (onDevice()) void loadDevice()
    render()
  }
  onTargetChange(follow)
  if (isDesktop())
    connection.onChange((dev) => {
      if (!dev) {
        devCfg = null
        devCfgFor = ''
      }
      if (onDevice() && !page.hidden) void loadDevice()
    })
  new MutationObserver(() => {
    if (page.hidden) return
    if (onDevice()) void loadDevice()
    render()
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] })
  render()
}
