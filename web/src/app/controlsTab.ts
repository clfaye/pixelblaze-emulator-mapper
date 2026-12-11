// Controls tab, laid out as firmware 4's: sub-tabs Hardware, Placement, Remotes, OSC and DMX over one column.
//
// Emulator target: the emulator's own placed inputs. Add buttons, analog inputs, touch pads and rotary encoders,
// place them on the map (drag their pins), then press, slide or turn them here: patterns read them with
// buttonIsDown(), analog(), touch(), rotary() and the rest (firmware 4 emulation; see engine/inputs.ts). Each input
// can also be bound to an action (next pattern, brightness...). They are kept in this browser's storage.
//
// Pixelblaze target: the Pixelblaze's own configuration, edited as on its own Controls tab (deviceControlsEdit.ts:
// inputs, bindings, placements, remotes, OSC addresses; saved half a second after each edit). The OSC port and DMX
// settings are ordinary settings.

import { type InputKind, type PlacedInput } from '../engine/index.ts'
import { api, isDesktop, message } from './bridge.ts'
import { connection } from './connection.ts'
import { DMX_PERSONALITIES, DMX_PROTOCOLS, artNetAddress, artNetParts } from './deviceControls.ts'
import { $, el } from './dom.ts'
import { liveFrame } from './liveView.ts'
import { following } from './followerMode.ts'
import { actionsFor, runAction } from './emuActions.ts'
import { emuMode } from './emuFirmware.ts'
import { analogPin, inputOnlyPin, pinsOf, touchPin } from './emuHardware.ts'
import { boardModel, hw, onHardwareChange, setInputPins } from './hardwareStore.ts'
import { emu } from './runtime.ts'
import { onDevice, onTargetChange } from './target.ts'
import { field, hint, section, subTabs } from './v4sections.ts'
import {
  controlsModelNow,
  controlsState,
  forgetControls,
  hardwareBlocks,
  loadControls,
  oscAddressesBlock,
  placementBlock,
  remotesBlock,
  setupDeviceControlsEdit,
  setupLiveReadings,
} from './deviceControlsEdit.ts'

// ── the emulator's inputs ─────────────────────────────────────────────────────────────────────

interface EmuInput {
  id: string
  kind: InputKind
  /** Its number among inputs of its kind ("Button 2"). */
  n: number
  holdMs: number
  action: string
  level: number
  /** What it's wired to, as firmware 4 sets an input up: its pin (a rotary: two), or a sensor-board channel (analog),
   * and for a button its pull and invert (pressed reads LOW with invert on, as a button to ground). */
  wiring?: Wiring
}
interface Wiring {
  pin?: number
  pinB?: number
  /** Analog only: a sensor-board channel (0..4 for A0..A4) instead of a pin. */
  board?: number
  pullUp?: boolean
  pullDown?: boolean
  invert?: boolean
  debounceMs?: number
  swap?: boolean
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
/** What each kind of input can be bound to (emuActions.ts: firmware 4's actions, by their OSC addresses). */
const NONE: [string, string] = ['none', 'None: only patterns read it']
const ACTIONS: Record<InputKind, [string, string][]> = {
  button: [NONE, ...actionsFor('press').map((a): [string, string] => [a.method, `${a.label} (on click)`])],
  analog: [NONE, ...actionsFor('level').map((a): [string, string] => [a.method, a.label])],
  touch: [NONE, ...actionsFor('level').map((a): [string, string] => [a.method, a.label])],
  rotary: [NONE, ...actionsFor('steps').map((a): [string, string] => [a.method, `${a.label} per detent`])],
}
/** Actions saved before the full list: what they are now. */
const OLD_ACTIONS: Record<string, string> = { next: 'seq/next', prev: 'seq/prev', pattern: 'seq/step' }
/** How far one detent of a rotary moves a level (counts move by 1). */
const DETENT_LEVEL = 0.05

/** Run an input's binding: a click, a new level, or detents turned. */
export function runBinding(action: string, kind: InputKind, value: number): void {
  if (action === 'none') return
  if (kind === 'button') runAction(action)
  else if (kind === 'rotary') {
    const counts = /^(seq|palette|number)\//.test(action)
    runAction(action, [counts ? value : value * DETENT_LEVEL], [counts])
  } else runAction(action, [value], [false])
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
/** Pins the inputs use, but for ``skip``. */
function pinsTaken(skip?: EmuInput): Set<number> {
  const out = new Set<number>()
  for (const x of saved.inputs) {
    if (x === skip || !x.wiring) continue
    if (x.wiring.pin !== undefined) out.add(x.wiring.pin)
    if (x.wiring.pinB !== undefined) out.add(x.wiring.pinB)
  }
  return out
}

/** Firmware 4's defaults for a new input on this board (its controlsModel newInput): a button on the first free pin
 * with a pull-up (none on input-only pins) and invert on, debounce 30 ms; an analog input on a free analog pin, else
 * a sensor-board channel; a touch input on a free touch pin; a rotary on two free pins with pull-ups. */
function defaultWiring(kind: InputKind, skip?: EmuInput): Wiring {
  const taken = pinsTaken(skip)
  const free = pinsOf(boardModel()).filter((p) => !taken.has(p))
  if (kind === 'button') {
    const pin = free[0]
    return pin === undefined ? {} : { pin, pullUp: !inputOnlyPin(pin), pullDown: false, invert: true, debounceMs: 30 }
  }
  if (kind === 'analog') {
    const pin = free.find(analogPin)
    return pin === undefined ? { board: 0 } : { pin }
  }
  if (kind === 'touch') {
    const pin = free.find(touchPin)
    return pin === undefined ? {} : { pin }
  }
  const [a, b] = free
  return a === undefined || b === undefined
    ? {}
    : { pin: a, pinB: b, swap: false, pullUp: !inputOnlyPin(a) && !inputOnlyPin(b) }
}

/** What each input does to its pins now, for the emulator (a pressed button, a level). */
function syncPins(): void {
  const pins = new Map<number, { digital?: number; analog?: number; touch?: number }>()
  const has = new Set(pinsOf(boardModel()))
  for (const i of saved.inputs) {
    const w = i.wiring
    if (!w) continue
    if (i.kind === 'button' && w.pin !== undefined && has.has(w.pin)) {
      const down = emu.inputs.isDown(i.id)
      const active = w.invert ? 0 : 1
      const rest = w.pullUp ? 1 : w.pullDown ? 0 : 1 - active
      pins.set(w.pin, { digital: down ? active : rest })
    } else if (i.kind === 'analog' && w.pin !== undefined && has.has(w.pin)) pins.set(w.pin, { analog: i.level })
    else if (i.kind === 'analog' && w.board !== undefined) {
      if (hw.analog[w.board] !== i.level) {
        hw.analog[w.board] = i.level // the sensor board's channel follows the input, and so does analogInputs
      }
    } else if (i.kind === 'touch' && w.pin !== undefined && has.has(w.pin)) pins.set(w.pin, { touch: i.level })
    else if (i.kind === 'rotary' && w.pin !== undefined && w.pinB !== undefined && w.pullUp)
      for (const p of [w.pin, w.pinB]) if (has.has(p)) pins.set(p, { digital: 1 }) // at rest between detents
  }
  setInputPins(pins)
}

/** The input wired to a pin (for the Input emulator's Pins section), if any. */
export function inputOnPin(pin: number): LiveInput | undefined {
  const i = saved.inputs.find((x) => x.wiring?.pin === pin || x.wiring?.pinB === pin)
  return i ? makeLive(i) : undefined
}

/** The analog input on a sensor-board channel (A0..A4), if any. */
export function inputOnBoardChannel(ch: number): LiveInput | undefined {
  const i = saved.inputs.find((x) => x.kind === 'analog' && x.wiring?.board === ch && x.wiring.pin === undefined)
  return i ? makeLive(i) : undefined
}

for (const i of saved.inputs) {
  if (!i.wiring) i.wiring = defaultWiring(i.kind, i)
  if (OLD_ACTIONS[i.action]) i.action = OLD_ACTIONS[i.action]
  if (i.action === 'brightness') i.action = i.kind === 'rotary' ? 'brightness/step' : 'brightness/set'
}
if (saved.inputs.some((i) => i.wiring)) persist() // inputs from before pins got theirs: keep them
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

/** The live control: press a button, slide an analog or touch level, turn a rotary. */
function liveControl(i: EmuInput): HTMLElement {
  const live = makeLive(i)
  if (i.kind === 'button') {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: 'Press' })
    b.title = 'Hold the mouse down to hold the button'
    const up = () => {
      live.release()
      b.classList.remove('active')
    }
    b.addEventListener('pointerdown', (e) => {
      try {
        b.setPointerCapture(e.pointerId)
      } catch {
        /* not a live pointer */
      }
      live.press()
      b.classList.add('active')
    })
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    return b
  }
  if (i.kind === 'rotary') {
    const l = el('button', { cls: 'btn xs', type: 'button', textContent: '⟲', title: 'Turn one detent back' })
    const r = el('button', { cls: 'btn xs', type: 'button', textContent: '⟳', title: 'Turn one detent forward' })
    l.addEventListener('click', () => live.turn(-1))
    r.addEventListener('click', () => live.turn(1))
    const box = el('span', { cls: 'v4btns' }, l, r)
    box.addEventListener('wheel', (e) => {
      e.preventDefault()
      live.turn(e.deltaY < 0 ? 1 : -1)
    })
    return box
  }
  const s = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(i.level) })
  s.title = 'Its level (0 to 1)'
  s.addEventListener('input', () => live.setLevel(Number(s.value)))
  return s
}

/** One of the emulator's inputs as the Input emulator drives it: press and release (a click runs its binding),
 * set a level, turn detents; where it's placed (null: not placed) and how a pattern reads it. */
export interface LiveInput {
  id: string
  kind: InputKind
  name: string
  where: { x: number; y: number } | null
  reads: string
  action: string
  level(): number
  isDown(): boolean
  press(): void
  release(): void
  setLevel(v: number): void
  turn(d: number): void
  /** What it's wired to: "pin 26", "pins 25 and 26", "sensor A1", or "" when it has no pin on this board. */
  wiredTo: string
  /** Detents turned since the page opened (a rotary's position, for the map panel). */
  turns(): number
}

const pressedAt = new Map<string, number>()

const turned = new Map<string, number>()

export function liveInputs(): LiveInput[] {
  return saved.inputs.map(makeLive)
}

/** What an input is wired to, in words ('' when its pin isn't on this board). */
function wiredText(i: EmuInput): string {
  const w = i.wiring
  const has = new Set(pinsOf(boardModel()))
  if (!w) return ''
  if (i.kind === 'analog' && w.pin === undefined && w.board !== undefined) return `sensor A${w.board}`
  if (i.kind === 'rotary' && w.pin !== undefined && w.pinB !== undefined)
    return has.has(w.pin) && has.has(w.pinB) ? `pins ${w.pin} and ${w.pinB}` : ''
  return w.pin !== undefined && has.has(w.pin) ? `pin ${w.pin}` : ''
}

function makeLive(i: EmuInput): LiveInput {
  {
    const idx = patternIndex(i)
    const p = saved.placed.find((x) => x.id === i.id)
    return {
      id: i.id,
      kind: i.kind,
      name: nameOf(i),
      where: p ? { x: p.x, y: p.y } : null,
      reads: idx < 0 ? 'not placed: patterns can’t read it' : `${i.kind}(${idx})`.replace('button(', 'buttonIsDown('),
      action: i.action === 'none' ? '' : (ACTIONS[i.kind].find((x) => x[0] === i.action)?.[1] ?? ''),
      level: () => i.level,
      isDown: () => emu.inputs.isDown(i.id),
      wiredTo: wiredText(i),
      turns: () => turned.get(i.id) ?? 0,
      press() {
        if (emu.inputs.isDown(i.id)) return
        pressedAt.set(i.id, performance.now())
        emu.inputs.press(i.id)
        syncPins()
      },
      release() {
        const at = pressedAt.get(i.id)
        if (at === undefined) return
        pressedAt.delete(i.id)
        emu.inputs.release(i.id)
        syncPins()
        if (!i.holdMs || performance.now() - at < i.holdMs) runBinding(i.action, 'button', 1)
      },
      setLevel(v: number) {
        i.level = Math.max(0, Math.min(1, v))
        emu.inputs.setLevel(i.id, i.level)
        syncPins()
        runBinding(i.action, i.kind, i.level)
        persistSoon()
      },
      turn(d: number) {
        emu.inputs.turn(i.id, d)
        turned.set(i.id, (turned.get(i.id) ?? 0) + d)
        runBinding(i.action, 'rotary', d)
      },
    }
  }
}

let persistTimer = 0
function persistSoon(): void {
  clearTimeout(persistTimer)
  persistTimer = window.setTimeout(persist, 400)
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
  more.append(...wiringFields(i))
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

/** Its wiring, as firmware 4's input editor has it: the pin (a rotary: two; an analog input: or a sensor-board
 * channel), and a button's pull-up, pull-down, invert and debounce. */
function wiringFields(i: EmuInput): HTMLElement[] {
  const w = (i.wiring ??= {})
  const changed = () => {
    persist()
    syncPins()
    render()
  }
  const taken = pinsTaken(i)
  const fits = (p: number) => (i.kind === 'analog' ? analogPin(p) : i.kind === 'touch' ? touchPin(p) : true)
  const pinSelect = (
    value: number | undefined,
    set: (p: number | undefined) => void,
    extra: [string, string][] = []
  ) => {
    const s = el('select')
    for (const [v, t] of extra) s.append(el('option', { value: v, textContent: t }))
    for (const p of pinsOf(boardModel()).filter(fits))
      s.append(
        el('option', {
          value: String(p),
          textContent: `Pin ${p}${inputOnlyPin(p) ? ' (input only)' : ''}${taken.has(p) ? ' (in use)' : ''}`,
        })
      )
    s.value = value === undefined ? (extra[0]?.[0] ?? '') : String(value)
    s.addEventListener('change', () => set(/^\d+$/.test(s.value) ? Number(s.value) : undefined))
    return s
  }
  const out: HTMLElement[] = []
  const missing = (p: number | undefined) => p !== undefined && !pinsOf(boardModel()).includes(p)
  if (i.kind === 'analog') {
    const src = pinSelect(
      w.pin,
      (p) => {
        if (p === undefined) {
          delete w.pin
          w.board = Number(src.value.slice(1))
        } else {
          w.pin = p
          delete w.board
        }
        changed()
      },
      [0, 1, 2, 3, 4].map((k): [string, string] => [`A${k}`, `Sensor board A${k}`])
    )
    if (w.pin === undefined) src.value = `A${w.board ?? 0}`
    out.push(field('Source', src, 'An analog pin of the board, or one of the sensor board’s analog inputs.'))
  } else if (i.kind === 'rotary') {
    out.push(
      field(
        'Pin A',
        pinSelect(w.pin, (p) => ((w.pin = p), changed()))
      ),
      field(
        'Pin B',
        pinSelect(w.pinB, (p) => ((w.pinB = p), changed()))
      )
    )
    const swap = el('input', { type: 'checkbox', checked: !!w.swap })
    swap.addEventListener('change', () => ((w.swap = swap.checked), changed()))
    const up = el('input', { type: 'checkbox', checked: !!w.pullUp })
    up.addEventListener('change', () => ((w.pullUp = up.checked), changed()))
    out.push(el('label', { cls: 'v4check' }, swap, ' Swap direction'), el('label', { cls: 'v4check' }, up, ' Pull-ups'))
  } else {
    out.push(
      field(
        'Pin',
        pinSelect(w.pin, (p) => ((w.pin = p), changed()))
      )
    )
  }
  if (i.kind === 'button') {
    const box = (label: string, key: 'pullUp' | 'pullDown' | 'invert', title: string) => {
      const b = el('input', { type: 'checkbox', checked: !!w[key] })
      b.addEventListener('change', () => {
        w[key] = b.checked
        if (key === 'pullUp' && b.checked) w.pullDown = false
        if (key === 'pullDown' && b.checked) w.pullUp = false
        changed()
      })
      const l = el('label', { cls: 'v4check' }, b, ` ${label}`)
      l.title = title
      return l
    }
    const deb = el('input', { type: 'number', min: '0', max: '255', step: '1', value: String(w.debounceMs ?? 30) })
    deb.addEventListener(
      'change',
      () => ((w.debounceMs = Math.max(0, Math.min(255, Math.round(Number(deb.value) || 0)))), persist())
    )
    out.push(
      el(
        'div',
        { cls: 'v4btns' },
        box('Pull-up', 'pullUp', 'The pin reads HIGH when nothing pulls it down'),
        box('Pull-down', 'pullDown', 'The pin reads LOW when nothing pulls it up'),
        box('Invert', 'invert', 'Pressed reads LOW (a button to ground, with a pull-up)')
      ),
      field('Debounce ms', deb, 'Kept as firmware 4 does; the emulator’s presses don’t bounce.')
    )
  }
  if (missing(w.pin) || missing(w.pinB))
    out.push(
      hint(
        `This board has no pin ${missing(w.pin) ? w.pin : w.pinB}: pick another (the board is set on the Input emulator tab).`,
        'warn'
      )
    )
  else if ([w.pin, w.pinB].some((p) => p !== undefined && taken.has(p)))
    out.push(hint('Another input uses this pin too.', 'warn'))
  return out
}

function addInput(kind: InputKind): void {
  const n = Math.max(0, ...saved.inputs.filter((i) => i.kind === kind).map((i) => i.n)) + 1
  const id = `${kind}${n}-${Date.now().toString(36)}`
  saved.inputs.push({
    id,
    kind,
    n,
    holdMs: kind === 'button' ? 1000 : 0,
    action: 'none',
    level: 0,
    wiring: defaultWiring(kind),
  })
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
  // The pixels, coloured as they are now: the emulator's, or the Pixelblaze's own map and LEDs (live view).
  const dev = onDevice() ? liveFrame() : null
  const nm = dev?.geom.normMap ?? emu.normMap
  const cols = dev ? dev.colors : emu.colors
  const count = dev?.geom.normMap ? Math.min(dev.geom.pixels, Math.floor(nm.length / 3)) : emu.pixelCount
  const live = !onDevice() || !!dev
  for (let k = 0; k < count; k++) {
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
    const down = p.kind === 'button' && !onDevice() && emu.inputs.isDown(p.id)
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

async function saveDevSetting(changes: Record<string, number>, msg: HTMLElement): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  msg.textContent = 'Saving…'
  msg.className = 'v4hint'
  try {
    await api().device_set_settings(dev.address, changes)
    const m = controlsModelNow()
    if (m) Object.assign(m.settings, changes)
    msg.textContent = 'Setting saved.'
    msg.className = 'v4hint ok'
  } catch (e) {
    msg.textContent = `Couldn't save: ${message(e)}`
    msg.className = 'v4hint err'
  }
}

function devDmx(cfg: { settings: Record<string, number> }): HTMLElement[] {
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
  if (following()) out.push(hint('It follows a leader (group sync), so it ignores DMX sent to it directly.', 'warn'))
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
      field(
        'Personality',
        pers,
        (() => {
          // The documentation's layouts: 18 channels at 8 bit, 30 at 16 bit (coarse and fine pairs).
          const n = s.dmxPersonality === 2 ? 30 : 18
          const first = Number(s.dmxStartChannel ?? 1)
          return `Uses ${n} channels: ${first} to ${first + n - 1}; the next fixture can start at ${first + n}.`
        })()
      ),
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
  refresh.addEventListener('click', () => void loadControls(true))
  head.append(el('span', { cls: 'v4who', textContent: dev ? `${dev.name} (${dev.address})` : '' }), refresh)
  const hw = section('Hardware', 'Hardware', head)
  const st = controlsState()
  if (st.loading || !st.model) {
    hw.append(hint(st.loading ? 'Reading its controls…' : st.error || 'Not read yet.', st.error ? 'err' : ''))
    return [hw]
  }
  const cfg = st.model
  for (const p of cfg.problems) hw.append(hint(p, 'warn'))
  if (!cfg.inputs || !cfg.routes) {
    hw.append(
      hint(
        dev?.level !== 'v4'
          ? `Controls are new in firmware 4; ${dev?.name ?? 'this Pixelblaze'} runs ${dev?.firmware ?? 'older firmware'}.`
          : 'It sent no controls configuration; try Read again.'
      )
    )
    return [hw]
  }
  hw.append(...hardwareBlocks())
  const place = section('Placement', 'Placement', placementBlock())
  place.append(
    hint(
      "X and Y place the input in the same coordinate space the pixel map renders in, so a pattern can draw at an input's position on any layout. An unbound placement's input has been removed and the controller skips it."
    )
  )
  const remotes = section('Remotes', 'Remotes', remotesBlock())
  const msg = hint('')
  const port = el('input', { id: 'osc-port', type: 'number', min: '0', max: '65535', step: '1', placeholder: 'Off' })
  port.value = cfg.settings.oscPort ? String(cfg.settings.oscPort) : ''
  port.addEventListener('change', () => {
    const v = port.value === '' ? 0 : Number(port.value)
    if (Number.isInteger(v) && v >= 0 && v <= 65535) void saveDevSetting({ oscPort: v }, msg)
  })
  const osc = section(
    'OSC',
    'OSC',
    field('OSC port', port, 'The UDP port an OSC controller sends to. Empty or 0 turns the OSC server off.'),
    msg,
    el('h5', { textContent: 'Custom addresses' }),
    oscAddressesBlock(),
    hint(
      'Addresses an OSC controller sends to, written without the leading slash. A trigger runs its bindings on a message with no argument or a nonzero one, and ignores a zero. A float passes its value to the binding. An integer passes it as a whole number. Method addresses such as slider/0/set work without an entry here.'
    )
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
  syncPins()
  // Another board (the Input emulator tab): its pins differ, so the inputs' pins are checked and drawn again.
  let model = boardModel()
  onHardwareChange(() => {
    if (boardModel() === model) return
    model = boardModel()
    syncPins()
    render()
  })
  const page = $('tab-controls')
  tabs = subTabs(page, $('ctlSubtabs'))
  setupDeviceControlsEdit({ group, mapView, hint, rerender: () => render() })
  setupLiveReadings(() => onDevice() && !page.hidden)
  const follow = () => {
    if (onDevice()) void loadControls()
    render()
  }
  onTargetChange(follow)
  if (isDesktop())
    connection.onChange((dev) => {
      if (!dev) forgetControls()
      if (onDevice() && !page.hidden) void loadControls()
    })
  new MutationObserver(() => {
    if (page.hidden) return
    if (onDevice()) void loadControls()
    render()
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] })
  render()
}
