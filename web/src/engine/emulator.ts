// The emulator: runs a compiled pattern over the pixels, with maps, controls and built-ins.

import { CodeGen } from './codegen.ts'
import { hsvToRgb } from './color.ts'
import { PatternError } from './errors.ts'
import { PlacedInputs } from './inputs.ts'
import { type NumberMode, ONE, fdiv, fmod, fmul, fromFixed, toFixed } from './fixed.ts'
import { tokenize } from './lexer.ts'
import { overrideColor, paletteAt, paletteSet } from './palettes.ts'
import { Parser } from './parser.ts'
import { Particles } from './particles.ts'
import { Perlin } from './perlin.ts'
import type { BeatInfo } from './beatTracker.ts'
import { SoundAnalysis } from './soundAnalysis.ts'

/** A value inside a running pattern: a 16.16 number, an array, or a function (patterns are dynamically typed). */
export type PbValue = number | PbArray | PbFunction
export type PbArray = PbValue[]
export type PbFunction = (...args: PbValue[]) => PbValue
/** Built-ins are called from generated code with whatever the pattern passes, so any signature fits. */
type Builtin = (...args: never[]) => unknown

/** What the generated code returns (see CodeGen.program). */
interface CompiledPattern {
  init: () => void
  vars: Record<string, { get: () => PbValue; set: (v: PbValue) => void }>
  funcs: Record<string, (...a: number[]) => number>
}

export type PixelMap = number[][]

// A sensor board at rest in a lit room, as its documentation gives the units: light 300 lux (an office) reads about
// 0.06; the accelerometer reads about 0.020 per g, so lying flat is 0.020 on z.
const BOARD_LIGHT = 0.06
const BOARD_ACCEL = [0, 0, 0.02]
/** The sensor board's accelerometer reads about 0.020 per g (its documentation: 1 g 0.020, 3 g 0.057, 12 g 0.243). */
export const BOARD_PER_G = 0.0202
const SILENT_SOUND: SoundSensors = {
  frequencyData: new Array<number>(32).fill(0),
  energyAverage: 0,
  maxFrequencyMagnitude: 0,
  maxFrequency: 0,
}

/** What the emulated hardware gives patterns besides the sound (the Inputs tab sets these). */
export interface EmuHardware {
  /** The sensor board: 'auto' is connected while sound comes in (the PC's audio), as before the Inputs tab. */
  board: 'auto' | boolean
  /** The board's light sensor, 0..1 (300 lux reads about 0.06). */
  light: number
  /** The board's accelerometer in its own units (about 0.020 per g), x, y, z. */
  accel: number[]
  /** The board's analog inputs A0..A4, 0..1 (0 to 3.3 V). */
  analog: number[]
  /** A Pico+'s six-axis sensor: acceleration x, y, z in g, then rotation x, y, z in degrees per second; null: none. */
  sixAxis: number[] | null
  /** What input pins read: a digital level, an analog level (analogRead) and a touch level (touchRead). */
  pins: Map<number, { digital?: number; analog?: number; touch?: number }>
}

export function defaultHardware(): EmuHardware {
  return {
    board: 'auto',
    light: BOARD_LIGHT,
    accel: [...BOARD_ACCEL],
    analog: [0, 0, 0, 0, 0],
    sixAxis: null,
    pins: new Map(),
  }
}

/** The app's sequencer, for the pattern sequencer functions (sequencerNext(), playlistGetPosition() ...). */
export interface SequencerHost {
  next(): void
  mode(): number
  position(): number
  setPosition(n: number): void
  length(): number
}

/** Sound values from a sensor board (or the PC's audio), as patterns see them. */
export interface SoundSensors {
  frequencyData: number[] // 32 bands, fractions of the board's 16-bit range
  energyAverage: number
  maxFrequencyMagnitude: number
  maxFrequency: number // Hz
  /** Beats the app's beat model (Beat This! Live) found in this frame's sound; absent without it. */
  beat?: BeatInfo | null
}

export interface ControlInfo {
  name: string // exported function name, e.g. sliderSpeed
  kind: 'slider' | 'hsvPicker' | 'rgbPicker' | 'toggle' | 'inputNumber' | 'trigger' | 'showNumber' | 'gauge'
  label: string // human label from the name, e.g. "Speed"
}

export const CONTROL_PREFIXES: ControlInfo['kind'][] = [
  'slider',
  'hsvPicker',
  'rgbPicker',
  'toggle',
  'inputNumber',
  'trigger',
  'showNumber',
  'gauge',
]

export function labelFrom(name: string, prefix: string): string {
  const rest = name.slice(prefix.length)
  return (
    rest
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .trim() || prefix
  )
}

export type Mat = number[] // 4x4 column-major-free: row-major [a b c tx; d e f ty; g h i tz; 0 0 0 1]
export const ident = (): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
export function matMul(a: Mat, b: Mat): Mat {
  const o = new Array(16).fill(0)
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]
      o[r * 4 + c] = s
    }
  return o
}

export interface EmulatorOptions {
  /** Map normalization: 'contain' keeps aspect ratio (longest axis 0..1), 'fill' scales each axis to 0..1. */
  mapMode?: 'contain' | 'fill'
  /** Max loop iterations per frame before the pattern is treated as hung. */
  opLimit?: number
  /** 'fw3' (default): 16.16 fixed point, as firmware 2.x and 3.x. 'fw4': 32-bit floats and firmware 4's built-ins. */
  numberMode?: NumberMode
}

/** Firmware 4's global speed range (the device's Speed slider). */
export const SPEED_MIN = 0.2
export const SPEED_MAX = 5

/** Float32 conversion used at the edges in firmware 4 mode (values coming in from outside a pattern). */
const toFloat = (v: number): number => Math.fround(v)
const fromFloat = (v: unknown): number => (typeof v === 'number' ? v : 0)
/** Firmware 4 bitwise operand: the integer part; NaN, infinities and values past 32-bit range give 0 (3e9 | 0 == 0 on 4.0). */
const int32 = (v: number): number => (Number.isFinite(v) && Math.abs(v) < 2147483648 ? Math.trunc(v) : 0)

/** Number conversions for a mode: pattern value <-> JavaScript number, and the pattern's 1. */
function conv(mode: NumberMode) {
  return mode === 'fw4'
    ? { X: toFloat, F: fromFloat, one: 1 }
    : { X: toFixed, F: fromFixed as (v: unknown) => number, one: ONE }
}

export class PixelblazeEmulator {
  pixelCount = 0
  colors = new Float32Array(0)
  timeMs = 0
  map: PixelMap | null = null
  mapDims = 0
  normMap: Float64Array = new Float64Array(0) // pixelCount * 3, normalized 0..1
  mapMode: 'contain' | 'fill'
  exportedVars: string[] = []
  exportedFuncs: string[] = []
  controls: ControlInfo[] = []
  lastError: string | null = null
  renderFn: 'render3D' | 'render2D' | 'render' | null = null
  /** Like a connected sensor board: when set, exported sound variables get these each frame. */
  sound: SoundSensors | null = null
  /** The rest of the emulated hardware: sensor board readings, a Pico+'s six-axis sensor, input pins. */
  hardware: EmuHardware = defaultHardware()
  /** The app's sequencer, when there is one (the functions return 0 without). */
  sequencer: SequencerHost | null = null
  /** How numbers work ('fw3' 16.16 fixed point, 'fw4' float32); takes effect at the next load(). */
  numberMode: NumberMode
  /** Firmware 4 mode: global speed (0.2..5), scaling time() and the phasors. Ignored in firmware 3 mode. */
  speed = 1
  /**
   * Firmware 4 mode: the palette override that recolours paint() and hsv(), encoded as the device's "__palette"
   * control: null off, -1 cycling through the enabled palettes, n the palette with id n (palettes.ts paletteSet).
   */
  paletteOverride: number | null = null
  /** Firmware 4 mode: a palette's stops to recolour paint() and hsv() with instead of the override (the Palettes
   * tab's preview tries palettes this way without touching the palette set or the pattern's controls). */
  paletteStops: number[] | null = null
  /** Firmware 4's sound helpers (agc, tempo, beatConfidence, spectralFlux), updated each frame in fw4 mode. */
  readonly soundAnalysis = new SoundAnalysis()
  /** Firmware 4's placed inputs (buttons, analog, touch, rotary), fed by the page's Controls tab. */
  readonly inputs = new PlacedInputs()

  private mod: CompiledPattern | null = null
  private source = ''
  private opLimit: number
  private ops = 0
  private cur = [0, 0, 0]
  private palette: number[] = []
  private xform: Mat = ident()
  private perlin = new Perlin()
  private prngState = 0x2545f491
  private builtinSets: Partial<Record<NumberMode, Record<string, Builtin>>> = {}
  /** The mode the loaded pattern was compiled for. */
  private loadedMode: NumberMode = 'fw3'
  // Firmware 4 mode state: time scaled by speed, frame count, phasors, beat, particles, the seed prngSeed returns.
  private patternMs = 0
  private frameNo = 0
  private phasors = new Map<number, { phase: number; at: number; sec: number }>()
  private particles = new Particles()
  private prngSeedValue = 0
  private xformCount = 0 // transforms applied since the last resetTransform (at most 31)
  /** Pins as the pattern set them: mode (pinMode) and the level last written (digitalWrite). */
  private pins = new Map<number, { mode: number; level: number }>()
  /** Which read functions the pattern calls on each pin (for the Input emulator's Pins section). */
  private pinReads = new Map<number, Set<'digital' | 'analog' | 'touch'>>()

  constructor(opts: EmulatorOptions = {}) {
    this.mapMode = opts.mapMode ?? 'contain'
    this.opLimit = opts.opLimit ?? 20_000_000
    this.numberMode = opts.numberMode ?? 'fw3'
  }

  /** The built-in functions for a mode (firmware 4's extra ones exist only in 'fw4'). */
  builtinsFor(mode: NumberMode): Record<string, Builtin> {
    return (this.builtinSets[mode] ??= this.makeBuiltins(mode))
  }

  /** Compile only (no run): throws the PatternError load() would. */
  compile(source: string, mode: NumberMode = this.numberMode): string {
    const prog = new Parser(tokenize(source)).program()
    const gen = new CodeGen(new Set(Object.keys(this.builtinsFor(mode))), mode)
    const { js } = gen.program(prog)
    try {
      new Function('B', 'R', js)
    } catch (e) {
      throw new PatternError(`Internal compile error: ${(e as Error).message}`)
    }
    return js
  }

  /** Switch number mode and reload the pattern that's loaded (its state starts over). */
  setNumberMode(mode: NumberMode): void {
    if (mode === this.numberMode && mode === this.loadedMode) return
    this.numberMode = mode
    if (this.source) this.load(this.source)
  }

  /** Pins as the pattern set them (for the Inputs tab): mode (pinMode) and the level last written. */
  get pinStates(): ReadonlyMap<number, { mode: number; level: number }> {
    return this.pins
  }

  /** How the running pattern reads each pin it has read so far: digitalRead, analogRead, touchRead. */
  get pinReadsSeen(): ReadonlyMap<number, ReadonlySet<'digital' | 'analog' | 'touch'>> {
    return this.pinReads
  }

  private notePinRead(pin: number, how: 'digital' | 'analog' | 'touch'): void {
    let s = this.pinReads.get(pin)
    if (!s) this.pinReads.set(pin, (s = new Set()))
    s.add(how)
  }

  /** The code of the running pattern (as last loaded). */
  get sourceCode(): string {
    return this.source
  }

  /** The mode the running pattern was compiled for. */
  get runningMode(): NumberMode {
    return this.loadedMode
  }

  // ── Loading ──

  load(source: string): void {
    this.source = source
    const mode = this.numberMode
    const builtins = this.builtinsFor(mode)
    const prog = new Parser(tokenize(source)).program()
    const gen = new CodeGen(new Set(Object.keys(builtins)), mode)
    const { js, exportedVars, exportedFuncs } = gen.program(prog)
    let factory: (B: Record<string, Builtin>, R: unknown) => CompiledPattern
    try {
      factory = new Function('B', 'R', js) as typeof factory
    } catch (e) {
      throw new PatternError(`Internal compile error: ${(e as Error).message}`)
    }
    this.exportedVars = exportedVars
    this.exportedFuncs = exportedFuncs
    this.controls = []
    for (const f of exportedFuncs) {
      const kind = CONTROL_PREFIXES.find((p) => f.startsWith(p) && f.length > p.length)
      if (kind) this.controls.push({ name: f, kind, label: labelFrom(f, kind) })
    }
    this.loadedMode = mode
    this.resetState()
    const mod = factory(builtins, this.runtime(mode))
    this.mod = mod
    this.ops = 0
    mod.init()
    this.pickRender()
    this.lastError = null
  }

  reload(): void {
    if (this.source) this.load(this.source)
  }

  private resetState(): void {
    this.timeMs = 0
    this.palette = []
    this.xform = ident()
    this.perlin = new Perlin()
    this.prngState = 0x2545f491
    this.patternMs = 0
    this.frameNo = 0
    this.phasors.clear()
    this.particles.reset()
    this.prngSeedValue = 0
    this.xformCount = 0
    this.pins.clear()
    this.pinReads.clear()
    this.soundAnalysis.reset()
    this.inputs.resetEvents()
  }

  private pickRender(): void {
    const f = this.mod?.funcs ?? {}
    const has = (n: string) => typeof f[n] === 'function' && this.exportedFuncs.includes(n)
    if (this.mapDims === 3 && has('render3D')) this.renderFn = 'render3D'
    else if (this.mapDims >= 2 && has('render2D')) this.renderFn = 'render2D'
    else if (has('render')) this.renderFn = 'render'
    else if (has('render2D')) this.renderFn = 'render2D'
    else if (has('render3D')) this.renderFn = 'render3D'
    else this.renderFn = null
  }

  // ── Pixels and map ──

  setPixelCount(n: number): void {
    n = Math.max(0, Math.min(65535, Math.floor(n)))
    if (n === this.pixelCount) return
    this.pixelCount = n
    this.colors = new Float32Array(n * 3)
    this.normalizeMap()
  }

  /** Accepts [[x,y],...] or [[x,y,z],...] in any units, or null for no map. */
  setMap(map: PixelMap | null): void {
    this.map = map && map.length ? map : null
    this.mapDims = this.map ? (this.map.some((p) => p.length >= 3) ? 3 : 2) : 0
    this.normalizeMap()
    this.pickRender()
  }

  setMapMode(mode: 'contain' | 'fill'): void {
    this.mapMode = mode
    this.normalizeMap()
  }

  /**
   * World units, matched to a real Pixelblaze 3 (fw 3.70):
   * - no map: x = index / pixelCount (16.16, truncated), y = z = 0.5
   * - with a map, per axis: Fill scales the axis's own extent to 0..1; Contain scales by the
   *   largest extent and centers the shorter axes. Values are round(fraction * 65535) / 65536,
   *   so the far edge is 65535/65536 (world units are exclusive of 1).
   * - axes the map doesn't have (z of a 2D map) are 0.5.
   * Stored as exact multiples of 1/65536 so render coordinates match the device bit for bit.
   */
  private normalizeMap(): void {
    const n = this.pixelCount
    const out = new Float64Array(n * 3).fill(0.5)
    if (!this.map) {
      for (let i = 0; i < n; i++) out[i * 3] = toFixed(n > 0 ? i / n : 0) / ONE
      this.normMap = out
      return
    }
    const dims = this.mapDims
    const lo = [Infinity, Infinity, Infinity]
    const hi = [-Infinity, -Infinity, -Infinity]
    const m = Math.min(n, this.map.length)
    for (let i = 0; i < m; i++)
      for (let d = 0; d < dims; d++) {
        const v = Number(this.map[i][d] ?? 0)
        if (v < lo[d]) lo[d] = v
        if (v > hi[d]) hi[d] = v
      }
    const span = [0, 1, 2].map((d) => (d < dims ? hi[d] - lo[d] : 0))
    const maxSpan = Math.max(...span)
    for (let i = 0; i < m; i++)
      for (let d = 0; d < dims; d++) {
        const v = Number(this.map[i][d] ?? 0) - lo[d]
        let frac: number
        if (this.mapMode === 'fill') frac = span[d] > 0 ? v / span[d] : 0.5
        // Written as offset-from-center / largest extent + 0.5: that's what reproduces the device's
        // rounding at exact .5 cases (e.g. 54612 not 54613 for 7.5/9 of the range).
        else frac = maxSpan > 0 ? (v - span[d] / 2) / maxSpan + 0.5 : 0.5
        out[i * 3 + d] = Math.round(frac * 65535) / ONE
      }
    this.normMap = out
  }

  // ── Frame ──

  /** Run beforeRender + render for every pixel. Returns r, g, b floats (0..1) per pixel. */
  renderFrame(deltaMs: number): Float32Array {
    const mod = this.mod
    if (!mod) return this.colors
    this.timeMs += deltaMs
    this.ops = 0
    const funcs = mod.funcs
    const fw4 = this.loadedMode === 'fw4'
    const toNum = fw4 ? toFloat : toFixed
    const one = fw4 ? 1 : ONE
    if (fw4) this.advanceFw4(deltaMs)
    try {
      const h = this.hardware
      if (h.board === true || (h.board === 'auto' && this.sound)) this.applySound(this.sound ?? SILENT_SOUND)
      this.applySixAxis(h.board === true || (h.board === 'auto' && !!this.sound))
      if (this.exportedFuncs.includes('beforeRender') && funcs.beforeRender) funcs.beforeRender(toNum(deltaMs))
      const fnName = this.renderFn
      if (!fnName) {
        this.colors.fill(0)
        return this.colors
      }
      const fn = funcs[fnName]
      const n = this.pixelCount
      const nm = this.normMap
      const c = this.cur
      const out = this.colors
      const X = this.xform
      const useX =
        fnName !== 'render' &&
        !(
          X[0] === 1 &&
          X[1] === 0 &&
          X[2] === 0 &&
          X[3] === 0 &&
          X[4] === 0 &&
          X[5] === 1 &&
          X[6] === 0 &&
          X[7] === 0 &&
          X[8] === 0 &&
          X[9] === 0 &&
          X[10] === 1 &&
          X[11] === 0
        )
      for (let i = 0; i < n; i++) {
        c[0] = c[1] = c[2] = 0
        const idx = i * one
        if (fnName === 'render') fn(idx)
        else {
          let x = nm[i * 3],
            y = nm[i * 3 + 1],
            z = nm[i * 3 + 2]
          if (useX) {
            const tx = X[0] * x + X[1] * y + X[2] * z + X[3]
            const ty = X[4] * x + X[5] * y + X[6] * z + X[7]
            const tz = X[8] * x + X[9] * y + X[10] * z + X[11]
            x = tx
            y = ty
            z = tz
          }
          if (fnName === 'render2D') fn(idx, toNum(x), toNum(y))
          else fn(idx, toNum(x), toNum(y), toNum(z))
        }
        out[i * 3] = c[0]
        out[i * 3 + 1] = c[1]
        out[i * 3 + 2] = c[2]
      }
      this.lastError = null
    } catch (e) {
      this.lastError = (e as Error).message
      throw e
    }
    return this.colors
  }

  /** Firmware 4: once per frame, before the pattern runs: speed-scaled time, sound analysis, the beat. */
  private advanceFw4(deltaMs: number): void {
    this.frameNo++
    this.inputs.frame(this.timeMs)
    const speed = Math.max(SPEED_MIN, Math.min(SPEED_MAX, this.speed || 1))
    this.patternMs += deltaMs * speed
    const a = this.soundAnalysis
    a.update(this.sound, this.timeMs / 1000, deltaMs / 1000)
    a.advanceBeat(deltaMs / 1000) // the beat follows the music, not Speed
  }

  /**
   * A phasor's phase (0..1) at one call site, cycling ``rate`` times per (speed-scaled) second. Each site keeps
   * its own accumulated phase, so a changing rate changes the speed, not the position; it advances once per frame
   * by the time since the site was last called, and starts in step with time() (at frac(seconds * rate)).
   */
  phasorPhase(site: number, rate: number): number {
    const sec = this.patternMs / 1000
    let st = this.phasors.get(site)
    const r = Number.isFinite(rate) ? rate : 0
    if (!st) {
      st = { phase: sec * r - Math.floor(sec * r), at: this.frameNo, sec }
      this.phasors.set(site, st)
    } else if (st.at !== this.frameNo) {
      const p = st.phase + (sec - st.sec) * r
      st.phase = p - Math.floor(p)
      st.at = this.frameNo
      st.sec = sec
    }
    return st.phase
  }

  /** World-unit (0..1) coordinates of pixel i with the current transform applied. */
  worldCoords(i: number): [number, number, number] {
    const nm = this.normMap
    const X = this.xform
    const x = nm[i * 3],
      y = nm[i * 3 + 1],
      z = nm[i * 3 + 2]
    return [
      X[0] * x + X[1] * y + X[2] * z + X[3],
      X[4] * x + X[5] * y + X[6] * z + X[7],
      X[8] * x + X[9] * y + X[10] * z + X[11],
    ]
  }

  // ── Controls and variables ──

  /** Call an exported control function with float arguments (sliders take 0..1). */
  callControl(name: string, ...args: number[]): number {
    const f = this.mod?.funcs[name]
    if (typeof f !== 'function') return 0
    this.ops = 0
    const { X, F } = conv(this.loadedMode)
    return F(f(...args.map(X)))
  }

  getVar(name: string): number | number[] | null {
    const v = this.mod?.vars[name]
    if (!v) return null
    const raw = v.get()
    const { F } = conv(this.loadedMode)
    if (Array.isArray(raw)) return raw.map((x) => (typeof x === 'number' ? F(x) : 0))
    return typeof raw === 'number' ? F(raw) : 0
  }

  getVarRaw(name: string): PbValue | undefined {
    return this.mod?.vars[name]?.get()
  }

  /** Set the pattern's exported sensor-board sound variables (the ones it declares). */
  applySound(s: SoundSensors): void {
    const vars = this.mod?.vars
    if (!vars) return
    const { X } = conv(this.loadedMode)
    if (vars.frequencyData) vars.frequencyData.set(s.frequencyData.map(X))
    if (vars.energyAverage) vars.energyAverage.set(X(s.energyAverage))
    if (vars.maxFrequencyMagnitude) vars.maxFrequencyMagnitude.set(X(s.maxFrequencyMagnitude))
    if (vars.maxFrequency) vars.maxFrequency.set(X(s.maxFrequency))
    // Firmware 4: onset strength per bin.
    if (this.loadedMode === 'fw4' && vars.spectralFlux) vars.spectralFlux.set(this.soundAnalysis.flux.map(X))
    // The rest of the board. Many patterns check for a board with `export var light = -1` and
    // `light != -1`, so a connected board must set these too: a lit room, lying flat (1 g on z) and nothing on the
    // analog inputs. (The emulator counts a board as connected while it hears the PC's sound.)
    const h = this.hardware
    if (vars.light) vars.light.set(X(h.light))
    if (vars.accelerometer) vars.accelerometer.set(h.accel.slice(0, 3).map(X))
    if (vars.analogInputs) vars.analogInputs.set(h.analog.slice(0, 5).map(X))
  }

  /** A Pico+'s six-axis sensor, before each beforeRender(): sixAxis (g and degrees per second), and the
   * accelerometer var at the sensor board's scale when no board is connected (its documentation). */
  private applySixAxis(boardConnected: boolean): void {
    const six = this.hardware.sixAxis
    const vars = this.mod?.vars
    if (!six || !vars) return
    const { X } = conv(this.loadedMode)
    if (vars.sixAxis) vars.sixAxis.set(six.slice(0, 6).map(X))
    if (!boardConnected && vars.accelerometer) vars.accelerometer.set(six.slice(0, 3).map((g) => X(g * BOARD_PER_G)))
  }

  setVar(name: string, value: number | number[]): void {
    const v = this.mod?.vars[name]
    if (!v) return
    const { X } = conv(this.loadedMode)
    v.set(Array.isArray(value) ? value.map(X) : X(value))
  }

  // ── Internals shared with generated code ──

  private runtime(mode: NumberMode) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    if (mode === 'fw4') return this.floatRuntime()
    return {
      get pixelCount() {
        return (self.pixelCount * ONE) | 0
      },
      mul: fmul,
      div: fdiv,
      mod: fmod,
      pow: (a: number, b: number) => toFixed(Math.pow(fromFixed(a), fromFixed(b))),
      gi(a: PbValue, i: number): PbValue {
        if (!Array.isArray(a)) return 0
        const v = a[i >> 16]
        return v === undefined ? 0 : v
      },
      si(a: PbValue, i: number, v: PbValue): PbValue {
        if (Array.isArray(a)) {
          const k = i >> 16
          if (k >= 0 && k < a.length) a[k] = v
        }
        return v
      },
      len: (a: PbValue) => (Array.isArray(a) ? (a.length * ONE) | 0 : 0),
      call(f: PbValue, ...args: number[]): PbValue {
        if (typeof f !== 'function') throw new PatternError('Called something that is not a function')
        return f(...args)
      },
      tick() {
        if (++self.ops > self.opLimit)
          throw new PatternError('Pattern is stuck in a loop (too many iterations in one frame)')
      },
    }
  }

  /** Firmware 4's runtime helpers: float indexes and lengths, shifts by powers of two. */
  private floatRuntime() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    const fr = Math.fround
    return {
      get pixelCount() {
        return self.pixelCount
      },
      pow: (a: number, b: number) => fr(Math.pow(a, b)),
      // Measured on firmware 4.0: dividing by zero gives 0, and so does x % 0.
      div: (a: number, b: number) => (b === 0 ? 0 : fr(a / b)),
      rem: (a: number, b: number) => (b === 0 ? 0 : fr(a % b)),
      // Bitwise operators work on the integer part (exact to 24 bits); measured on 4.0, a value past 32-bit integer
      // range (3e9 | 0) gives 0.
      band: (a: number, b: number) => fr(int32(a) & int32(b)),
      bor: (a: number, b: number) => fr(int32(a) | int32(b)),
      bxor: (a: number, b: number) => fr(int32(a) ^ int32(b)),
      bnot: (a: number) => fr(~int32(a)),
      // "Shifts multiply or divide by a power of two and keep the fractional value."
      shl: (a: number, b: number) => fr(a * Math.pow(2, Math.trunc(b))),
      shr: (a: number, b: number) => fr(a / Math.pow(2, Math.trunc(b))),
      gi(a: PbValue, i: number): PbValue {
        if (!Array.isArray(a)) return 0
        const v = a[Math.trunc(i)]
        return v === undefined ? 0 : v
      },
      si(a: PbValue, i: number, v: PbValue): PbValue {
        if (Array.isArray(a)) {
          const k = Math.trunc(i)
          if (k >= 0 && k < a.length) a[k] = v
        }
        return v
      },
      len: (a: PbValue) => (Array.isArray(a) ? a.length : 0),
      call(f: PbValue, ...args: number[]): PbValue {
        if (typeof f !== 'function') throw new PatternError('Called something that is not a function')
        return f(...args)
      },
      tick() {
        if (++self.ops > self.opLimit)
          throw new PatternError('Pattern is stuck in a loop (too many iterations in one frame)')
      },
    }
  }

  private makeBuiltins(mode: NumberMode) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    const fw4 = mode === 'fw4'
    const { F, X, one } = conv(mode)
    const f1 =
      (fn: (x: number) => number) =>
      (a = 0) =>
        X(fn(F(a)))
    // Firmware 4: NaN (sqrt(-1), 0/0) shows as off.
    const clamp01 = fw4 ? (v: number) => (v > 0 ? (v < 1 ? v : 1) : 0) : (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
    const frac = (v: number) => v - Math.floor(v)
    const setColor = (r: number, g: number, b: number) => {
      self.cur[0] = clamp01(r)
      self.cur[1] = clamp01(g)
      self.cur[2] = clamp01(b)
    }
    const arr = (a: PbValue): PbArray => {
      if (!Array.isArray(a)) throw new PatternError('Expected an array')
      return a
    }
    const fnOf = (f: PbValue): PbFunction => {
      if (typeof f !== 'function') throw new PatternError('Expected a function')
      return f
    }
    const num = (v: PbValue): number => (typeof v === 'number' ? v : 0)
    const pushX = (m: Mat) => {
      // "Up to 31 transformations can be applied" (the documentation): later ones are left out.
      if (self.xformCount >= 31) return
      self.xformCount++
      self.xform = matMul(m, self.xform)
    }
    const prng = () => {
      let s = self.prngState | 0
      s ^= s << 13
      s ^= s >>> 17
      s ^= s << 5
      self.prngState = s
      return (s >>> 0) / 4294967296
    }
    const fbm = (
      x: number,
      y: number,
      z: number,
      lac: number,
      gain: number,
      oct: number,
      kind: 'fbm' | 'ridge' | 'turb',
      offset = 1
    ) => {
      let sum = 0,
        amp = 1,
        freq = 1,
        prev = 1
      const n = Math.max(1, Math.min(16, Math.floor(oct)))
      for (let o = 0; o < n; o++) {
        let v = self.perlin.noise(x * freq, y * freq, z * freq, o)
        if (kind === 'turb') v = Math.abs(v)
        if (kind === 'ridge') {
          v = offset - Math.abs(v)
          v = v * v * prev
          prev = v
        }
        sum += v * amp
        freq *= lac
        amp *= gain
      }
      return sum
    }
    const base = {
      // math
      abs: (a = 0) => (a < 0 ? -a | 0 : a),
      floor: (a = 0) => a & ~0xffff,
      ceil: (a = 0) => ((a + 0xffff) & ~0xffff) | 0,
      round: (a = 0) => ((a + 0x8000) & ~0xffff) | 0,
      trunc: (a = 0) => (a < 0 ? -(-a & ~0xffff) | 0 : a & ~0xffff),
      // Device: frac keeps the sign of its input (frac(-1.25) == -0.25), i.e. x - trunc(x).
      frac: (a = 0) => (a < 0 ? -(-a & 0xffff) | 0 : a & 0xffff),
      sqrt: f1((v) => (v < 0 ? 0 : Math.sqrt(v))),
      sin: f1(Math.sin),
      cos: f1(Math.cos),
      tan: f1(Math.tan),
      asin: f1((v) => Math.asin(Math.max(-1, Math.min(1, v)))),
      acos: f1((v) => Math.acos(Math.max(-1, Math.min(1, v)))),
      atan: f1(Math.atan),
      atan2: (y = 0, x = 0) => X(Math.atan2(F(y), F(x))),
      exp: f1(Math.exp),
      log: f1((v) => (v > 0 ? Math.log(v) : -32768)),
      log2: f1((v) => (v > 0 ? Math.log2(v) : -32768)),
      pow: (a = 0, b = 0) => X(Math.pow(F(a), F(b))),
      hypot: (a = 0, b = 0) => X(Math.hypot(F(a), F(b))),
      hypot3: (a = 0, b = 0, c = 0) => X(Math.hypot(F(a), F(b), F(c))),
      min: (a = 0, b = 0) => (a < b ? a : b),
      max: (a = 0, b = 0) => (a > b ? a : b),
      clamp: (v = 0, lo = 0, hi = 0) => (v < lo ? lo : v > hi ? hi : v),
      mod: (a = 0, b = 0) => {
        if (b === 0) return 0
        const r = a % b
        return (r !== 0 && r < 0 !== b < 0 ? r + b : r) | 0
      },
      mix: (lo = 0, hi = 0, w = 0) => X(F(lo) + (F(hi) - F(lo)) * F(w)),
      smoothstep: (lo = 0, hi = 0, v = 0) => {
        const a = F(lo),
          b = F(hi)
        const t = b === a ? (F(v) < a ? 0 : 1) : clamp01((F(v) - a) / (b - a))
        return X(t * t * (3 - 2 * t))
      },
      bezierQuadratic: (t = 0, p0 = 0, p1 = 0, p2 = 0) => {
        const u = F(t),
          m = 1 - u
        return X(m * m * F(p0) + 2 * m * u * F(p1) + u * u * F(p2))
      },
      bezierCubic: (t = 0, p0 = 0, p1 = 0, p2 = 0, p3 = 0) => {
        const u = F(t),
          m = 1 - u
        return X(m * m * m * F(p0) + 3 * m * m * u * F(p1) + 3 * m * u * u * F(p2) + u * u * u * F(p3))
      },
      random: (max = one) => X(Math.random() * F(max)),
      prng: (max = one) => X(prng() * F(max)),
      prngSeed: (seed = 0) => {
        // Returns the old seed, as the documentation says (firmware 3 and 4).
        const old = self.prngSeedValue
        self.prngSeedValue = seed
        self.prngState = seed | 0 || 0x2545f491
        return old
      },
      // waveforms and time
      time: (interval = 0) => {
        const iv = F(interval)
        if (iv <= 0) return 0
        return X(frac(self.timeMs / 1000 / (65.536 * iv)))
      },
      wave: (v = 0) => X((1 + Math.sin(frac(F(v)) * Math.PI * 2)) / 2),
      triangle: (v = 0) => {
        const f = frac(F(v))
        return X(f < 0.5 ? f * 2 : 2 - f * 2)
      },
      square: (v = 0, duty = 0) => (frac(F(v)) < F(duty) ? one : 0),
      // noise
      perlin: (x = 0, y = 0, z = 0, seed = 0) => X(self.perlin.noise(F(x), F(y), F(z), F(seed))),
      perlinFbm: (x = 0, y = 0, z = 0, lac = 0, gain = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'fbm')),
      perlinRidge: (x = 0, y = 0, z = 0, lac = 0, gain = 0, offset = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'ridge', F(offset))),
      perlinTurbulence: (x = 0, y = 0, z = 0, lac = 0, gain = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'turb')),
      setPerlinWrap: (x = 0, y = 0, z = 0) => {
        // Whole numbers from 2 to 256, as the documentation gives them (0 means no wrapping: 256).
        const w = (v: number) => Math.max(2, Math.min(256, Math.floor(F(v)) || 256))
        self.perlin.wrap = [w(x), w(y), w(z)]
        return 0
      },
      // color
      rgb: (r = 0, g = 0, b = 0) => {
        setColor(F(r), F(g), F(b))
        return 0
      },
      hsv: (h = 0, s = 0, v = 0) => {
        const c = hsvToRgb(F(h), F(s), F(v))
        setColor(c[0], c[1], c[2])
        return 0
      },
      hsv24: (h = 0, s = 0, v = 0) => {
        const c = hsvToRgb(F(h), F(s), F(v))
        setColor(c[0], c[1], c[2])
        return 0
      },
      setPalette: (p: PbValue) => {
        self.palette = Array.isArray(p) ? p.map((x) => F(typeof x === 'number' ? x : 0)) : []
        return 0
      },
      paint: (value = 0, brightness = one) => {
        const p = self.palette
        const b = F(brightness)
        if (p.length < 4) {
          setColor(0, 0, 0)
          return 0
        }
        const v = frac(F(value))
        let k = 0
        while (k + 4 < p.length && p[k + 4] <= v) k += 4
        const next = k + 4 < p.length ? k + 4 : k
        const span = p[next] - p[k]
        const t = next === k || span <= 0 ? 0 : (v - p[k]) / span
        setColor(
          (p[k + 1] + (p[next + 1] - p[k + 1]) * t) * b,
          (p[k + 2] + (p[next + 2] - p[k + 2]) * t) * b,
          (p[k + 3] + (p[next + 3] - p[k + 3]) * t) * b
        )
        return 0
      },
      // arrays
      array: (n = 0) => new Array(Math.max(0, n >> 16)).fill(0),
      arrayLength: (a: PbValue) => (arr(a).length * one) | 0,
      arraySum: (a: PbValue) => arr(a).reduce((s: number, v: PbValue) => (s + (typeof v === 'number' ? v : 0)) | 0, 0),
      arrayForEach: (a: PbValue, fn: PbValue) => {
        const A = arr(a)
        for (let i = 0; i < A.length; i++) fnOf(fn)(A[i], i * one, A)
        return 0
      },
      arrayMutate: (a: PbValue, fn: PbValue) => {
        const A = arr(a)
        for (let i = 0; i < A.length; i++) A[i] = fnOf(fn)(A[i], i * one, A)
        return 0
      },
      arrayMapTo: (src: PbValue, dest: PbValue, fn: PbValue) => {
        const S = arr(src),
          D = arr(dest)
        for (let i = 0; i < S.length && i < D.length; i++) D[i] = fnOf(fn)(S[i], i * one, S)
        return 0
      },
      arrayReduce: (a: PbValue, fn: PbValue, init: PbValue = 0) => {
        const A = arr(a)
        let acc = init
        for (let i = 0; i < A.length; i++) acc = fnOf(fn)(acc, A[i], i * one, A)
        return acc
      },
      arrayReplace: (a: PbValue, ...vals: PbValue[]) => {
        const A = arr(a)
        for (let i = 0; i < vals.length && i < A.length; i++) A[i] = vals[i]
        return 0
      },
      arrayReplaceAt: (a: PbValue, offset: PbValue = 0, ...vals: PbValue[]) => {
        const A = arr(a)
        const o = num(offset) >> 16
        for (let i = 0; i < vals.length && o + i < A.length; i++) if (o + i >= 0) A[o + i] = vals[i]
        return 0
      },
      arraySort: (a: PbValue) => {
        arr(a).sort((x, y) => num(x) - num(y))
        return 0
      },
      arraySortBy: (a: PbValue, fn: PbValue) => {
        arr(a).sort((x, y) => num(fnOf(fn)(x, y)))
        return 0
      },
      // 2D / 3D map transforms (applied to coordinates passed to render2D / render3D)
      resetTransform: () => {
        self.xformCount = 0
        self.xform = ident()
        return 0
      },
      translate: (x = 0, y = 0) => {
        pushX([1, 0, 0, F(x), 0, 1, 0, F(y), 0, 0, 1, 0, 0, 0, 0, 1])
        return 0
      },
      translate3D: (x = 0, y = 0, z = 0) => {
        pushX([1, 0, 0, F(x), 0, 1, 0, F(y), 0, 0, 1, F(z), 0, 0, 0, 1])
        return 0
      },
      scale: (x = one, y = one) => {
        pushX([F(x), 0, 0, 0, 0, F(y), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        return 0
      },
      scale3D: (x = one, y = one, z = one) => {
        pushX([F(x), 0, 0, 0, 0, F(y), 0, 0, 0, 0, F(z), 0, 0, 0, 0, 1])
        return 0
      },
      // Rotation sin/cos are 32-bit floats, like the device (sin(PI/2) is exactly 1 there).
      rotate: (a = 0) => {
        const c = Math.fround(Math.cos(F(a))),
          s = Math.fround(Math.sin(F(a)))
        pushX([c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        return 0
      },
      rotateZ: (a = 0) => {
        const c = Math.fround(Math.cos(F(a))),
          s = Math.fround(Math.sin(F(a)))
        pushX([c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        return 0
      },
      rotateX: (a = 0) => {
        const c = Math.fround(Math.cos(F(a))),
          s = Math.fround(Math.sin(F(a)))
        pushX([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1])
        return 0
      },
      rotateY: (a = 0) => {
        const c = Math.fround(Math.cos(F(a))),
          s = Math.fround(Math.sin(F(a)))
        pushX([c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 0, 0, 0, 1])
        return 0
      },
      /**
       * Apply a 4x4 matrix given as 16 numbers in column-major order (as on the device, which
       * requires exactly 16 arguments): x' = m0*x + m4*y + m8*z + m12, y' = m1*x + m5*y + m9*z + m13,
       * z' = m2*x + m6*y + m10*z + m14. The bottom row (m3, m7, m11, m15) has no effect.
       */
      transform: (...m: number[]) => {
        const v = Array.from({ length: 16 }, (_, k) => F(typeof m[k] === 'number' ? m[k] : 0))
        pushX([v[0], v[4], v[8], v[12], v[1], v[5], v[9], v[13], v[2], v[6], v[10], v[14], 0, 0, 0, 1])
        return 0
      },
      // pixel map queries
      pixelMapDimensions: () => X(self.mapDims),
      has2DMap: () => (self.mapDims === 2 ? one : 0),
      has3DMap: () => (self.mapDims === 3 ? one : 0),
      /** Call fn(index, x, y, z) for every pixel with its world-unit map coordinates (transform applied). */
      mapPixels: (fn: PbValue) => {
        if (typeof fn !== 'function') return 0
        for (let i = 0; i < self.pixelCount; i++) {
          const [x, y, z] = self.worldCoords(i)
          fn(i * one, X(x), X(y), X(z))
        }
        return 0
      },
      // clock and device stubs
      clockYear: () => X(new Date().getFullYear()),
      clockMonth: () => X(new Date().getMonth() + 1),
      clockDay: () => X(new Date().getDate()),
      clockHour: () => X(new Date().getHours()),
      clockMinute: () => X(new Date().getMinutes()),
      clockSecond: () => X(new Date().getSeconds()),
      clockWeekday: () => X(new Date().getDay() + 1),
      nodeId: () => 0,
      // Pins with nothing wired to them: an input with a pull-up reads HIGH (1), as on the device (a button between
      // the pin and ground reads LOW only while pressed); a pull-down or plain input reads LOW (0); an output reads
      // back what was last written.
      pinMode: (pin = 0, mode = 0) => {
        const p = Math.trunc(F(pin))
        self.pins.set(p, { mode: Math.trunc(F(mode)), level: self.pins.get(p)?.level ?? 0 })
        return 0
      },
      digitalWrite: (pin = 0, v = 0) => {
        const p = Math.trunc(F(pin))
        const was = self.pins.get(p) ?? { mode: 0, level: 0 }
        self.pins.set(p, { ...was, level: F(v) !== 0 ? 1 : 0 })
        return 0
      },
      digitalRead: (pin = 0) => {
        const p = Math.trunc(F(pin))
        self.notePinRead(p, 'digital')
        const st = self.pins.get(p)
        if (st && st.mode & 2) return st.level ? one : 0 // OUTPUT
        // What drives it: the Input emulator, or an input on that pin (its pull set up by the controller, as on
        // firmware 4, even if the pattern never called pinMode).
        const wired = self.hardware.pins.get(p)?.digital
        if (wired !== undefined) return wired ? one : 0
        if (!st) return 0
        return st.mode & 4 ? one : 0 // PULLUP
      },
      analogRead: (pin = 0) => {
        const p = Math.trunc(F(pin))
        self.notePinRead(p, 'analog')
        return X(clamp01(self.hardware.pins.get(p)?.analog ?? 0))
      },
      touchRead: (pin = 0) => {
        const p = Math.trunc(F(pin))
        self.notePinRead(p, 'touch')
        return X(clamp01(self.hardware.pins.get(p)?.touch ?? 0))
      },
      sequencerNext: () => {
        self.sequencer?.next()
        return 0
      },
      sequencerGetMode: () => X(self.sequencer?.mode() ?? 0),
      playlistGetPosition: () => X(self.sequencer?.position() ?? 0),
      playlistSetPosition: (n = 0) => {
        self.sequencer?.setPosition(Math.trunc(F(n)))
        return 0
      },
      playlistGetLength: () => X(self.sequencer?.length() ?? 0),
    }
    if (!fw4) return { ...base, readAdc: () => 0 } // firmware 2's analog read (nothing wired: 0)
    return { ...base, ...this.fw4Builtins(setColor, clamp01) }
  }

  /**
   * Firmware 4 mode: float versions of the built-ins whose firmware 3 versions work on 16.16 bits, and firmware 4's
   * new built-ins (phasors, sound helpers, built-in palettes, particles, placed inputs).
   */
  private fw4Builtins(setColor: (r: number, g: number, b: number) => void, clamp01: (v: number) => number) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    const fr = Math.fround
    const num = (v: PbValue | undefined): number => (typeof v === 'number' ? v : 0)
    const arr = (a: PbValue): PbArray => {
      if (!Array.isArray(a)) throw new PatternError('Expected an array')
      return a
    }
    const ffrac = (v: number) => v - Math.floor(v)
    const rgbTmp = [0, 0, 0]
    /** The palette override's colour at v, or null when it's off. Cycling runs on real time (not the speed). */
    const override = (v: number) =>
      self.paletteStops
        ? paletteAt(self.paletteStops, ffrac(v), rgbTmp)
        : overrideColor(self.paletteOverride, self.timeMs, ffrac(v), rgbTmp)
    // Override in hsv(): hue picks the palette position, saturation blends from gray (white at full value) toward
    // the palette colour, value dims it.
    const hsvOver = (h: number, s: number, v: number): boolean => {
      const c = override(h)
      if (!c) return false
      const sat = clamp01(s)
      setColor((1 - sat + sat * c[0]) * v, (1 - sat + sat * c[1]) * v, (1 - sat + sat * c[2]) * v)
      return true
    }
    // frac(phase + offset) * scale: with three arguments the offset is added before scaling, wrapping into a cycle.
    const phasor = (scale: PbValue | undefined, phase: PbValue | undefined, p: number) => {
      const sc = scale === undefined ? 1 : num(scale)
      const ph = phase === undefined ? 0 : num(phase)
      return fr(ffrac(p + ph) * sc)
    }
    const site = (s: number, rate: number, scale?: PbValue, phase?: PbValue) =>
      phasor(scale, phase, self.phasorPhase(s, rate))
    const per = (seconds: number) => (seconds === 0 || !Number.isFinite(seconds) ? 0 : 1 / seconds)
    const coords = (c: PbValue[]) => c.map(num)
    return {
      // math on floats
      abs: (a = 0) => Math.abs(a),
      floor: (a = 0) => Math.floor(a),
      ceil: (a = 0) => Math.ceil(a),
      // Rounds .5 up, as firmware 3 does (not measured on firmware 4 yet).
      round: (a = 0) => fr(Math.floor(a + 0.5)),
      trunc: (a = 0) => Math.trunc(a),
      frac: (a = 0) => fr(a - Math.trunc(a)), // frac(-5.5) == -0.5
      mod: (a = 0, b = 0) => {
        if (b === 0) return 0 // measured on firmware 4.0
        const r = a % b
        return fr(r !== 0 && r < 0 !== b < 0 ? r + b : r)
      },
      sqrt: (a = 0) => fr(Math.sqrt(a)),
      asin: (a = 0) => fr(Math.asin(a)),
      acos: (a = 0) => fr(Math.acos(a)),
      log: (a = 0) => fr(Math.log(a)),
      log2: (a = 0) => fr(Math.log2(a)),
      prngSeed: (seed = 0) => {
        const old = self.prngSeedValue
        self.prngSeedValue = seed
        self.prngState = Math.trunc(seed * 65536) | 0 || 0x2545f491
        return old
      },
      // "loops about every 65.536*interval seconds"; scaled by the global speed.
      time: (interval = 0) => {
        if (!(interval > 0)) return 0
        return fr(ffrac(self.patternMs / 1000 / (65.536 * interval)))
      },
      // arrays: float lengths and indexes
      array: (n = 0) => new Array(Math.max(0, Math.trunc(n) || 0)).fill(0),
      arrayLength: (a: PbValue) => arr(a).length,
      arraySum: (a: PbValue) => arr(a).reduce((s: number, v: PbValue) => fr(s + num(v)), 0),
      arrayReplaceAt: (a: PbValue, offset: PbValue = 0, ...vals: PbValue[]) => {
        const A = arr(a)
        const o = Math.trunc(num(offset))
        for (let i = 0; i < vals.length && o + i < A.length; i++) if (o + i >= 0) A[o + i] = vals[i]
        return 0
      },
      // colour, with the palette override
      hsv: (h = 0, s = 0, v = 0) => {
        if (hsvOver(h, s, v)) return 0
        const c = hsvToRgb(h, s, v)
        setColor(c[0], c[1], c[2])
        return 0
      },
      hsv24: (h = 0, s = 0, v = 0) => {
        if (hsvOver(h, s, v)) return 0
        const c = hsvToRgb(h, s, v)
        setColor(c[0], c[1], c[2])
        return 0
      },
      paint: (value = 0, brightness = 1) => {
        const c = override(value) ?? (self.palette.length >= 4 ? paletteAt(self.palette, ffrac(value), rgbTmp) : null)
        if (!c) setColor(0, 0, 0)
        else setColor(c[0] * brightness, c[1] * brightness, c[2] * brightness)
        return 0
      },
      // "one of the enabled palettes by index" (the Palettes tab's list: built-ins switched on, then the user's).
      // Out of range wraps, so stepping through with ++ cycles (not documented). None enabled: no palette.
      setPaletteFrom: (index = 0) => {
        const list = paletteSet.enabled
        const n = list.length
        if (!n) {
          self.palette = []
          return 0
        }
        const i = ((Math.trunc(index) % n) + n) % n || 0
        self.palette = list[i].stops.slice()
        return 0
      },
      paletteCount: () => paletteSet.enabled.length,
      // phasors (the generated code passes the call site first)
      phasorHz: (s: number, rate = 0, scale?: PbValue, phase?: PbValue) => site(s, rate, scale, phase),
      phasorBpm: (s: number, bpm = 0, scale?: PbValue, phase?: PbValue) => site(s, bpm / 60, scale, phase),
      phasorSec: (s: number, sec = 0, scale?: PbValue, phase?: PbValue) => site(s, per(sec), scale, phase),
      phasorMin: (s: number, min = 0, scale?: PbValue, phase?: PbValue) => site(s, per(min * 60), scale, phase),
      phasorHr: (s: number, hr = 0, scale?: PbValue, phase?: PbValue) => site(s, per(hr * 3600), scale, phase),
      phasorBeat: (scale?: PbValue, phase?: PbValue) => phasor(scale, phase, self.soundAnalysis.beatPhase),
      beat: (scale?: PbValue, phase?: PbValue) => phasor(scale, phase, self.soundAnalysis.beatPhase),
      phasorBar: (scale?: PbValue, phase?: PbValue) => phasor(scale, phase, self.soundAnalysis.barPhase()),
      // sound
      agc: () => fr(self.soundAnalysis.agc),
      tempo: () => fr(self.soundAnalysis.tempo),
      beatConfidence: () => fr(self.soundAnalysis.confidence),
      // particles
      particlesCreate: (maxCount = 0, dims = 0) => self.particles.create(maxCount, dims),
      particlesX: (p = 0) => self.particles.array(p, 'x'),
      particlesY: (p = 0) => self.particles.array(p, 'y'),
      particlesZ: (p = 0) => self.particles.array(p, 'z'),
      particlesRadius: (p = 0) => self.particles.array(p, 'r'),
      particlesBuild: (p = 0) => {
        self.particles.build(p)
        return 0
      },
      particlesQuery: (p = 0, fn: PbValue = 0, ...c: PbValue[]) => {
        if (typeof fn !== 'function') throw new PatternError('particlesQuery needs a function to call')
        return fr(self.particles.query(p, (...a) => fn(...a.map(fr)), coords(c)))
      },
      particlesProximity: (p = 0, ...c: PbValue[]) => fr(self.particles.proximity(p, coords(c))),
      particlesDensity: (p = 0, limit = 0, ...c: PbValue[]) => fr(self.particles.density(p, limit, coords(c))),
      // placed inputs (buttons, analog, touch, rotary): the Controls tab places them (inputs.ts)
      ...self.inputs.builtins(fr),
    }
  }
}
