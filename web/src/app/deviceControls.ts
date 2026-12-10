// Firmware 4's Controls tab configuration as the desktop bridge reads it from a Pixelblaze (device/inputs.py), and
// plain-words descriptions of it: which inputs there are, where they are placed, and what each binding does. The
// names come from the device's own page (4.0). No page here, so it can be tested on its own.

export interface DeviceButton {
  sourceType: number
  pin: number
  invert: boolean
  pullUp: boolean
  pullDown: boolean
  debounceMs: number
  holdMs: number
  threshold: number
}
export interface DeviceLevelInput {
  sourceType: number
  pin: number
  invert: boolean
  clamp: boolean
  quantize: number
  hysteresis: number
  filterMs: number
  scale: number
  offset: number
}
export interface DeviceRotary {
  sourceType: number
  pinA: number
  pinB: number
  swap: boolean
  pullUp: boolean
}
export interface DeviceRoute {
  source: { kind: number; key: number; slot: number }
  method: { kind: number; n: number; compOrOp: number; flags: number }
  value: number[]
}
export interface DevicePlacement {
  inputType: number
  slot: number
  x: number
  y: number
  z: number
}
export interface DeviceControlsConfig {
  inputs: {
    buttons: (DeviceButton | null)[]
    analogs: (DeviceLevelInput | null)[]
    touches: (DeviceLevelInput | null)[]
    rotaries: (DeviceRotary | null)[]
  } | null
  placements: DevicePlacement[] | null
  remotes: { mac: string; type: number; flags: number }[] | null
  routes: { rows: DeviceRoute[]; addresses: { address: string; type: string }[] } | null
  problems: string[]
  /** oscPort and the dmx* settings. */
  settings: Record<string, number>
}

/** Input types as placements count them (1 button, 2 analog, 3 touch, 4 rotary). */
export const INPUT_TYPES: Record<number, string> = { 1: 'Button', 2: 'Analog', 3: 'Touch', 4: 'Rotary' }
/** A binding's source kind for each input type (5 is a rotary, 6 an OSC custom address, 2 a remote). */
const SOURCE_OF_INPUT: Record<number, number> = { 1: 1, 2: 3, 3: 4, 4: 5 }

export function inputName(inputType: number, slot: number): string {
  return inputType === 1 && slot === 0 ? 'Board button' : `${INPUT_TYPES[inputType] ?? `Type ${inputType}`} ${slot}`
}

const BUTTON_KEYS = ['click', 'hold', 'release', 'down', 'up', 'is down', 'is held', 'double click']
const REMOTE_KEYS = ['on', 'off', 'night', 'dim', 'bright', 'preset 1', 'preset 2', 'preset 3', 'preset 4']
REMOTE_KEYS.push('preset 5', 'preset 6', 'preset 7')

/** Method kinds (the OSC addresses they match), from the device page. */
const METHODS: Record<number, string> = {
  1: 'Power on',
  2: 'Power on, visible',
  3: 'Power off',
  4: 'Power toggle',
  5: 'Brightness set',
  6: 'Brightness step',
  7: 'Speed set',
  8: 'Speed step',
  9: 'Sequencer next',
  10: 'Sequencer previous',
  11: 'Sequencer position',
  12: 'Sequencer mode',
  13: 'Palette off',
  14: 'Palette cycle',
  15: 'Palette next',
  16: 'Palette set',
  17: 'Palette step',
  18: 'Slider N set',
  19: 'Slider N step',
  20: 'Number N set',
  21: 'Number N step',
  22: 'Toggle N set',
  23: 'Toggle N toggle',
  24: 'Color N, RGB',
  25: 'Color N, HSV',
  26: 'Trigger N',
  27: 'Power set',
  28: 'Sequencer step',
  29: 'Sequencer run set',
  30: 'Sequencer run toggle',
}
const ARGS: Record<number, 'f' | 'i' | 'fff'> = {
  5: 'f',
  6: 'f',
  7: 'f',
  8: 'f',
  11: 'i',
  12: 'i',
  16: 'i',
  17: 'i',
  18: 'f',
  19: 'f',
  20: 'f',
  21: 'f',
  22: 'i',
  24: 'fff',
  25: 'fff',
  27: 'i',
  28: 'i',
  29: 'i',
}

/** The value a binding passes, as the device page reads it (float32, int32, or three uint16 / 65535). */
export function routeValues(r: DeviceRoute): number[] {
  const b = new Uint8Array(6)
  b.set(r.value.slice(0, 6))
  const v = new DataView(b.buffer)
  switch (ARGS[r.method.kind]) {
    case 'f':
      return [Number(v.getFloat32(0, true).toFixed(4))]
    case 'i':
      return [v.getInt32(0, true)]
    case 'fff':
      return [0, 1, 2].map((k) => Number((v.getUint16(2 * k, true) / 65535).toFixed(3)))
    default:
      return []
  }
}

/** What a binding does, e.g. "Slider 2 set 0.5". */
export function actionText(r: DeviceRoute): string {
  const name = METHODS[r.method.kind] ?? `Action ${r.method.kind}`
  const vals = routeValues(r)
  return (name.replace(' N', ` ${r.method.n}`) + (vals.length ? ` ${vals.join(', ')}` : '')).trim()
}

/** What sets a binding off, e.g. "click" for a button, "preset 1" for a remote key. */
export function triggerText(r: DeviceRoute): string {
  if (r.source.kind === 1) return BUTTON_KEYS[r.source.key] ?? `event ${r.source.key}`
  if (r.source.kind === 2) return `key ${REMOTE_KEYS[r.source.key] ?? r.source.key}`
  if (r.source.kind === 5) return 'turn'
  if (r.source.kind === 6) return 'message'
  return 'level'
}

/** The bindings of one input (inputType 1-4 and slot as the inputs list counts them). */
export function bindingsOf(cfg: DeviceControlsConfig, inputType: number, slot: number): DeviceRoute[] {
  const kind = SOURCE_OF_INPUT[inputType]
  return (cfg.routes?.rows ?? []).filter((r) => r.source.kind === kind && r.source.slot === slot)
}

/** Bindings of remotes (every remote shares one set) and of an OSC custom address (by its index). */
export const remoteBindings = (cfg: DeviceControlsConfig): DeviceRoute[] =>
  (cfg.routes?.rows ?? []).filter((r) => r.source.kind === 2)
export const addressBindings = (cfg: DeviceControlsConfig, index: number): DeviceRoute[] =>
  (cfg.routes?.rows ?? []).filter((r) => r.source.kind === 6 && r.source.slot === index)

export const remoteTypeName = (t: number): string => (t === 1 ? 'WiZmote' : t === 2 ? 'WiZmote clone' : `Type ${t}`)

/** Where an input is wired, in a few words. */
export function wiring(
  kind: 'buttons' | 'analogs' | 'touches' | 'rotaries',
  i: DeviceButton | DeviceLevelInput | DeviceRotary
): string {
  if (kind === 'rotaries') {
    const r = i as DeviceRotary
    return `pins ${r.pinA} and ${r.pinB}${r.swap ? ', swapped' : ''}${r.pullUp ? ', pull-up' : ''}`
  }
  if (kind === 'buttons') {
    const b = i as DeviceButton
    const bits = [`pin ${b.pin}`]
    if (b.invert) bits.push('inverted')
    if (b.pullUp) bits.push('pull-up')
    if (b.pullDown) bits.push('pull-down')
    bits.push(b.holdMs ? `hold ${b.holdMs / 1000} s` : 'no hold')
    return bits.join(', ')
  }
  const l = i as DeviceLevelInput
  return `${kind === 'touches' ? 'pad' : 'pin'} ${l.pin}, filter ${l.filterMs} ms, scale ${l.scale}, offset ${l.offset}`
}

/** DMX settings in words: protocol, universe (Art-Net as net.subnet.universe), personality. */
export const DMX_PROTOCOLS: [number, string][] = [
  [0, 'Off'],
  [1, 'Art-Net'],
  [2, 'E1.31'],
]
export const DMX_PERSONALITIES: [number, string][] = [
  [1, '8 bit'],
  [2, '16 bit'],
]
/** Art-Net's 15-bit port address as net (7 bits), subnet (4) and universe (4). */
export const artNetParts = (address: number): [number, number, number] => [
  (address >> 8) & 0x7f,
  (address >> 4) & 0xf,
  address & 0xf,
]
export const artNetAddress = (net: number, subnet: number, universe: number): number =>
  ((net & 0x7f) << 8) | ((subnet & 0xf) << 4) | (universe & 0xf)
