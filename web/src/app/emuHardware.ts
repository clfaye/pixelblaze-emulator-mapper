// The emulator's simulated hardware, set on the Inputs tab and kept in this page: which board it is (Standard, Pico,
// Pico+), the sensor board's readings, a Pico+'s six-axis sensor, what the input pins read, the remote's keys, and
// the OSC and DMX settings. apply() hands the readings to the emulator (emu.hardware). No page parts here, so the
// rules can be tested on their own.

import { BOARD_PER_G, type EmuHardware } from '../engine/emulator.ts'

export type BoardModel = 'standard' | 'pico' | 'picoplus'

export interface RemoteBinding {
  method: string
  value?: number
}

export interface HardwareState {
  model: BoardModel
  /** The sensor board: connected while listening to the PC (auto), always, or never. */
  sensorBoard: 'auto' | 'on' | 'off'
  light: number
  /** The board's accelerometer in g (x, y, z). */
  accelG: number[]
  analog: number[]
  /** The Pico+'s six-axis sensor: acceleration in g, then rotation in degrees per second. */
  six: number[]
  pins: Record<string, { digital?: number; analog?: number; touch?: number }>
  /** The WiZmote's nine keys: what each does. */
  remote: RemoteBinding[]
  osc: { port: number; listen: boolean }
  dmx: { protocol: 'artnet' | 'sacn'; universe: number; start: number; bits: 8 | 16; listen: boolean }
}

export const REMOTE_KEY_NAMES = ['On', 'Off', 'Moon', '−', '+', '1', '2', '3', '4']

/** Firmware 4's bindings for a WiZmote nobody changed (its Controls page): on, off, night light, dim, brighten,
 * previous, next, then the pattern's first triggers. */
export function defaultRemote(): RemoteBinding[] {
  return [
    { method: 'power/on_visible' },
    { method: 'power/off' },
    { method: 'brightness/set', value: 0.05 },
    { method: 'brightness/step', value: -0.1 },
    { method: 'brightness/step', value: 0.1 },
    { method: 'seq/prev' },
    { method: 'seq/next' },
    { method: 'trigger/0' },
    { method: 'trigger/1' },
  ]
}

export function defaultHardwareState(): HardwareState {
  return {
    model: 'standard',
    sensorBoard: 'auto',
    light: 0.06, // a lit room (300 lux)
    accelG: [0, 0, 1], // lying flat
    analog: [0, 0, 0, 0, 0],
    six: [0, 0, 1, 0, 0, 0],
    pins: {},
    remote: defaultRemote(),
    osc: { port: 8000, listen: false },
    dmx: { protocol: 'artnet', universe: 0, start: 1, bits: 8, listen: false },
  }
}

/** A saved state, completed with defaults for anything missing or damaged. */
export function cleanHardwareState(x: unknown): HardwareState {
  const d = defaultHardwareState()
  if (!x || typeof x !== 'object') return d
  const s = x as Partial<HardwareState>
  const nums = (a: unknown, n: number, fallback: number[]) =>
    Array.isArray(a) && a.length === n && a.every((v) => typeof v === 'number' && Number.isFinite(v)) ? a : fallback
  return {
    model: s.model === 'pico' || s.model === 'picoplus' ? s.model : 'standard',
    sensorBoard: s.sensorBoard === 'on' || s.sensorBoard === 'off' ? s.sensorBoard : 'auto',
    light: typeof s.light === 'number' ? Math.min(1, Math.max(0, s.light)) : d.light,
    accelG: nums(s.accelG, 3, d.accelG),
    analog: nums(s.analog, 5, d.analog),
    six: nums(s.six, 6, d.six),
    pins: s.pins && typeof s.pins === 'object' ? s.pins : {},
    remote:
      Array.isArray(s.remote) && s.remote.length === 9 && s.remote.every((r) => r && typeof r.method === 'string')
        ? s.remote
        : d.remote,
    osc: {
      port: Number.isInteger(s.osc?.port) ? Math.min(65535, Math.max(1, s.osc!.port)) : d.osc.port,
      listen: !!s.osc?.listen,
    },
    dmx: {
      protocol: s.dmx?.protocol === 'sacn' ? 'sacn' : 'artnet',
      universe: Number.isInteger(s.dmx?.universe) ? Math.max(0, s.dmx!.universe) : d.dmx.universe,
      start: Number.isInteger(s.dmx?.start) ? Math.min(512, Math.max(1, s.dmx!.start)) : d.dmx.start,
      bits: s.dmx?.bits === 16 ? 16 : 8,
      listen: !!s.dmx?.listen,
    },
  }
}

/** The pins each board has (firmware 4's page; the original Pico has only pad 0). */
const PINS: Record<BoardModel, number[]> = {
  standard: [0, 2, 4, 13, 14, 16, 17, 19, 21, 22, 25, 26, 27, 33, 34, 35, 36, 39],
  pico: [0],
  picoplus: [0, 13, 19, 25, 26, 33, 34, 36, 39],
}
export const pinsOf = (m: BoardModel): number[] => PINS[m]
export const analogPin = (pin: number): boolean => [32, 33, 34, 35, 36, 39].includes(pin)
export const touchPin = (pin: number): boolean => [0, 2, 4, 12, 13, 14, 15, 27, 32, 33].includes(pin)
export const inputOnlyPin = (pin: number): boolean => pin >= 34 && pin <= 39

/** What the emulator gets: the board's readings in its own units, the six-axis sensor on a Pico+, the pins. */
export function hardwareFor(s: HardwareState, extra?: { shake?: number[] }): EmuHardware {
  const pins = new Map<number, { digital?: number; analog?: number; touch?: number }>()
  for (const [k, v] of Object.entries(s.pins)) if (pinsOf(s.model).includes(Number(k))) pins.set(Number(k), v)
  const six = s.model === 'picoplus' ? s.six.map((v, i) => v + (extra?.shake?.[i] ?? 0)) : null
  return {
    board: s.sensorBoard === 'auto' ? 'auto' : s.sensorBoard === 'on',
    light: s.light,
    accel: s.accelG.map((g, i) => (g + (extra?.shake?.[i] ?? 0)) * BOARD_PER_G),
    analog: s.analog,
    sixAxis: six,
    pins,
  }
}

// ── DMX ──

export interface DmxAction {
  method: string
  args: number[]
  ints: boolean[]
}

/** The channels of each personality (firmware 4's DMX page), as names for the sliders. */
export function dmxChannelNames(bits: 8 | 16): string[] {
  if (bits === 8)
    return [
      'Dimmer',
      'Pattern',
      'Palette',
      'Speed',
      'Color 1 R',
      'Color 1 G',
      'Color 1 B',
      'Color 2 R',
      'Color 2 G',
      'Color 2 B',
      'Slider 1',
      'Slider 2',
      'Slider 3',
      'Slider 4',
      'Toggle 1',
      'Toggle 2',
      'Trigger 1',
      'Trigger 2',
    ]
  const two = (n: string) => [`${n} coarse`, `${n} fine`]
  return [
    ...two('Dimmer'),
    'Pattern',
    'Palette',
    ...two('Speed'),
    ...['R', 'G', 'B'].flatMap((c) => two(`Color 1 ${c}`)),
    ...['R', 'G', 'B'].flatMap((c) => two(`Color 2 ${c}`)),
    ...[1, 2, 3, 4].flatMap((n) => two(`Slider ${n}`)),
    'Toggle 1',
    'Toggle 2',
    'Trigger 1',
    'Trigger 2',
  ]
}

/** The personality's values as levels: 8-bit channels over 255, 16-bit pairs (coarse, fine) over 65535. */
function levels(ch: number[], bits: 8 | 16) {
  const v8 = (i: number) => (ch[i] ?? 0) / 255
  const v16 = (i: number) => ((ch[i] ?? 0) * 256 + (ch[i + 1] ?? 0)) / 65535
  if (bits === 8)
    return {
      dimmer: v8(0),
      pattern: ch[1] ?? 0,
      palette: ch[2] ?? 0,
      speed: ch[3] ?? 0,
      speedLevel: v8(3),
      colors: [
        [v8(4), v8(5), v8(6)],
        [v8(7), v8(8), v8(9)],
      ],
      sliders: [v8(10), v8(11), v8(12), v8(13)],
      toggles: [ch[14] ?? 0, ch[15] ?? 0],
      triggers: [ch[16] ?? 0, ch[17] ?? 0],
    }
  return {
    dimmer: v16(0),
    pattern: ch[2] ?? 0,
    palette: ch[3] ?? 0,
    speed: (ch[4] ?? 0) * 256 + (ch[5] ?? 0),
    speedLevel: v16(4),
    colors: [
      [v16(6), v16(8), v16(10)],
      [v16(12), v16(14), v16(16)],
    ],
    sliders: [v16(18), v16(20), v16(22), v16(24)],
    toggles: [ch[26] ?? 0, ch[27] ?? 0],
    triggers: [ch[28] ?? 0, ch[29] ?? 0],
  }
}

/**
 * What a new set of DMX values asks for, against the last ones (firmware 4 applies a channel only when it changes;
 * ``prev`` null applies everything that isn't 0, as a first frame). Channels are the personality's, from the start
 * channel on.
 */
export function dmxActions(prev: number[] | null, next: number[], bits: 8 | 16): DmxAction[] {
  const a = levels(next, bits)
  const b = prev ? levels(prev, bits) : null
  const out: DmxAction[] = []
  const changed = (x: unknown, y: unknown) => JSON.stringify(x) !== JSON.stringify(y)
  const add = (method: string, args: number[], ints: boolean[] = args.map(() => false)) =>
    out.push({ method, args, ints })
  if (!b || a.dimmer !== b.dimmer) add('brightness/set', [a.dimmer])
  // Pattern: 0 leaves the sequencer alone; n plays playlist item n (from 1).
  if ((!b && a.pattern) || (b && a.pattern !== b.pattern)) if (a.pattern > 0) add('seq/pos', [a.pattern - 1], [true])
  // Palette: 0 the pattern's own colours; n the nth enabled palette.
  if ((!b && a.palette) || (b && a.palette !== b.palette))
    add(a.palette ? 'palette/set' : 'palette/off', a.palette ? [a.palette - 1] : [], a.palette ? [true] : [])
  // Speed: the middle (128, or 128 and 0 for 16 bits) is 1×.
  const mid = bits === 8 ? 128 : 128 * 256
  if ((!b && a.speed) || (b && a.speed !== b.speed)) add('speed/set', [a.speed === mid ? 0.5 : a.speedLevel])
  a.colors.forEach((c, i) => {
    if ((!b && c.some((v) => v > 0)) || (b && changed(c, b.colors[i]))) add(`color/${i}/rgb`, c)
  })
  a.sliders.forEach((v, i) => {
    if ((!b && v > 0) || (b && v !== b.sliders[i])) add(`slider/${i}/set`, [v])
  })
  a.toggles.forEach((v, i) => {
    if ((!b && v >= 128) || (b && v >= 128 !== b.toggles[i] >= 128)) add(`toggle/${i}/set`, [v >= 128 ? 1 : 0], [true])
  })
  a.triggers.forEach((v, i) => {
    if (v > 0 && (b ? b.triggers[i] === 0 : true)) add(`trigger/${i}`, [])
  })
  return out
}
