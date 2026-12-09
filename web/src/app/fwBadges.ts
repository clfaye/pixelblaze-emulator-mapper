// Library badges: which emulator modes a pattern compiles in (firmware 3's 16.16, firmware 4's floats), from the
// emulator's own compiler. Cached per source text, like the 1D / 2D / 3D tags.

import { compileError } from './portCheck.ts'

export interface Compiles {
  fw3: boolean
  fw4: boolean
}

const cache = new Map<string, Compiles>()

export function compilesIn(source: string): Compiles {
  let c = cache.get(source)
  if (!c) {
    c = { fw3: compileError(source, 'fw3') === null, fw4: compileError(source, 'fw4') === null }
    if (cache.size > 1000) cache.clear()
    cache.set(source, c)
  }
  return c
}

/** The badge's text and tooltip. */
export function compileBadge(c: Compiles): { text: string; title: string } {
  if (c.fw3 && c.fw4)
    return { text: 'fw3 fw4', title: 'Compiles in the emulator for firmware 3 (16.16) and firmware 4 (floats)' }
  if (c.fw3) return { text: 'fw3', title: 'Compiles in the emulator for firmware 3 only, not firmware 4' }
  if (c.fw4)
    return { text: 'fw4', title: 'Compiles in the emulator for firmware 4 only (it uses firmware 4’s new functions)' }
  return { text: 'no compile', title: 'Doesn’t compile in the emulator: open it in Edit to see the error' }
}
