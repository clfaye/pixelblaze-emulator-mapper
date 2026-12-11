// Generating a JavaScript closure from the syntax tree, with fixed-point semantics.

import { METHOD_BUILTINS, arityProblem } from './arity.ts'
import { PatternError } from './errors.ts'
import { ONE, type NumberMode, literalToFixed } from './fixed.ts'
import type { Node } from './parser.ts'

const GPIO_CONSTANTS: Record<string, number> = {
  INPUT: 1,
  OUTPUT: 2,
  PULLUP: 4,
  INPUT_PULLUP: 5,
  PULLDOWN: 8,
  INPUT_PULLDOWN: 9,
  OPEN_DRAIN: 16,
  OUTPUT_OPEN_DRAIN: 18,
  ANALOG: 192,
  HIGH: 1,
  LOW: 0,
  SEQ_OFF: 0,
  SEQ_SHUFFLE_ALL: 1,
  SEQ_PLAYLIST: 2,
  SEQ_SYNCHRONIZED: 3,
}
const MATH_CONSTANTS: Record<string, number> = {
  PI: Math.PI,
  PI2: Math.PI * 2,
  PI3_4: (Math.PI * 3) / 4,
  PISQ: Math.PI * Math.PI,
  E: Math.E,
  LN2: Math.LN2,
  LN10: Math.LN10,
  LOG2E: Math.LOG2E,
  LOG10E: Math.LOG10E,
  SQRT1_2: Math.SQRT1_2,
  SQRT2: Math.SQRT2,
}

/** Built-in constants / live variables: name -> JS expression in generated code. */
export const BUILTIN_VALUES: Record<string, string> = {
  pixelCount: 'R.pixelCount',
  PI: String(literalToFixedStatic(Math.PI)),
  PI2: String(literalToFixedStatic(Math.PI * 2)),
  PI3_4: String(literalToFixedStatic((Math.PI * 3) / 4)),
  PISQ: String(literalToFixedStatic(Math.PI * Math.PI)),
  E: String(literalToFixedStatic(Math.E)),
  LN2: String(literalToFixedStatic(Math.LN2)),
  LN10: String(literalToFixedStatic(Math.LN10)),
  LOG2E: String(literalToFixedStatic(Math.LOG2E)),
  LOG10E: String(literalToFixedStatic(Math.LOG10E)),
  SQRT1_2: String(literalToFixedStatic(Math.SQRT1_2)),
  SQRT2: String(literalToFixedStatic(Math.SQRT2)),
  // GPIO and sequencer constants, from the device compiler's ESP32 table (Pixelblaze 3).
  ...Object.fromEntries(Object.entries(GPIO_CONSTANTS).map(([k, v]) => [k, String(v * ONE)])),
}
/** The same names in firmware 4 mode: 32-bit floats. */
export const BUILTIN_VALUES_FW4: Record<string, string> = {
  pixelCount: 'R.pixelCount',
  ...Object.fromEntries(Object.entries(MATH_CONSTANTS).map(([k, v]) => [k, floatLiteral(v)])),
  ...Object.fromEntries(Object.entries(GPIO_CONSTANTS).map(([k, v]) => [k, String(v)])),
}
/** A number as a float32 literal in generated code. */
export function floatLiteral(v: number): string {
  const f = Math.fround(v)
  return Object.is(f, -0) ? '(-0)' : `(${String(f)})`
}
/**
 * Firmware 4 built-ins that keep state per call site (a phasor's accumulated phase): the generated call passes a
 * site number first.
 */
export const PER_SITE_BUILTINS = new Set(['phasorHz', 'phasorBpm', 'phasorSec', 'phasorMin', 'phasorHr'])
// Built-in constants are converted like literals on the device (PI == 205886 / 65536).
export function literalToFixedStatic(f: number): number {
  return literalToFixed(f)
}

/** Array methods callable as a.method(...): name -> runtime helper. */
export const ARRAY_METHODS: Record<string, string> = {
  forEach: 'arrayForEach',
  mutate: 'arrayMutate',
  mapTo: 'arrayMapTo',
  reduce: 'arrayReduce',
  replace: 'arrayReplace',
  replaceAt: 'arrayReplaceAt',
  sort: 'arraySort',
  sortBy: 'arraySortBy',
  sum: 'arraySum',
}

// ─── Code generation ────────────────────────────────────────────────────────────────────────

export interface Scope {
  names: Set<string>
  parent: Scope | null
}

export class CodeGen {
  globals = new Set<string>()
  funcs = new Set<string>()
  /** Exported functions the pattern also assigns to: kept in a global, read at each call. */
  funcVars = new Set<string>()
  builtins: Set<string>
  tmp = 0
  tmps: string[] = []
  /** 'fw3': 16.16 fixed point (firmware 2.x and 3.x). 'fw4': 32-bit floats (firmware 4). */
  mode: NumberMode
  fw4: boolean
  values: Record<string, string>
  /** Call sites of per-site built-ins (phasors) so far. */
  sites = 0
  constructor(builtins: Set<string>, mode: NumberMode = 'fw3') {
    this.builtins = builtins
    this.mode = mode
    this.fw4 = mode === 'fw4'
    this.values = this.fw4 ? BUILTIN_VALUES_FW4 : BUILTIN_VALUES
  }

  newTmp(): string {
    const name = `_t${this.tmp++}`
    this.tmps.push(name)
    return name
  }

  // Collect top-level names, then implicit globals assigned inside functions.
  collect(prog: Node[]): void {
    for (const s of prog) if (s.k === 'FuncDecl') this.funcs.add(s.name)
    // Top-level `var` anywhere outside a function (including `for (var i...)`) is a global.
    const topVars = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(topVars)
      const n = v as Node
      if (n.k === 'Func' || n.k === 'FuncDecl') return
      if (n.k === 'Var') for (const d of n.decls) this.globals.add(d.name)
      for (const key in n) if (key !== 'k' && key !== 'line') topVars(n[key])
    }
    topVars(prog)
    const walkFn = (params: string[], body: Node[]) => {
      const locals = new Set<string>(params)
      this.hoistVars(body, locals)
      this.walkAssign(body, locals)
    }
    const visit = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(visit)
      const n = v as Node
      if (n.k === 'FuncDecl' || n.k === 'Func') {
        walkFn(n.params, n.body)
        return
      }
      if (n.k === 'Assign' || n.k === 'Update') {
        const t = n.target
        if (t.k === 'Id' && !this.funcs.has(t.name)) this.globals.add(t.name)
      }
      for (const key in n) if (key !== 'k' && key !== 'line') visit(n[key])
    }
    for (const s of prog) visit(s)
  }

  hoistVars(body: Node[], locals: Set<string>): void {
    const visit = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(visit)
      const n = v as Node
      if (n.k === 'Func' || n.k === 'FuncDecl') {
        if (n.k === 'FuncDecl') locals.add(n.name)
        return
      }
      if (n.k === 'Var') for (const d of n.decls) locals.add(d.name)
      for (const key in n) if (key !== 'k' && key !== 'line') visit(n[key])
    }
    visit(body)
  }

  walkAssign(body: Node[], locals: Set<string>): void {
    const visit = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(visit)
      const n = v as Node
      if (n.k === 'Func' || n.k === 'FuncDecl') {
        const inner = new Set<string>([...locals, ...n.params])
        this.hoistVars(n.body, inner)
        this.walkAssign(n.body, inner)
        return
      }
      if ((n.k === 'Assign' || n.k === 'Update') && n.target.k === 'Id') {
        const nm = n.target.name
        if (!locals.has(nm) && !this.funcs.has(nm)) this.globals.add(nm)
      }
      for (const key in n) if (key !== 'k' && key !== 'line') visit(n[key])
    }
    visit(body)
  }

  resolve(name: string, scope: Scope | null, line: number): string {
    for (let s = scope; s; s = s.parent) if (s.names.has(name)) return `l$${name}`
    if (this.globals.has(name)) return `g$${name}`
    if (this.funcs.has(name)) return `f$${name}`
    if (name in this.values) return this.values[name]
    if (this.builtins.has(name)) return `B.${name}`
    throw new PatternError(`Undefined name '${name}'`, line)
  }

  isLocal(name: string, scope: Scope | null): boolean {
    for (let s = scope; s; s = s.parent) if (s.names.has(name)) return true
    return false
  }

  expr(n: Node, sc: Scope | null): string {
    if (this.fw4) {
      const f = this.floatExpr(n, sc)
      if (f !== null) return f
    }
    switch (n.k) {
      case 'Num':
        return String(literalToFixed(n.v))
      case 'Id':
        return this.resolve(n.name, sc, n.line)
      case 'Arr':
        return `[${n.items.map((it: Node) => this.expr(it, sc)).join(',')}]`
      case 'Seq':
        if (this.fw4) throw new PatternError('comma (sequence) expressions are unsupported', n.line)
        return `(${n.list.map((e: Node) => this.expr(e, sc)).join(',')})`
      case 'Unary': {
        if (n.op === '-' && n.arg.k === 'Num') return String(literalToFixed(-n.arg.v))
        const a = this.expr(n.arg, sc)
        if (n.op === '-') return `((-(${a}))|0)`
        if (n.op === '+') return `(${a})`
        if (n.op === '!') return `((${a})!==0?0:${ONE})`
        // Device: ~x is an integer NOT of floor(x); the fraction bits come out zero (~0.5 == -1).
        return `((~(${a}))&-65536)`
      }
      case 'Binary': {
        const l = this.expr(n.l, sc)
        const r = this.expr(n.r, sc)
        return this.binop(n.op, l, r, n.line)
      }
      case 'Logical': {
        const l = this.expr(n.l, sc)
        const r = this.expr(n.r, sc)
        const t = this.newTmp()
        return n.op === '&&' ? `((${t}=(${l}))!==0?(${r}):${t})` : `((${t}=(${l}))!==0?${t}:(${r}))`
      }
      case 'Cond':
        return `((${this.expr(n.test, sc)})!==0?(${this.expr(n.a, sc)}):(${this.expr(n.b, sc)}))`
      case 'Assign':
        return this.assign(n, sc)
      case 'Update':
        return this.update(n, sc)
      case 'Index':
        return `R.gi(${this.expr(n.obj, sc)},${this.expr(n.idx, sc)})`
      case 'Member': {
        if (n.prop === 'length') return `R.len(${this.expr(n.obj, sc)})`
        throw new PatternError(`Unknown property '.${n.prop}'`, n.line)
      }
      case 'Call':
        return this.call(n, sc)
      case 'Func':
        return this.funcExpr(n, sc)
    }
    throw new PatternError(`Unsupported expression`, n.line)
  }

  /**
   * Firmware 4 (32-bit float) versions of the number expressions; null for the ones both modes share. Every
   * arithmetic result goes through Math.fround (fr), so values stay float32 wherever they are stored.
   */
  floatExpr(n: Node, sc: Scope | null): string | null {
    switch (n.k) {
      case 'Num':
        return floatLiteral(n.v)
      case 'Unary': {
        if (n.op === '-' && n.arg.k === 'Num') return floatLiteral(-n.arg.v)
        const a = this.expr(n.arg, sc)
        if (n.op === '-') return `(-(${a}))`
        if (n.op === '+') return `(${a})`
        if (n.op === '!') return `((${a})!==0?0:1)`
        // "Bitwise operators work on the integer part, discarding the fractional value."
        return `R.bnot(${a})`
      }
    }
    return null
  }

  binop(op: string, l: string, r: string, line: number): string {
    if (this.fw4 && op === '**') throw new PatternError("operator '**' is unsupported; use 'pow'", line)
    if (this.fw4) return this.floatBinop(op, l, r, line)
    switch (op) {
      case '+':
        return `((${l})+(${r})|0)`
      case '-':
        return `((${l})-(${r})|0)`
      case '*':
        return `R.mul(${l},${r})`
      case '/':
        return `R.div(${l},${r})`
      case '%':
        return `R.mod(${l},${r})`
      case '**':
        return `R.pow(${l},${r})`
      case '&':
        return `((${l})&(${r}))`
      case '|':
        return `((${l})|(${r}))`
      case '^':
        return `((${l})^(${r}))`
      case '<<':
        return `((${l})<<((${r})>>16))`
      case '>>':
        return `((${l})>>((${r})>>16))`
      case '>>>':
        // The Pixelblaze 3 compiler (fw 3.70) crashes on >>>, so reject it like the device would.
        throw new PatternError("Pixelblaze doesn't support the >>> operator", line)
      case '<':
        return `((${l})<(${r})?${ONE}:0)`
      case '>':
        return `((${l})>(${r})?${ONE}:0)`
      case '<=':
        return `((${l})<=(${r})?${ONE}:0)`
      case '>=':
        return `((${l})>=(${r})?${ONE}:0)`
      case '==':
      case '===':
        return `((${l})===(${r})?${ONE}:0)`
      case '!=':
      case '!==':
        return `((${l})!==(${r})?${ONE}:0)`
    }
    throw new PatternError(`Unsupported operator '${op}'`, line)
  }

  /** Firmware 4: float32 arithmetic; bitwise on the integer part; shifts multiply or divide by powers of two. */
  floatBinop(op: string, l: string, r: string, line: number): string {
    switch (op) {
      case '+':
      case '-':
      case '*':
        return `fr((${l})${op}(${r}))`
      case '/':
        // Measured on firmware 4.0: x/0 is 0 (not Infinity or NaN).
        return `R.div(${l},${r})`
      case '%':
        // JavaScript's % on floats is C's fmodf (sign of the dividend); x%0 is 0 on firmware 4.0.
        return `R.rem(${l},${r})`
      case '**':
        return `R.pow(${l},${r})`
      case '&':
        return `R.band(${l},${r})`
      case '|':
        return `R.bor(${l},${r})`
      case '^':
        return `R.bxor(${l},${r})`
      case '<<':
        return `R.shl(${l},${r})`
      case '>>':
        return `R.shr(${l},${r})`
      case '>>>':
        throw new PatternError("Pixelblaze doesn't support the >>> operator", line)
      case '<':
      case '>':
      case '<=':
      case '>=':
        return `((${l})${op}(${r})?1:0)`
      case '==':
      case '===':
        return `((${l})===(${r})?1:0)`
      case '!=':
      case '!==':
        return `((${l})!==(${r})?1:0)`
    }
    throw new PatternError(`Unsupported operator '${op}'`, line)
  }

  target(n: Node, sc: Scope | null): { get: string; set: (v: string) => string; pre: string } {
    if (n.k === 'Id') {
      if (this.funcs.has(n.name) && !this.isLocal(n.name, sc))
        throw new PatternError(`Can't assign to function '${n.name}'`, n.line)
      const ref = this.resolve(n.name, sc, n.line)
      if (!ref.startsWith('l$') && !ref.startsWith('g$'))
        throw new PatternError(`Can't assign to built-in '${n.name}'`, n.line)
      return { get: ref, set: (v) => `(${ref}=${v})`, pre: '' }
    }
    // Index: evaluate array and index once
    const a = this.newTmp()
    const i = this.newTmp()
    const pre = `${a}=${this.expr(n.obj, sc)},${i}=${this.expr(n.idx, sc)},`
    return { get: `R.gi(${a},${i})`, set: (v) => `R.si(${a},${i},${v})`, pre }
  }

  assign(n: Node, sc: Scope | null): string {
    if (this.fw4 && n.op === '**=') throw new PatternError("compound assignment '**=' is unsupported", n.line)
    if (this.fw4 && n.op === '>>>=') throw new PatternError("assignment operator '>>>=' is unsupported", n.line)
    const tg = this.target(n.target, sc)
    const val = this.expr(n.value, sc)
    if (n.op === '=') return `(${tg.pre}${tg.set(val)})`
    const op = n.op.slice(0, -1)
    return `(${tg.pre}${tg.set(this.binop(op, tg.get, val, n.line))})`
  }

  update(n: Node, sc: Scope | null): string {
    const tg = this.target(n.target, sc)
    const delta = n.op === '++' ? '+' : '-'
    const step = (v: string) => (this.fw4 ? `fr((${v})${delta}1)` : `((${v})${delta}${ONE}|0)`)
    const nv = step(tg.get)
    if (n.prefix) return `(${tg.pre}${tg.set(nv)})`
    const old = this.newTmp()
    return `(${tg.pre}${old}=${tg.get},${tg.set(step(old))},${old})`
  }

  call(n: Node, sc: Scope | null): string {
    const args = n.args.map((a: Node) => this.expr(a, sc))
    const c = n.callee
    if (c.k === 'Member') {
      const helper = ARRAY_METHODS[c.prop]
      if (!helper) throw new PatternError(`Unknown method '.${c.prop}()'`, n.line)
      const wrong = this.fw4 ? arityProblem(METHOD_BUILTINS[c.prop] ?? helper, args.length + 1) : ''
      if (wrong) throw new PatternError(wrong, n.line)
      return `B.${helper}(${[this.expr(c.obj, sc), ...args].join(',')})`
    }
    if (c.k === 'Id') {
      const name = c.name
      if (!this.isLocal(name, sc) && !this.globals.has(name)) {
        if (this.funcs.has(name)) return `f$${name}(${args.join(',')})`
        if (!this.fw4 && name === 'transform' && args.length !== 16) {
          // Same check (and wording) as the device compiler.
          throw new PatternError(
            `Incorrect number of operation arguments for transform found ${args.length} expected 16`,
            n.line
          )
        }
        if (this.builtins.has(name)) {
          const wrong = this.fw4 ? arityProblem(name, args.length) : ''
          if (wrong) throw new PatternError(wrong, n.line)
          if (PER_SITE_BUILTINS.has(name)) return `B.${name}(${[String(this.sites++), ...args].join(',')})`
          return `B.${name}(${args.join(',')})`
        }
        if (name in this.values) throw new PatternError(`'${name}' is not a function`, n.line)
        throw new PatternError(`Undefined function '${name}'`, n.line)
      }
    }
    return `R.call(${this.expr(c, sc)}${args.length ? ',' + args.join(',') : ''})`
  }

  funcBody(params: string[], body: Node[], parent: Scope | null): { sig: string; code: string } {
    const names = new Set<string>(params)
    this.hoistVars(body, names)
    const sc: Scope = { names, parent }
    const localDecl = [...names].filter((x) => !params.includes(x))
    const decl = localDecl.length ? `var ${localDecl.map((x) => `l$${x}=0`).join(',')};` : ''
    const code = decl + body.map((s) => this.stmt(s, sc)).join('\n') + '\nreturn 0;'
    return { sig: params.map((p) => `l$${p}=0`).join(','), code }
  }

  funcExpr(n: Node, sc: Scope | null): string {
    const { sig, code } = this.funcBody(n.params, n.body, sc)
    return `(function(${sig}){${code}})`
  }

  stmt(n: Node, sc: Scope | null): string {
    switch (n.k) {
      case 'Empty':
        return ''
      case 'Block':
        return `{${n.body.map((s: Node) => this.stmt(s, sc)).join('\n')}}`
      case 'Expr':
        return `${this.expr(n.e, sc)};`
      case 'Var': {
        // Both firmwares' compilers refuse let and const ("'let' declarations are unsupported; use 'var'").
        if (n.kind && n.kind !== 'var')
          throw new PatternError(`'${n.kind}' declarations are unsupported; use 'var'`, n.line)
        const parts: string[] = []
        for (const d of n.decls) {
          const ref = sc ? `l$${d.name}` : `g$${d.name}`
          parts.push(`${ref}=${d.init ? this.expr(d.init, sc) : '0'};`)
        }
        return parts.join('')
      }
      case 'FuncDecl': {
        const { sig, code } = this.funcBody(n.params, n.body, sc)
        const name = sc ? `l$${n.name}` : `f$${n.name}`
        return sc ? `${name}=function(${sig}){${code}};` : `function ${name}(${sig}){${code}}`
      }
      case 'If':
        return `if((${this.expr(n.test, sc)})!==0)${this.wrap(n.cons, sc)}${n.alt ? 'else ' + this.wrap(n.alt, sc) : ''}`
      case 'While':
        return `while((${this.expr(n.test, sc)})!==0){R.tick();${this.stmt(n.body, sc)}}`
      case 'DoWhile':
        if (this.fw4) throw new PatternError('unsupported statement (DoWhileStatement)', n.line)
        return `do{R.tick();${this.stmt(n.body, sc)}}while((${this.expr(n.test, sc)})!==0);`
      case 'For': {
        const init = n.init
          ? n.init.k === 'Var'
            ? this.stmt(n.init, sc).replace(/;$/, '').replace(/;/g, ',')
            : this.expr(n.init.e, sc)
          : ''
        const test = n.test ? `(${this.expr(n.test, sc)})!==0` : ''
        const upd = n.update ? this.expr(n.update, sc) : ''
        return `for(${init};${test};${upd}){R.tick();${this.stmt(n.body, sc)}}`
      }
      case 'Return':
        return `return ${n.arg ? this.expr(n.arg, sc) : '0'};`
      case 'Break':
        return 'break;'
      case 'Continue':
        return 'continue;'
    }
    throw new PatternError(`Unsupported statement`, n.line)
  }

  wrap(n: Node, sc: Scope | null): string {
    return n.k === 'Block' ? this.stmt(n, sc) : `{${this.stmt(n, sc)}}`
  }

  /**
   * The device lets a pattern assign to a function it declared (`beatDetected = () => {}`). Such a
   * function becomes a global variable holding the function, set first (as declarations are hoisted).
   */
  reassignableFuncs(prog: Node[]): Node[] {
    const assigned = new Set<string>()
    const visit = (v: unknown): void => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v)) return v.forEach(visit)
      const n = v as Node
      if (n.k === 'Assign' && n.target?.k === 'Id') assigned.add(n.target.name)
      for (const key in n) if (key !== 'k' && key !== 'line') visit(n[key])
    }
    visit(prog)
    const moved: Node[] = []
    const rest = prog.filter((s) => {
      if (s.k !== 'FuncDecl' || !assigned.has(s.name)) return true
      if (s.exported) this.funcVars.add(s.name)
      moved.push({
        k: 'Var',
        line: s.line,
        decls: [{ name: s.name, init: { k: 'Func', line: s.line, params: s.params, body: s.body } }],
      })
      return false
    })
    return [...moved, ...rest]
  }

  program(prog: Node[]): { js: string; exportedVars: string[]; exportedFuncs: string[] } {
    prog = this.reassignableFuncs(prog)
    this.collect(prog)
    const exportedVars: string[] = []
    const exportedFuncs: string[] = []
    const body: string[] = []
    for (const s of prog) {
      if (s.k === 'Var' && s.exported) exportedVars.push(...s.decls.map((d: { name: string }) => d.name))
      if (s.k === 'FuncDecl' && s.exported) exportedFuncs.push(s.name)
      body.push(this.stmt(s, null))
    }
    const g = [...this.globals]
    const header =
      (this.fw4 ? 'var fr=Math.fround;\n' : '') +
      (g.length ? `var ${g.map((x) => `g$${x}=0`).join(',')};\n` : '') +
      (this.tmps.length ? `var ${this.tmps.join(',')};\n` : '')
    const getters = exportedVars
      .map((v) => `${JSON.stringify(v)}:{get:function(){return g$${v}},set:function(x){g$${v}=x}}`)
      .join(',')
    exportedFuncs.push(...this.funcVars)
    const funcs = [
      ...[...this.funcs].map((f) => `${JSON.stringify(f)}:f$${f}`),
      ...[...this.funcVars].map((f) => `get ${JSON.stringify(f)}(){return g$${f}}`),
    ].join(',')
    const js =
      `"use strict";\n${header}` +
      `var __init=function(){\n${body.filter((b) => !b.startsWith('function ')).join('\n')}\n};\n` +
      body.filter((b) => b.startsWith('function ')).join('\n') +
      `\nreturn {init:__init,vars:{${getters}},funcs:{${funcs}}};`
    return { js, exportedVars, exportedFuncs }
  }
}
