// Patterns put into the library once, the first time this version of the app starts:
// - PXLBLZ-IDE's stock patterns (ISC license, bundled; see THIRD_PARTY_NOTICES.md), the ones that run on
//   a real Pixelblaze, refreshed with packaging/import_pxlblz_stock.py;
// - in the desktop app, the 30 most popular patterns from patterns.electromage.com (downloaded, not
//   bundled: their authors licensed them for use with Pixelblaze);
// - the app's own built-in patterns (patterns/builtin, bundled by packaging/bundle_builtin_patterns.py).
// Each set is added once; patterns deleted afterwards don't come back.

import stock from './stockPatterns.json'
import builtin from './builtinPatterns.json'
import { api } from './bridge.ts'
import { type SavedPattern, save, state, uid } from './state.ts'
import { PixelblazeEmulator } from '../engine/index.ts'

const STOCK_SET = 'pxlblz-ide-stock-1'
const POPULAR_SET = 'electromage-popular-30'
const POPULAR_COUNT = 30
const SOUND_SET = 'electromage-sound-1'
const BUILTIN_SET = 'builtin-patterns-1'
const INPUT_TEST_SET = 'input-test-patterns-1' // the Input emulator's test patterns
const INPUT_TEST_SET_2 = 'input-test-patterns-2' // ... and the ones added later (Output test - Pin 25)
/** Built-in patterns shipped before in another version: a library copy still exactly that (fingerprint) is updated
 * to the version bundled now; a copy the user changed is left alone. */
const SUPERSEDED: Record<string, string[]> = {
  inputPins: ['54f8aa35'], // read pins and blinked pin 25 (split into Input test - Pins and Output test - Pin 25)
  inputRotary: ['86764c6b'], // its dot turned anticlockwise from 6 o'clock
  inputAll: ['3b41dca2'],
}

function fingerprint(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16)
}

/** Update library copies of built-in patterns that are still an old shipped version. Returns how many. */
function refreshBuiltins(): number {
  let n = 0
  for (const b of builtin.patterns) {
    const old = SUPERSEDED[b.id]
    if (!old) continue
    for (const p of state.patterns)
      if (p.origin === `builtin:${b.id}` && p.source !== b.source && old.includes(fingerprint(p.source))) {
        p.source = b.source
        n++
      }
  }
  if (n) save()
  return n
}

function has(origin: string, source: string): boolean {
  // Same code under any name counts too: a copy the user renamed isn't added twice.
  return state.patterns.some((p) => p.origin === origin || p.source === source)
}

function addSet(set: string, items: { origin: string; name: string; source: string }[]): number {
  const seeded = (state.seeded ??= [])
  if (seeded.includes(set)) return 0
  let added = 0
  for (const it of items) {
    if (has(it.origin, it.source)) continue
    const p: SavedPattern = { id: uid(), name: it.name, source: it.source, origin: it.origin }
    state.patterns.push(p)
    added++
  }
  seeded.push(set)
  save()
  return added
}

/** Add the bundled stock and built-in patterns if this library hasn't had them yet. Returns how many were added. */
export function seedStockPatterns(): number {
  return (
    addSet(
      STOCK_SET,
      stock.patterns.map((p) => ({ origin: `pxlblz:${p.id}`, name: p.name, source: p.source }))
    ) +
    addSet(
      BUILTIN_SET,
      builtin.patterns
        .filter((p) => !('set' in p))
        .map((p) => ({ origin: `builtin:${p.id}`, name: p.name, source: p.source }))
    ) +
    addSet(
      INPUT_TEST_SET,
      builtin.patterns
        .filter((p) => 'set' in p && p.set === 'inputs')
        .map((p) => ({ origin: `builtin:${p.id}`, name: p.name, source: p.source }))
    ) +
    addSet(
      INPUT_TEST_SET_2,
      builtin.patterns
        .filter((p) => p.id === 'outputPin25') // only what's new (one the user deleted stays deleted)
        .map((p) => ({ origin: `builtin:${p.id}`, name: p.name, source: p.source }))
    ) +
    refreshBuiltins()
  )
}

/** Does this code compile in the emulator? (Leaves out patterns broken on purpose until edited.) */
function compiles(source: string): boolean {
  try {
    const emu = new PixelblazeEmulator()
    emu.setPixelCount(8)
    emu.load(source)
    return true
  } catch {
    return false
  }
}

/** Desktop app, once: the sound-reactive patterns among the online library's 100 most popular. */
export async function seedSoundPatterns(): Promise<number> {
  if (state.seeded?.includes(SOUND_SET)) return 0
  const found = await api().library_popular(100)
  return addSet(
    SOUND_SET,
    found
      .filter((p) => p.features.includes('sound') && compiles(p.source))
      .map((p) => ({ origin: `electromage:${p.id}`, name: p.name, source: p.source }))
  )
}

/** Desktop app: download the online library's most popular patterns once. Returns how many were added. */
export async function seedPopularPatterns(): Promise<number> {
  if (state.seeded?.includes(POPULAR_SET)) return 0
  const found = await api().library_popular(POPULAR_COUNT) // throws when offline; tried again next start
  return addSet(
    POPULAR_SET,
    found.map((p) => ({ origin: `electromage:${p.id}`, name: p.name, source: p.source }))
  )
}
