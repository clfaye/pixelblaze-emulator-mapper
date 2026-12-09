// "Port to firmware 4": what may change when a pattern written for 16.16 fixed point (firmware 2.x / 3.x) runs with
// firmware 4's 32-bit floats. Two parts, both without a page so they can be tested:
// - checkSource(): points at lines likely to behave differently (a guess from the code: it can't know the values);
// - compareRuns(): runs the pattern in both emulator modes on the same pixels and measures how different it looks.

import { PixelblazeEmulator } from '../engine/index.ts'
import type { NumberMode } from '../engine/fixed.ts'
import { tokenize } from '../engine/lexer.ts'
import { type Node, Parser } from '../engine/parser.ts'
import type { SavedPattern } from './state.ts'

export type FindingKind = 'range' | 'bitwise' | 'shift' | 'precision' | 'divzero' | 'domain' | 'syntax' | 'names'

export interface Finding {
  line: number
  kind: FindingKind
  text: string
  /** The line's code (trimmed). */
  code: string
}

export const KIND_LABEL: Record<FindingKind, string> = {
  range: 'Past ±32768',
  bitwise: 'Bitwise on fractions',
  shift: 'Shift',
  precision: 'Precision',
  divzero: 'Division by zero',
  domain: 'Log or square root',
  syntax: 'Not in firmware 4',
  names: 'Names',
}

let checker: PixelblazeEmulator | null = null
const emuForChecks = (): PixelblazeEmulator => (checker ??= new PixelblazeEmulator())

/** Compile only, in one mode: the error message, or null when it compiles. */
export function compileError(source: string, mode: NumberMode): string | null {
  try {
    emuForChecks().compile(source, mode)
    return null
  } catch (e) {
    return (e as Error).message
  }
}

/** Firmware 4's built-in names that firmware 3 doesn't have. */
export function fw4OnlyNames(): Set<string> {
  const e = emuForChecks()
  const fw3 = new Set(Object.keys(e.builtinsFor('fw3')))
  return new Set(Object.keys(e.builtinsFor('fw4')).filter((n) => !fw3.has(n)))
}

// Built-ins whose result usually has a fraction.
const FRACTIONAL_CALLS = new Set([
  'time',
  'wave',
  'triangle',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sqrt',
  'hypot',
  'hypot3',
  'random',
  'prng',
  'perlin',
  'perlinFbm',
  'perlinRidge',
  'perlinTurbulence',
  'frac',
  'mix',
  'smoothstep',
  'exp',
  'log',
  'log2',
  'pow',
  'bezierQuadratic',
  'bezierCubic',
  'phasorHz',
  'phasorBpm',
  'phasorSec',
  'phasorMin',
  'phasorHr',
  'phasorBeat',
  'beat',
  'phasorBar',
])
// Built-ins whose result stays within -1..1.
const UNIT_CALLS = new Set([
  'time',
  'wave',
  'triangle',
  'square',
  'sin',
  'cos',
  'frac',
  'perlin',
  'smoothstep',
  'phasorBeat',
  'beat',
  'phasorBar',
])
// Built-ins whose result swings through 0 (or below).
const ZEROABLE_CALLS = new Set([
  'sin',
  'cos',
  'tan',
  'wave',
  'triangle',
  'frac',
  'mod',
  'perlin',
  'perlinFbm',
  'perlinRidge',
  'perlinTurbulence',
  'random',
  'prng',
  'time',
  'atan',
  'atan2',
  'asin',
  'log',
  'log2',
])
const INTEGER_CALLS = new Set(['floor', 'ceil', 'round', 'trunc', 'arrayLength'])
const SAFE_DIVISORS = new Set(['pixelCount', 'PI', 'PI2', 'PI3_4', 'PISQ', 'E', 'LN2', 'LN10', 'SQRT2', 'SQRT1_2'])
const BITWISE = new Set(['&', '|', '^'])

type Visit = (n: Node, parent: Node | null) => void
function walk(v: unknown, fn: Visit, parent: Node | null = null): void {
  if (!v || typeof v !== 'object') return
  if (Array.isArray(v)) {
    for (const x of v) walk(x, fn, parent)
    return
  }
  const n = v as Node
  // Plain objects without a kind (a var's { name, init }) are looked into, not visited.
  const isNode = typeof n.k === 'string'
  if (isNode) fn(n, parent)
  for (const key in n) if (key !== 'k' && key !== 'line') walk(n[key], fn, isNode ? n : parent)
}

/** Point at lines likely to behave differently between 16.16 fixed point and 32-bit floats. */
export function checkSource(source: string): Finding[] {
  const lines = source.split('\n')
  const out: Finding[] = []
  const seen = new Set<string>()
  const add = (line: number, kind: FindingKind, text: string) => {
    const k = `${line}:${kind}:${text}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ line, kind, text, code: (lines[line - 1] ?? '').trim().slice(0, 120) })
  }

  // Names first: they don't need the code to parse.
  const e3 = compileError(source, 'fw3')
  const e4 = compileError(source, 'fw4')
  const lineOf = (msg: string) => Number(/^Line (\d+)/.exec(msg)?.[1] ?? 0)
  if (e4 && !e3) add(lineOf(e4), 'names', `Doesn't compile for firmware 4: ${e4}`)
  if (e3 && !e4) add(lineOf(e3), 'names', `Only compiles for firmware 4 (firmware 3 says: ${e3}).`)

  let toks
  let prog: Node[]
  try {
    toks = tokenize(source)
    prog = new Parser(toks).program()
  } catch {
    return out
  }
  for (const t of toks) {
    if (t.t === 'id' && (t.v === 'let' || t.v === 'const'))
      add(t.line, 'syntax', `'${t.v}' is listed as not supported in firmware 4's reference: use var.`)
    if (t.t === 'id' && t.v === 'do')
      add(t.line, 'syntax', "do … while is listed as not supported in firmware 4's reference: use while.")
    if (t.t === 'op' && (t.v === '**' || t.v === '**='))
      add(t.line, 'syntax', "** is listed as not supported in firmware 4's reference: use pow(a, b).")
  }

  const fw4Names = fw4OnlyNames()
  // The pattern's own names that firmware 4 also uses for a built-in.
  walk(prog, (n) => {
    const own =
      n.k === 'FuncDecl' ? [n.name] : n.k === 'Var' ? n.decls.map((d: { name: string }) => d.name) : ([] as string[])
    for (const name of own)
      if (fw4Names.has(name))
        add(
          n.line,
          'names',
          `'${name}' is a built-in in firmware 4. Your own ${name} is used here; renaming it avoids surprises.`
        )
  })

  // Render coordinates (x, y, z of render2D / render3D) are fractions.
  const fracNames = new Set<string>()
  for (const s of prog)
    if (s.k === 'FuncDecl' && (s.name === 'render2D' || s.name === 'render3D'))
      for (const p of s.params.slice(1)) fracNames.add(p)
  const coordNames = new Set(fracNames)
  const mayHaveFraction = (n: Node): boolean => {
    switch (n.k) {
      case 'Num':
        return !Number.isInteger(n.v)
      case 'Id':
        return fracNames.has(n.name)
      case 'Call':
        if (n.callee.k === 'Id' && INTEGER_CALLS.has(n.callee.name)) return false
        return n.callee.k === 'Id' && FRACTIONAL_CALLS.has(n.callee.name)
      case 'Binary':
        if (BITWISE.has(n.op)) return false
        if (n.op === '/') return true
        if (n.op === '+' || n.op === '-' || n.op === '*' || n.op === '%' || n.op === '<<' || n.op === '>>')
          return mayHaveFraction(n.l) || mayHaveFraction(n.r)
        return false
      case 'Unary':
        return n.op === '~' ? false : mayHaveFraction(n.arg)
      case 'Cond':
        return mayHaveFraction(n.a) || mayHaveFraction(n.b)
      case 'Logical':
        return mayHaveFraction(n.l) || mayHaveFraction(n.r)
      case 'Assign':
        return mayHaveFraction(n.value)
    }
    return false
  }
  // Variables set from fractional values somewhere are fractional too (a few rounds, for chains).
  for (let round = 0; round < 3; round++)
    walk(prog, (n) => {
      if (n.k === 'Assign' && n.target.k === 'Id' && mayHaveFraction(n.op === '=' ? n.value : n))
        fracNames.add(n.target.name)
      if (n.k === 'Var') for (const d of n.decls) if (d.init && mayHaveFraction(d.init)) fracNames.add(d.name)
    })

  // Could this be 0 (or negative)? Only flagged for values that obviously swing through 0: render coordinates
  // (after a translate they cross 0), differences, and waves, noise and remainders. A plain variable or a slider
  // value isn't flagged: that would mark nearly every division.
  const mayBeZero = (n: Node): boolean => {
    if (n.k === 'Num') return n.v <= 0
    if (n.k === 'Id') return !SAFE_DIVISORS.has(n.name) && coordNames.has(n.name)
    let hit = false
    walk(n, (m) => {
      if (m.k === 'Binary' && m.op === '-') hit = true
      if (m.k === 'Unary' && m.op === '-') hit = true
      if (m.k === 'Id' && coordNames.has(m.name)) hit = true
      if (m.k === 'Call' && m.callee.k === 'Id' && ZEROABLE_CALLS.has(m.callee.name)) hit = true
    })
    return hit
  }
  // Known to stay within -1..1 (so multiplying it by a literal under 32768 can't overflow).
  const unitBounded = (n: Node): boolean => {
    if (n.k === 'Num') return Math.abs(n.v) <= 1
    if (n.k === 'Id') return coordNames.has(n.name)
    if (n.k === 'Call') return n.callee.k === 'Id' && UNIT_CALLS.has(n.callee.name)
    if (n.k === 'Binary' && n.op === '*') return unitBounded(n.l) && unitBounded(n.r)
    return false
  }
  const isBigLiteral = (n: Node) => n.k === 'Num' && Math.abs(n.v) >= 256
  const tiny = 2 / 65536
  walk(prog, (n) => {
    const line = n.line
    if (n.k === 'Num') {
      if (Math.abs(n.v) >= 32768)
        add(line, 'range', `${n.v} is past ±32768: firmware 3 can't hold it (it wraps around); firmware 4 can.`)
      else if (n.v !== 0 && Math.abs(n.v) < tiny)
        add(
          line,
          'precision',
          `${n.v} is below firmware 3's smallest step (1/65536, about 0.000015): there it rounds to 0 or one step, ` +
            'in firmware 4 it keeps its value.'
        )
    }
    if (n.k === 'Binary' || n.k === 'Assign') {
      const op = n.k === 'Assign' ? n.op.slice(0, -1) : n.op
      const l = n.k === 'Assign' ? n.target : n.l
      const r = n.k === 'Assign' ? n.value : n.r
      if (op === '*' && ((isBigLiteral(l) && !unitBounded(r)) || (isBigLiteral(r) && !unitBounded(l))))
        add(
          line,
          'range',
          'Multiplying by a large number can go past ±32768: firmware 3 wraps around there, firmware 4 keeps going.'
        )
      if (BITWISE.has(op) && (mayHaveFraction(l) || mayHaveFraction(r)))
        add(
          line,
          'bitwise',
          `${op} on a value that may have a fraction: firmware 3 keeps the fraction bits (0.5 | 0.25 is 0.75), ` +
            'firmware 4 drops the fraction first (0.5 | 0.25 is 0).'
        )
      if (op === '<<' || op === '>>') {
        const plainInt = l.k === 'Num' && Number.isInteger(l.v) && l.v >= 0
        if (!plainInt)
          add(
            line,
            'shift',
            `${op} on a value that may be negative or have a fraction: firmware 3 shifts its 16.16 bits (rounding ` +
              'down to 1/65536, wrapping past ±32768), firmware 4 multiplies or divides by a power of two exactly.'
          )
      }
      if ((op === '/' || op === '%') && mayBeZero(r))
        add(
          line,
          'divzero',
          `If what this ${op === '/' ? 'divides' : 'takes the remainder'} by can be 0: firmware 3 gives 0, firmware 4 ` +
            'gives Infinity or NaN (NaN shows as off).'
        )
      if ((op === '==' || op === '!=' || op === '===' || op === '!==') && (mayHaveFraction(l) || mayHaveFraction(r)))
        add(
          line,
          'precision',
          'Compares fractions exactly: 16.16 and floats round differently, so this can match in one and not the other.'
        )
    }
    if (n.k === 'Call' && n.callee.k === 'Id' && n.args[0]) {
      const f = n.callee.name
      if ((f === 'log' || f === 'log2' || f === 'sqrt') && mayBeZero(n.args[0]))
        add(
          line,
          'domain',
          `If ${f}() can get ${f === 'sqrt' ? 'a negative number' : '0 or less'}: firmware 3 gives ` +
            `${f === 'sqrt' ? '0' : '-32768'}, firmware 4 gives ${f === 'sqrt' ? 'NaN' : '-Infinity or NaN'} ` +
            '(NaN shows as off).'
        )
    }
    if (n.k === 'Unary' && n.op === '~' && mayHaveFraction(n.arg))
      add(
        line,
        'bitwise',
        '~ on a value that may have a fraction: firmware 3 rounds it down first, firmware 4 drops the fraction ' +
          '(toward zero), so negative fractions differ (~-0.5 is 0 in firmware 3, -1 in firmware 4).'
      )
    // Accumulators that only grow: x += delta…, x = x + …
    if (n.k === 'Assign' && n.target.k === 'Id') {
      const name = n.target.name
      const grows =
        (n.op === '+=' && !hasMod(n.value)) ||
        (n.op === '=' && n.value.k === 'Binary' && n.value.op === '+' && isId(n.value.l, name) && !hasMod(n.value))
      if (grows && mentions(n.value, 'delta'))
        add(
          line,
          'precision',
          `${name} keeps growing with time: firmware 3 wraps it at 32768; in firmware 4 small steps stop adding up ` +
            'once it is large (adding 0.001 does nothing past about 16000). Wrap it, e.g. with % or mod().'
        )
    }
    if (n.k === 'Seq') add(line, 'syntax', "Comma expressions are listed as not supported in firmware 4's reference.")
  })

  // Closures: a function inside a function using the outer one's locals.
  const checkFn = (params: string[], body: Node[], outer: Set<string>) => {
    const locals = new Set<string>(params)
    walk(body, (n) => {
      if (n.k === 'Var') for (const d of n.decls) locals.add(d.name)
    })
    walk(body, (n) => {
      if (n.k === 'Id' && outer.has(n.name) && !locals.has(n.name))
        add(
          n.line,
          'syntax',
          `This inner function uses '${n.name}' from the function around it: in firmware 4 functions see only ` +
            'globals and their own parameters. Make it a global or pass it in.'
        )
    })
    walk(body, (n, parent) => {
      if ((n.k === 'Func' || n.k === 'FuncDecl') && parent) checkFn(n.params, n.body, new Set([...outer, ...locals]))
    })
  }
  walk(prog, (n) => {
    // Top-level functions: declarations and function expressions outside any function (arrow functions in globals).
    if (n.k === 'FuncDecl' || n.k === 'Func') checkFn(n.params, n.body, new Set())
  })

  return out.sort((a, b) => a.line - b.line)
}

const isId = (n: Node, name: string) => n.k === 'Id' && n.name === name
function mentions(n: Node, name: string): boolean {
  let found = false
  walk(n, (m) => {
    if (m.k === 'Id' && m.name === name) found = true
  })
  return found
}
function hasMod(n: Node): boolean {
  let found = false
  walk(n, (m) => {
    if ((m.k === 'Binary' && m.op === '%') || (m.k === 'Call' && m.callee.k === 'Id' && m.callee.name === 'mod'))
      found = true
  })
  return found
}

/** A firmware 4 copy of a library pattern (the original is kept): same code, marked for firmware 4. */
export function fw4CopyOf(p: SavedPattern, id: string, existingNames: string[] = []): SavedPattern {
  const base = `${p.name} (firmware 4)`
  let name = base
  for (let k = 2; existingNames.includes(name); k++) name = `${base} ${k}`
  return { id, name, source: p.source, preview: p.preview, firmware: 4, portedFrom: p.id }
}

// ── Running both ways ──

export interface RunSetup {
  pixelCount: number
  map: number[][] | null
  mapMode: 'contain' | 'fill'
  /** Saved control settings: name -> arguments. */
  controls?: Record<string, number[]>
  /** Frames to run, and their length (fixed time, so both runs see the same clock). */
  frames?: number
  frameMs?: number
  /** Width of the time-lapse picture (sampled pixels). */
  width?: number
}

export interface RunResult {
  error: string | null
  /** Time-lapse: one row per frame, `width` sampled pixels per row, RGBA. */
  image: Uint8ClampedArray
  width: number
  height: number
}

export type Verdict = 'identical' | 'slightly different' | 'very different' | 'fails'

export interface Comparison {
  fw3: RunResult
  fw4: RunResult
  /** Per-channel difference in 0..255 steps, over every pixel of every frame. */
  meanDiff: number
  maxDiff: number
  /** Share of frames (0..1) where any channel differs by more than two steps (rounding differences don't count). */
  framesDiffering: number
  verdict: Verdict
  /** One plain sentence. */
  text: string
}

/** Same random numbers in both runs, restored afterwards. */
function seededRandom<T>(fn: () => T): T {
  const real = Math.random
  let s = 0x9e3779b9
  Math.random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
  try {
    return fn()
  } finally {
    Math.random = real
  }
}

function runOnce(source: string, mode: NumberMode, setup: RunSetup): { frames: Float32Array[]; result: RunResult } {
  const frames = setup.frames ?? 120
  const W = setup.width ?? 100
  const image = new Uint8ClampedArray(W * frames * 4)
  const out: Float32Array[] = []
  const result: RunResult = { error: null, image, width: W, height: frames }
  const e = new PixelblazeEmulator({ numberMode: mode, opLimit: 2_000_000 })
  seededRandom(() => {
    try {
      e.setPixelCount(setup.pixelCount)
      e.setMapMode(setup.mapMode)
      e.setMap(setup.map)
      e.load(source)
      for (const [name, args] of Object.entries(setup.controls ?? {}))
        if (e.controls.some((c) => c.name === name)) e.callControl(name, ...args)
      const n = setup.pixelCount
      for (let row = 0; row < frames; row++) {
        const col = Float32Array.from(e.renderFrame(setup.frameMs ?? 1000 / 30))
        out.push(col)
        for (let x = 0; x < W; x++) {
          const i = Math.min(n - 1, Math.floor(((x + 0.5) / W) * n))
          const o = (row * W + x) * 4
          image[o] = col[i * 3] * 255
          image[o + 1] = col[i * 3 + 1] * 255
          image[o + 2] = col[i * 3 + 2] * 255
          image[o + 3] = 255
        }
      }
    } catch (err) {
      result.error = (err as Error).message
      for (let o = 0; o < image.length; o += 4) {
        image[o] = 90
        image[o + 3] = 255
      }
    }
  })
  return { frames: out, result }
}

/** Run the pattern in firmware 3 and firmware 4 mode on the same pixels and fixed-time frames, and compare. */
export function compareRuns(source: string, setup: RunSetup): Comparison {
  const a = runOnce(source, 'fw3', setup)
  const b = runOnce(source, 'fw4', setup)
  let sum = 0
  let count = 0
  let max = 0
  let differing = 0
  const nf = Math.min(a.frames.length, b.frames.length)
  for (let f = 0; f < nf; f++) {
    const x = a.frames[f]
    const y = b.frames[f]
    let frameMax = 0
    for (let i = 0; i < x.length; i++) {
      const d = Math.abs(x[i] - y[i]) * 255
      sum += d
      if (d > frameMax) frameMax = d
    }
    count += x.length
    if (frameMax > max) max = frameMax
    if (frameMax > 2) differing++
  }
  const meanDiff = count ? sum / count : 0
  const framesDiffering = nf ? differing / nf : 0
  let verdict: Verdict
  let text: string
  if (a.result.error || b.result.error) {
    verdict = 'fails'
    text = b.result.error
      ? `Doesn't run in firmware 4 mode: ${b.result.error}`
      : `Doesn't run in firmware 3 mode: ${a.result.error}`
  } else {
    verdict = max <= 2 ? 'identical' : meanDiff <= 3 && max <= 64 ? 'slightly different' : 'very different'
    const pct = Math.round(framesDiffering * 100)
    text =
      verdict === 'identical'
        ? 'Looks the same in both modes (no colour differs by more than 2 steps of 255).'
        : `${verdict === 'slightly different' ? 'Slightly' : 'Very'} different: colours differ by ` +
          `${meanDiff.toFixed(1)} steps on average (of 255), at most ${Math.round(max)}; ${pct}% of frames differ.`
  }
  return { fw3: a.result, fw4: b.result, meanDiff, maxDiff: max, framesDiffering, verdict, text }
}
