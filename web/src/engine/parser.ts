// Parsing tokens into a syntax tree (the subset of JavaScript Pixelblaze accepts).

import { PatternError } from './errors.ts'
import type { Tok } from './lexer.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Node = { k: string; line: number; [key: string]: any }

export const KEYWORDS = new Set([
  'var',
  'let',
  'const',
  'function',
  'export',
  'if',
  'else',
  'for',
  'while',
  'do',
  'return',
  'break',
  'continue',
])

export class Parser {
  toks: Tok[]
  p = 0
  constructor(toks: Tok[]) {
    this.toks = toks
  }
  get cur(): Tok {
    return this.toks[this.p]
  }
  peek(o = 1): Tok {
    return this.toks[Math.min(this.p + o, this.toks.length - 1)]
  }
  is(v: string): boolean {
    const t = this.cur
    return (t.t === 'op' || t.t === 'id') && t.v === v
  }
  eat(v: string): boolean {
    if (this.is(v)) {
      this.p++
      return true
    }
    return false
  }
  expect(v: string): Tok {
    if (!this.is(v)) this.fail(`Expected '${v}' but found '${this.cur.v || 'end of code'}'`)
    return this.toks[this.p++]
  }
  fail(msg: string, t: Tok = this.cur): never {
    throw new PatternError(msg, t.line, t.col)
  }
  ident(): string {
    const t = this.cur
    if (t.t !== 'id' || KEYWORDS.has(t.v)) this.fail(`Expected a name but found '${t.v || 'end of code'}'`)
    this.p++
    return t.v
  }
  semi(): void {
    this.eat(';')
  }

  program(): Node[] {
    const body: Node[] = []
    while (this.cur.t !== 'eof') body.push(this.statement(true))
    // A bare { } block at the top level is just grouping: the device compiler accepts exports inside
    // one, and its vars and functions are global. Flatten it so they are.
    const flat = (ns: Node[]): Node[] => ns.flatMap((n) => (n.k === 'Block' && n.top ? flat(n.body) : [n]))
    return flat(body)
  }

  statement(top = false): Node {
    const t = this.cur
    const line = t.line
    if (this.eat(';')) return { k: 'Empty', line }
    if (this.is('{')) return this.block(top)
    if (this.is('export')) {
      if (!top) this.fail('export is only allowed at the top level')
      this.p++
      if (this.is('function')) {
        const f = this.funcDecl()
        f.exported = true
        return f
      }
      if (this.is('var') || this.is('let') || this.is('const')) {
        const v = this.varDecl()
        v.exported = true
        return v
      }
      this.fail("Expected 'var' or 'function' after export")
    }
    if (this.is('function') && this.peek().t === 'id') return this.funcDecl()
    if (this.is('var') || this.is('let') || this.is('const')) return this.varDecl()
    if (this.eat('if')) {
      this.expect('(')
      const test = this.expression()
      this.expect(')')
      const cons = this.statement()
      const alt = this.eat('else') ? this.statement() : null
      return { k: 'If', line, test, cons, alt }
    }
    if (this.eat('while')) {
      this.expect('(')
      const test = this.expression()
      this.expect(')')
      return { k: 'While', line, test, body: this.statement() }
    }
    if (this.eat('do')) {
      const body = this.statement()
      this.expect('while')
      this.expect('(')
      const test = this.expression()
      this.expect(')')
      this.semi()
      return { k: 'DoWhile', line, test, body }
    }
    if (this.eat('for')) {
      this.expect('(')
      let init: Node | null = null
      if (!this.is(';'))
        init =
          this.is('var') || this.is('let') || this.is('const')
            ? this.varDecl(true)
            : { k: 'Expr', line, e: this.expression() }
      this.expect(';')
      const test = this.is(';') ? null : this.expression()
      this.expect(';')
      const update = this.is(')') ? null : this.expression()
      this.expect(')')
      return { k: 'For', line, init, test, update, body: this.statement() }
    }
    if (this.eat('return')) {
      // As in JavaScript, a line break right after `return` ends the statement.
      const ends = this.is(';') || this.is('}') || this.cur.t === 'eof' || this.cur.line !== line
      const arg = ends ? null : this.expression()
      this.semi()
      return { k: 'Return', line, arg }
    }
    if (this.eat('break')) {
      this.semi()
      return { k: 'Break', line }
    }
    if (this.eat('continue')) {
      this.semi()
      return { k: 'Continue', line }
    }
    const e = this.expression()
    this.semi()
    return { k: 'Expr', line, e }
  }

  block(top = false): Node {
    const line = this.cur.line
    this.expect('{')
    const body: Node[] = []
    while (!this.is('}')) {
      if (this.cur.t === 'eof') this.fail("Missing '}'")
      body.push(this.statement(top))
    }
    this.p++
    return { k: 'Block', line, body, top }
  }

  varDecl(noSemi = false): Node {
    const line = this.cur.line
    const kind = this.cur.v // var / let / const (firmware 4 and 3 refuse let and const: codegen.ts)
    this.p++
    const decls: { name: string; init: Node | null }[] = []
    do {
      const name = this.ident()
      const init = this.eat('=') ? this.assign() : null
      decls.push({ name, init })
    } while (this.eat(','))
    if (!noSemi) this.semi()
    return { k: 'Var', line, decls, exported: false, kind }
  }

  params(): string[] {
    this.expect('(')
    const ps: string[] = []
    if (!this.is(')')) {
      do ps.push(this.ident())
      while (this.eat(','))
    }
    this.expect(')')
    return ps
  }

  funcDecl(): Node {
    const line = this.cur.line
    this.expect('function')
    const name = this.ident()
    const params = this.params()
    const body = this.block().body
    return { k: 'FuncDecl', line, name, params, body, exported: false }
  }

  expression(): Node {
    const e = this.assign()
    if (this.is(',')) {
      const list = [e]
      while (this.eat(',')) list.push(this.assign())
      return { k: 'Seq', line: e.line, list }
    }
    return e
  }

  isArrowAhead(): boolean {
    // At '(' : find the matching ')' and check for '=>'
    let depth = 0
    for (let j = this.p; j < this.toks.length; j++) {
      const t = this.toks[j]
      if (t.t !== 'op') continue
      if (t.v === '(') depth++
      else if (t.v === ')') {
        depth--
        if (depth === 0) return this.toks[j + 1]?.v === '=>'
      }
    }
    return false
  }

  arrowBody(params: string[], line: number): Node {
    this.expect('=>')
    if (this.is('{')) return { k: 'Func', line, params, body: this.block().body }
    const e = this.assign()
    return { k: 'Func', line, params, body: [{ k: 'Return', line, arg: e }] }
  }

  assign(): Node {
    const t = this.cur
    if (t.t === 'id' && this.peek().v === '=>' && !KEYWORDS.has(t.v)) {
      this.p++
      return this.arrowBody([t.v], t.line)
    }
    if (this.is('(') && this.isArrowAhead()) {
      const line = t.line
      const params = this.params()
      return this.arrowBody(params, line)
    }
    const left = this.ternary()
    const op = this.cur.v
    if (
      this.cur.t === 'op' &&
      ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '>>>=', '**='].includes(op)
    ) {
      if (left.k !== 'Id' && left.k !== 'Index') this.fail('Can only assign to a variable or array element')
      this.p++
      const value = this.assign()
      return { k: 'Assign', line: left.line, op, target: left, value }
    }
    return left
  }

  ternary(): Node {
    const test = this.binary(0)
    if (this.eat('?')) {
      const a = this.assign()
      this.expect(':')
      const b = this.assign()
      return { k: 'Cond', line: test.line, test, a, b }
    }
    return test
  }

  static PREC: Record<string, number> = {
    '||': 1,
    '&&': 2,
    '|': 3,
    '^': 4,
    '&': 5,
    '==': 6,
    '!=': 6,
    '===': 6,
    '!==': 6,
    '<': 7,
    '>': 7,
    '<=': 7,
    '>=': 7,
    '<<': 8,
    '>>': 8,
    '>>>': 8,
    '+': 9,
    '-': 9,
    '*': 10,
    '/': 10,
    '%': 10,
    '**': 11,
  }

  binary(minPrec: number): Node {
    let left = this.unary()
    for (;;) {
      const t = this.cur
      const prec = t.t === 'op' ? Parser.PREC[t.v] : undefined
      if (prec === undefined || prec < minPrec) break
      this.p++
      // ** is right associative
      const right = t.v === '**' ? this.binary(prec) : this.binary(prec + 1)
      const kind = t.v === '&&' || t.v === '||' ? 'Logical' : 'Binary'
      left = { k: kind, line: t.line, op: t.v, l: left, r: right }
    }
    return left
  }

  unary(): Node {
    const t = this.cur
    if (t.t === 'op' && ['!', '-', '+', '~'].includes(t.v)) {
      this.p++
      return { k: 'Unary', line: t.line, op: t.v, arg: this.unary() }
    }
    if (t.t === 'op' && (t.v === '++' || t.v === '--')) {
      this.p++
      const target = this.unary()
      if (target.k !== 'Id' && target.k !== 'Index') this.fail(`${t.v} needs a variable`)
      return { k: 'Update', line: t.line, op: t.v, prefix: true, target }
    }
    return this.postfix()
  }

  postfix(): Node {
    let e = this.primary()
    for (;;) {
      const t = this.cur
      if (this.eat('(')) {
        const args: Node[] = []
        if (!this.is(')')) {
          do {
            if (this.is(')')) break // trailing comma, as the device compiler allows
            args.push(this.assign())
          } while (this.eat(','))
        }
        this.expect(')')
        e = { k: 'Call', line: t.line, callee: e, args }
      } else if (this.eat('[')) {
        const idx = this.expression()
        this.expect(']')
        e = { k: 'Index', line: t.line, obj: e, idx }
      } else if (this.eat('.')) {
        const prop = this.ident()
        e = { k: 'Member', line: t.line, obj: e, prop }
      } else if (t.t === 'op' && (t.v === '++' || t.v === '--')) {
        if (e.k !== 'Id' && e.k !== 'Index') break
        this.p++
        e = { k: 'Update', line: t.line, op: t.v, prefix: false, target: e }
      } else break
    }
    return e
  }

  primary(): Node {
    const t = this.cur
    if (t.t === 'num') {
      this.p++
      return { k: 'Num', line: t.line, v: t.n }
    }
    if (t.t === 'id') {
      if (t.v === 'function') {
        this.p++
        if (this.cur.t === 'id' && !this.is('(')) this.p++ // optional name, ignored
        const params = this.params()
        return { k: 'Func', line: t.line, params, body: this.block().body }
      }
      if (t.v === 'null') {
        this.p++
        return { k: 'Num', line: t.line, v: 0 } // the device compiles null as 0
      }
      if (t.v === 'true' || t.v === 'false') {
        this.p++
        return { k: 'Num', line: t.line, v: t.v === 'true' ? 1 : 0 }
      }
      if (KEYWORDS.has(t.v)) this.fail(`Unexpected '${t.v}'`)
      this.p++
      return { k: 'Id', line: t.line, name: t.v }
    }
    if (this.eat('(')) {
      const e = this.expression()
      this.expect(')')
      return e
    }
    if (this.eat('[')) {
      const items: Node[] = []
      if (!this.is(']')) {
        do {
          if (this.is(']')) break
          items.push(this.assign())
        } while (this.eat(','))
      }
      this.expect(']')
      return { k: 'Arr', line: t.line, items }
    }
    this.fail(`Unexpected '${t.v || 'end of code'}'`)
  }
}
