// The emulator: runs a compiled pattern over the pixels, with maps, controls and built-ins.

import { CodeGen } from './codegen.ts'
import { hsvToRgb } from './color.ts'
import { PatternError } from './errors.ts'
import { ONE, fdiv, fmod, fmul, fromFixed, toFixed } from './fixed.ts'
import { tokenize } from './lexer.ts'
import { Parser } from './parser.ts'
import { Perlin } from './perlin.ts'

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

const BOARD_LIGHT = 0.5
const BOARD_ACCEL = [0, 0, 0.03]

/** Sound values from a sensor board (or the PC's audio), as patterns see them. */
export interface SoundSensors {
  frequencyData: number[] // 32 bands, fractions of the board's 16-bit range
  energyAverage: number
  maxFrequencyMagnitude: number
  maxFrequency: number // Hz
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

  private mod: CompiledPattern | null = null
  private source = ''
  private opLimit: number
  private ops = 0
  private cur = [0, 0, 0]
  private palette: number[] = []
  private xform: Mat = ident()
  private perlin = new Perlin()
  private prngState = 0x2545f491
  private builtins: Record<string, Builtin>

  constructor(opts: EmulatorOptions = {}) {
    this.mapMode = opts.mapMode ?? 'contain'
    this.opLimit = opts.opLimit ?? 20_000_000
    this.builtins = this.makeBuiltins()
  }

  // ── Loading ──

  load(source: string): void {
    this.source = source
    const prog = new Parser(tokenize(source)).program()
    const gen = new CodeGen(new Set(Object.keys(this.builtins)))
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
    this.resetState()
    const mod = factory(this.builtins, this.runtime())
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
    try {
      if (this.sound) this.applySound(this.sound)
      if (this.exportedFuncs.includes('beforeRender') && funcs.beforeRender) funcs.beforeRender(toFixed(deltaMs))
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
        const idx = i * ONE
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
          if (fnName === 'render2D') fn(idx, toFixed(x), toFixed(y))
          else fn(idx, toFixed(x), toFixed(y), toFixed(z))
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
    return fromFixed(f(...args.map(toFixed)))
  }

  getVar(name: string): number | number[] | null {
    const v = this.mod?.vars[name]
    if (!v) return null
    const raw = v.get()
    if (Array.isArray(raw)) return raw.map((x) => (typeof x === 'number' ? fromFixed(x) : 0))
    return typeof raw === 'number' ? fromFixed(raw) : 0
  }

  getVarRaw(name: string): PbValue | undefined {
    return this.mod?.vars[name]?.get()
  }

  /** Set the pattern's exported sensor-board sound variables (the ones it declares). */
  applySound(s: SoundSensors): void {
    const vars = this.mod?.vars
    if (!vars) return
    if (vars.frequencyData) vars.frequencyData.set(s.frequencyData.map(toFixed))
    if (vars.energyAverage) vars.energyAverage.set(toFixed(s.energyAverage))
    if (vars.maxFrequencyMagnitude) vars.maxFrequencyMagnitude.set(toFixed(s.maxFrequencyMagnitude))
    if (vars.maxFrequency) vars.maxFrequency.set(toFixed(s.maxFrequency))
    // The rest of the board. Many patterns check for a board with `export var light = -1` and
    // `light != -1`, so a connected board must set these too: a medium-lit room, lying flat
    // (about 1 g on z in the board's units) and nothing on the analog inputs.
    if (vars.light) vars.light.set(toFixed(BOARD_LIGHT))
    if (vars.accelerometer) vars.accelerometer.set(BOARD_ACCEL.map(toFixed))
    if (vars.analogInputs) vars.analogInputs.set([0, 0, 0, 0, 0])
  }

  setVar(name: string, value: number | number[]): void {
    const v = this.mod?.vars[name]
    if (!v) return
    v.set(Array.isArray(value) ? value.map(toFixed) : toFixed(value))
  }

  // ── Internals shared with generated code ──

  private runtime() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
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

  private makeBuiltins() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this
    const F = fromFixed
    const X = toFixed
    const f1 =
      (fn: (x: number) => number) =>
      (a = 0) =>
        X(fn(F(a)))
    const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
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
    return {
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
      random: (max = ONE) => X(Math.random() * F(max)),
      prng: (max = ONE) => X(prng() * F(max)),
      prngSeed: (seed = 0) => {
        self.prngState = seed | 0 || 0x2545f491
        return 0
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
      square: (v = 0, duty = 0) => (frac(F(v)) < F(duty) ? ONE : 0),
      // noise
      perlin: (x = 0, y = 0, z = 0, seed = 0) => X(self.perlin.noise(F(x), F(y), F(z), F(seed))),
      perlinFbm: (x = 0, y = 0, z = 0, lac = 0, gain = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'fbm')),
      perlinRidge: (x = 0, y = 0, z = 0, lac = 0, gain = 0, offset = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'ridge', F(offset))),
      perlinTurbulence: (x = 0, y = 0, z = 0, lac = 0, gain = 0, oct = 0) =>
        X(fbm(F(x), F(y), F(z), F(lac), F(gain), F(oct), 'turb')),
      setPerlinWrap: (x = 0, y = 0, z = 0) => {
        const w = (v: number) => Math.max(1, Math.min(256, Math.floor(F(v)) || 256))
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
      paint: (value = 0, brightness = ONE) => {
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
      arrayLength: (a: PbValue) => (arr(a).length * ONE) | 0,
      arraySum: (a: PbValue) => arr(a).reduce((s: number, v: PbValue) => (s + (typeof v === 'number' ? v : 0)) | 0, 0),
      arrayForEach: (a: PbValue, fn: PbValue) => {
        const A = arr(a)
        for (let i = 0; i < A.length; i++) fnOf(fn)(A[i], i * ONE, A)
        return 0
      },
      arrayMutate: (a: PbValue, fn: PbValue) => {
        const A = arr(a)
        for (let i = 0; i < A.length; i++) A[i] = fnOf(fn)(A[i], i * ONE, A)
        return 0
      },
      arrayMapTo: (src: PbValue, dest: PbValue, fn: PbValue) => {
        const S = arr(src),
          D = arr(dest)
        for (let i = 0; i < S.length && i < D.length; i++) D[i] = fnOf(fn)(S[i], i * ONE, S)
        return 0
      },
      arrayReduce: (a: PbValue, fn: PbValue, init: PbValue = 0) => {
        const A = arr(a)
        let acc = init
        for (let i = 0; i < A.length; i++) acc = fnOf(fn)(acc, A[i], i * ONE, A)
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
      scale: (x = ONE, y = ONE) => {
        pushX([F(x), 0, 0, 0, 0, F(y), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
        return 0
      },
      scale3D: (x = ONE, y = ONE, z = ONE) => {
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
      has2DMap: () => (self.mapDims === 2 ? ONE : 0),
      has3DMap: () => (self.mapDims === 3 ? ONE : 0),
      /** Call fn(index, x, y, z) for every pixel with its world-unit map coordinates (transform applied). */
      mapPixels: (fn: PbValue) => {
        if (typeof fn !== 'function') return 0
        for (let i = 0; i < self.pixelCount; i++) {
          const [x, y, z] = self.worldCoords(i)
          fn(i * ONE, X(x), X(y), X(z))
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
      pinMode: () => 0,
      digitalWrite: () => 0,
      digitalRead: () => 0,
      analogRead: () => 0,
      touchRead: () => 0,
      sequencerNext: () => 0,
      sequencerGetMode: () => 0,
      playlistGetPosition: () => 0,
      playlistSetPosition: () => 0,
      playlistGetLength: () => 0,
    }
  }
}
