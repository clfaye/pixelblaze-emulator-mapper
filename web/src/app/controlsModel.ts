// Firmware 4's Controls tab rules, as its own page (4.0) has them: the binding methods and how their values are stored,
// which actions each kind of input offers, the defaults for new inputs, bindings and remotes, the board's pins, and
// the checks on OSC addresses. The editable model is device/inputs.py's ``model`` (the page's own field names). No
// page here, so it can be tested on its own; deviceControlsEdit.ts draws it.

export interface ButtonIn {
  sourceType: number // 1 GPIO, 2 over an analog input, 3 over a touch input
  source1: number // the GPIO pin, or the analog/touch slot
  invert: boolean
  pullUp: boolean
  pullDown: boolean
  debounceMs: number
  holdMs100: number // hold time in tenths of a second, 0 off
  threshold: number // 0..1, for a button over an analog or touch input
}
export interface LevelIn {
  sourceType: number // 1 ADC / touch pin, 2 sensor board channel
  source1: number
  invert: boolean
  clamp: boolean
  quantize: number
  hysteresis: number
  filterMs: number
  scale: number
  offset: number
}
export interface RotaryIn {
  sourceType: number
  source1: number // pin A
  source2: number // pin B
  swap: boolean
  pullUp: boolean
}
export interface RouteRow {
  source: { kind: number; key: number; slot: number }
  method: { kind: number; n: number; compOrOp: number; flags: number }
  value: number[] // 6 bytes
}
export interface Placement {
  inputType: number
  slot: number
  x: number
  y: number
  z: number
}
export interface RemoteSlot {
  mac: string
  type: number
  flags: number
}
export interface OtherSection {
  kind: number
  count: number
  size: number
  data: string
}
export interface ControlsModel {
  placements: Placement[] | null
  remotes: (RemoteSlot | null)[] | null
  routes: { rows: RouteRow[]; addresses: { address: string; type: string }[]; otherSections: OtherSection[] } | null
  inputs: {
    buttons: (ButtonIn | null)[]
    analogs: (LevelIn | null)[]
    touches: (LevelIn | null)[]
    rotaries: (RotaryIn | null)[]
    otherSections: OtherSection[]
  } | null
  problems: string[]
  boardType?: string | null
  settings: Record<string, number>
}

export const MAX_SLOTS = 16
export const MAX_REMOTES = 8
export const MAX_ROWS = 255

/** Source kinds of a binding row. */
export const SRC = { button: 1, remote: 2, analog: 3, touch: 4, rotary: 5, osc: 6 } as const
/** Input types (placements, and frame sections): 1 button, 2 analog, 3 touch, 4 rotary. */
export const INPUT_KINDS = [
  { type: 1, key: 'buttons', title: 'Buttons', name: 'Button', src: SRC.button, pinShape: 'circle' },
  { type: 2, key: 'analogs', title: 'Analog', name: 'Analog', src: SRC.analog, pinShape: 'square' },
  { type: 3, key: 'touches', title: 'Touch', name: 'Touch', src: SRC.touch, pinShape: 'diamond' },
  { type: 4, key: 'rotaries', title: 'Rotary', name: 'Rotary', src: SRC.rotary, pinShape: 'triangle' },
] as const
export type InputKey = (typeof INPUT_KINDS)[number]['key']

/** "Board button", "Analog 0"... */
export function inputLabel(type: number, slot: number): string {
  if (type === 1 && slot === 0) return 'Board button'
  return `${INPUT_KINDS.find((k) => k.type === type)?.name ?? 'Input'} ${slot}`
}

// ── methods (what a binding does) ──

type Arg = 'f' | 'i' | 'fff' | ''
export const METHODS: Record<number, { address: string; arg: Arg }> = {
  1: { address: 'power/on', arg: '' },
  2: { address: 'power/on_visible', arg: '' },
  3: { address: 'power/off', arg: '' },
  4: { address: 'power/toggle', arg: '' },
  5: { address: 'brightness/set', arg: 'f' },
  6: { address: 'brightness/step', arg: 'f' },
  7: { address: 'speed/set', arg: 'f' },
  8: { address: 'speed/step', arg: 'f' },
  9: { address: 'seq/next', arg: '' },
  10: { address: 'seq/prev', arg: '' },
  11: { address: 'seq/pos', arg: 'i' },
  12: { address: 'seq/mode', arg: 'i' },
  13: { address: 'palette/off', arg: '' },
  14: { address: 'palette/cycle', arg: '' },
  15: { address: 'palette/next', arg: '' },
  16: { address: 'palette/set', arg: 'i' },
  17: { address: 'palette/step', arg: 'i' },
  18: { address: 'slider/N/set', arg: 'f' },
  19: { address: 'slider/N/step', arg: 'f' },
  20: { address: 'number/N/set', arg: 'f' },
  21: { address: 'number/N/step', arg: 'f' },
  22: { address: 'toggle/N/set', arg: 'i' },
  23: { address: 'toggle/N/toggle', arg: '' },
  24: { address: 'color/N/rgb', arg: 'fff' },
  25: { address: 'color/N/hsv', arg: 'fff' },
  26: { address: 'trigger/N', arg: '' },
  27: { address: 'power/set', arg: 'i' },
  28: { address: 'seq/step', arg: 'i' },
  29: { address: 'seq/run/set', arg: 'i' },
  30: { address: 'seq/run/toggle', arg: '' },
}

/** The Action menu: label, and the method for each mode the action has. */
export interface Action {
  id: string
  label: string
  set?: number
  step?: number
  up?: number
  down?: number
  toggle?: number
  hasN?: boolean
  editor?: 'level' | 'speed' | 'number' | 'toggle' | 'palette' | 'item' | 'mode' | 'rgb' | 'hsv'
}
export const ACTIONS: Action[] = [
  { id: 'powerOn', label: 'Power on', set: 1 },
  { id: 'powerOnVisible', label: 'Power on, visible', set: 2 },
  { id: 'powerOff', label: 'Power off', set: 3 },
  { id: 'powerToggle', label: 'Power toggle', set: 4 },
  { id: 'powerSet', label: 'Power set', set: 27, editor: 'toggle' },
  { id: 'brightness', label: 'Brightness', set: 5, step: 6, editor: 'level' },
  { id: 'speed', label: 'Speed', set: 7, step: 8, editor: 'speed' },
  { id: 'sequencer', label: 'Sequencer', set: 11, step: 28, up: 9, down: 10, editor: 'item' },
  { id: 'sequencerMode', label: 'Sequencer mode', set: 12, editor: 'mode' },
  { id: 'sequencerRun', label: 'Sequencer run', set: 29, toggle: 30, editor: 'toggle' },
  { id: 'palette', label: 'Palette', set: 16, step: 17, editor: 'palette' },
  { id: 'paletteNext', label: 'Palette next', set: 15 },
  { id: 'slider', label: 'Slider', set: 18, step: 19, hasN: true, editor: 'level' },
  { id: 'number', label: 'Number', set: 20, step: 21, hasN: true, editor: 'number' },
  { id: 'toggle', label: 'Toggle', set: 22, toggle: 23, hasN: true, editor: 'toggle' },
  { id: 'colorRgb', label: 'Color, RGB', set: 24, hasN: true, editor: 'rgb' },
  { id: 'colorHsv', label: 'Color, HSV', set: 25, hasN: true, editor: 'hsv' },
  { id: 'trigger', label: 'Trigger', set: 26, hasN: true },
]

/** Which action and mode a stored method belongs to (palette off/cycle are the Palette action's set). */
export function actionOf(kind: number): { action: Action; mode: Mode } | null {
  if (kind === 13 || kind === 14) return { action: ACTIONS.find((a) => a.id === 'palette')!, mode: 'set' }
  for (const a of ACTIONS)
    for (const m of ['set', 'step', 'up', 'down', 'toggle'] as const)
      if (a[m] === kind) return { action: a, mode: m === 'step' ? 'up' : m }
  return null
}
export type Mode = 'set' | 'up' | 'down' | 'toggle'

/** Button keys (events). The board button offers click and doubleClick only. */
export const BUTTON_KEYS: [number, string][] = [
  [0, 'click'],
  [1, 'hold'],
  [2, 'release'],
  [3, 'down'],
  [4, 'up'],
  [5, 'isDown'],
  [6, 'isHeld'],
  [7, 'doubleClick'],
]

/** Edge sources fire once (a click, a remote key, an OSC trigger); level sources follow a value (an analog, a held
 * button); delta sources add up (a rotary's turns). This decides which actions and editors a binding offers. */
export type SourceClass = 'edge' | 'level' | 'delta'
export function sourceClass(kind: number, key: number, oscType = ''): SourceClass {
  if (kind === SRC.button) return key === 5 || key === 6 ? 'level' : 'edge'
  if (kind === SRC.analog || kind === SRC.touch) return 'level'
  if (kind === SRC.rotary) return 'delta'
  if (kind === SRC.osc) return oscType === 'I' ? 'edge' : 'level'
  return 'edge'
}

const takesValue = (kind: number | undefined) => kind !== undefined && METHODS[kind]?.arg !== 'fff'
/** The actions a source of this class can drive. */
export function actionsFor(cls: SourceClass): Action[] {
  if (cls === 'edge') return ACTIONS
  if (cls === 'delta') return ACTIONS.filter((a) => a.step !== undefined && ['f', 'i'].includes(METHODS[a.step]!.arg))
  // level: a method taking one number, or none
  return ACTIONS.filter((a) => a.set !== undefined && takesValue(a.set))
}

// ── values (6 bytes) ──

export function encodeValue(kind: number, v: number | number[]): number[] {
  const arg = METHODS[kind]?.arg ?? ''
  const b = new DataView(new ArrayBuffer(6))
  if (arg === 'f') b.setFloat32(0, Number(v), true)
  else if (arg === 'i') b.setInt32(0, Math.round(Number(v)), true)
  else if (arg === 'fff') {
    const a = Array.isArray(v) ? v : [0, 0, 0]
    for (let k = 0; k < 3; k++) b.setUint16(2 * k, Math.round(65535 * Math.max(0, Math.min(1, a[k] ?? 0))), true)
  }
  return [...new Uint8Array(b.buffer)]
}

export function decodeValue(kind: number, bytes: number[]): number | number[] {
  const arg = METHODS[kind]?.arg ?? ''
  const b = new DataView(new Uint8Array([...bytes, 0, 0, 0, 0, 0, 0].slice(0, 6)).buffer)
  if (arg === 'f') return b.getFloat32(0, true)
  if (arg === 'i') return b.getInt32(0, true)
  if (arg === 'fff') return [0, 1, 2].map((k) => b.getUint16(2 * k, true) / 65535)
  return 0
}

/** The default value an editor starts from for a method. */
export function defaultValue(kind: number): number | number[] {
  if (kind === 24) return [1, 1, 1]
  if (kind === 25) return [0, 0, 1]
  if ([5, 7, 18].includes(kind)) return 0.5
  if (kind === 22 || kind === 27 || kind === 29) return 1
  if ([6, 8, 19, 21].includes(kind)) return 0.1
  if ([17, 28].includes(kind)) return 1
  return 0
}

export function row(source: RouteRow['source'], kind: number, n = 0, value?: number | number[], flags = 0): RouteRow {
  return {
    source: { ...source },
    method: { kind, n, compOrOp: 0, flags },
    value: encodeValue(kind, value ?? defaultValue(kind)),
  }
}

/** A new binding's row, by source class (firmware 4: edge, Sequencer next; level, Slider 0 at 0.5; delta,
 * Brightness step +0.1). */
export function defaultRow(source: RouteRow['source'], cls: SourceClass): RouteRow {
  if (cls === 'level') return row(source, 18, 0, 0.5)
  if (cls === 'delta') return row(source, 6, 0, 0.1)
  return row(source, 9)
}

// ── remotes ──

export const REMOTE_KEYS = [
  'on',
  'off',
  'night',
  'dim',
  'bright',
  'preset1',
  'preset2',
  'preset3',
  'preset4',
  'preset5',
  'preset6',
  'preset7',
]
export const remoteTypeName = (t: number): string => (t === 1 ? 'WizMote' : t === 2 ? 'WizMote clone' : `Remote ${t}`)
export const remoteKeyCount = (t: number): number => (t === 1 ? 9 : 12)

/** Firmware 4's binding for a remote key nobody bound yet. */
export function remoteDefaultRow(key: number): RouteRow {
  const s = { kind: SRC.remote, key, slot: 255 }
  if (key === 0) return row(s, 2)
  if (key === 1) return row(s, 3)
  if (key === 2) return row(s, 5, 0, 0.05)
  if (key === 3) return row(s, 6, 0, -0.1)
  if (key === 4) return row(s, 6, 0, 0.1)
  if (key === 5) return row(s, 10)
  if (key === 6) return row(s, 9)
  return row(s, 26, key - 7)
}

// ── pins ──

const BOARD_PINS: Record<string, number[]> = {
  pb32: [0, 2, 4, 13, 14, 16, 17, 19, 21, 22, 25, 26, 27, 33, 34, 35, 36, 39],
  pico32: [0, 13, 19, 25, 26, 33, 34, 36, 39],
  pb32e: [0, 2, 4, 13, 14, 15, 16, 32, 35, 36, 39],
  qtpy32: [2, 4, 13, 14, 15, 18, 19, 23, 25, 26, 27, 32, 33, 34, 35, 36, 39],
}
export const boardPins = (board?: string | null): number[] => BOARD_PINS[board ?? ''] ?? BOARD_PINS.pb32!
export const adcPins = (board?: string | null): number[] =>
  [32, 33, 34, 35, 36, 39].filter((p) => boardPins(board).includes(p))
export const touchPins = (board?: string | null): number[] =>
  [0, 2, 4, 12, 13, 14, 15, 27, 32, 33].filter((p) => boardPins(board).includes(p))
export const inputOnly = (pin: number): boolean => pin >= 34 && pin <= 39

/** Every GPIO pin in use and by what ("analog 0", "rotary 0 A"...), sorted by pin. */
export function pinsInUse(inputs: NonNullable<ControlsModel['inputs']>): [number, string][] {
  const out: [number, string][] = []
  inputs.buttons.forEach((b, k) => b && b.sourceType === 1 && k > 0 && out.push([b.source1, `button ${k}`]))
  inputs.analogs.forEach((a, k) => a && a.sourceType === 1 && out.push([a.source1, `analog ${k}`]))
  inputs.touches.forEach((t, k) => t && t.sourceType === 1 && out.push([t.source1, `touch ${k}`]))
  inputs.rotaries.forEach((r, k) => {
    if (!r || r.sourceType !== 1) return
    out.push([r.source1, `rotary ${k} A`], [r.source2, `rotary ${k} B`])
  })
  return out.sort((a, b) => a[0] - b[0])
}

/** The first free slot of a kind (buttons from 1: slot 0 is the board's), or -1. */
export function freeSlot(list: unknown[], fromSlot: number): number {
  for (let k = fromSlot; k < MAX_SLOTS; k++) if (!list[k]) return k
  return -1
}

/** A new input of a kind with firmware 4's defaults, on the first free pin; null when there is none. */
export function newInput(
  key: InputKey,
  inputs: NonNullable<ControlsModel['inputs']>,
  board?: string | null
): ButtonIn | LevelIn | RotaryIn | null {
  const used = new Set(pinsInUse(inputs).map(([p]) => p))
  const free = (pins: number[]) => pins.filter((p) => !used.has(p))
  const level = (pin: number, sourceType: number, hyst: number): LevelIn => ({
    sourceType,
    source1: pin,
    invert: false,
    clamp: true,
    quantize: 0,
    hysteresis: hyst,
    filterMs: 50,
    scale: 1,
    offset: 0,
  })
  if (key === 'buttons') {
    const pin = free(boardPins(board))[0]
    if (pin === undefined) return null
    return {
      sourceType: 1,
      source1: pin,
      invert: true,
      pullUp: !inputOnly(pin),
      pullDown: false,
      debounceMs: 30,
      holdMs100: 10,
      threshold: 0.5,
    }
  }
  if (key === 'analogs') {
    const pin = free(adcPins(board))[0]
    return pin === undefined ? level(0, 2, 0.01) : level(pin, 1, 0.01)
  }
  if (key === 'touches') {
    const pin = free(touchPins(board))[0]
    return pin === undefined ? null : level(pin, 1, 13 / 255)
  }
  const pins = free(boardPins(board))
  if (pins.length < 2) return null
  return {
    sourceType: 1,
    source1: pins[0]!,
    source2: pins[1]!,
    swap: false,
    pullUp: !inputOnly(pins[0]!) && !inputOnly(pins[1]!),
  }
}

/** Touch "Calibrate": offset and scale so the reading now (untouched) becomes 0. */
export function calibrateTouch(raw: number): { offset: number; scale: number } {
  return { offset: -raw, scale: Math.min(65535 / 4096, 1 / Math.max(1e-6, 1 - raw)) }
}

// ── OSC addresses ──

/** Firmware 4's check on a new custom address ('' when fine). */
export function addressProblem(name: string, existing: string[]): string {
  const a = name.replace(/^\/+/, '')
  if (!a) return 'Enter an address.'
  if (a.length > 31) return 'At most 31 characters.'
  if (/\s/.test(a)) return 'Spaces are not allowed.'
  const bad = [...a].find((c) => c < '!' || c > '~' || '#*,?[]{}'.includes(c))
  if (bad) return `"${bad}" is not allowed.`
  const asMethod = Object.values(METHODS).some((m) => new RegExp(`^${m.address.replace('N', '\\d+')}$`).test(a))
  if (asMethod) return 'This address is a method.'
  if (existing.includes(a)) return 'This address is already in the list.'
  if (existing.filter(Boolean).length >= MAX_ROWS) return 'At most 255 addresses.'
  return ''
}
export const OSC_TYPES: [string, string][] = [
  ['I', 'Trigger'],
  ['f', 'Float'],
  ['i', 'Integer'],
]
