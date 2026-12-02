// Turning pattern source into tokens.

import { PatternError } from './errors.ts'

export type TokType = 'num' | 'id' | 'op' | 'eof'
export interface Tok {
  t: TokType
  v: string
  n: number
  line: number
  col: number
}

export const PUNCT = [
  '>>>=',
  '>>>',
  '===',
  '!==',
  '<<=',
  '>>=',
  '**=',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '<<',
  '>>',
  '**',
  '(',
  ')',
  '[',
  ']',
  '{',
  '}',
  ',',
  ';',
  '?',
  ':',
  '.',
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '~',
  '!',
  '<',
  '>',
  '=',
]

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = []
  let i = 0
  let line = 1
  let lineStart = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (c === '\n') {
      line++
      i++
      lineStart = i
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end < 0 ? n : end + 2
      for (let k = i; k < stop; k++)
        if (src[k] === '\n') {
          line++
          lineStart = k + 1
        }
      i = stop
      continue
    }
    const col = i - lineStart + 1
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      let j = i
      let val: number
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        j = i + 2
        while (j < n && /[0-9a-fA-F]/.test(src[j])) j++
        val = parseInt(src.slice(i + 2, j), 16)
      } else if (c === '0' && (src[i + 1] === 'b' || src[i + 1] === 'B')) {
        j = i + 2
        while (j < n && (src[j] === '0' || src[j] === '1')) j++
        val = parseInt(src.slice(i + 2, j), 2)
      } else {
        while (j < n && /[0-9.]/.test(src[j])) j++
        if (src[j] === 'e' || src[j] === 'E') {
          j++
          if (src[j] === '+' || src[j] === '-') j++
          while (j < n && /[0-9]/.test(src[j])) j++
        }
        val = parseFloat(src.slice(i, j))
      }
      toks.push({ t: 'num', v: src.slice(i, j), n: val, line, col })
      i = j
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1
      while (j < n && /[A-Za-z0-9_$]/.test(src[j])) j++
      toks.push({ t: 'id', v: src.slice(i, j), n: 0, line, col })
      i = j
      continue
    }
    const p = PUNCT.find((s) => src.startsWith(s, i))
    if (!p) throw new PatternError(`Unexpected character '${c}'`, line, col)
    toks.push({ t: 'op', v: p, n: 0, line, col })
    i += p.length
  }
  toks.push({ t: 'eof', v: '', n: 0, line, col: i - lineStart + 1 })
  return toks
}
