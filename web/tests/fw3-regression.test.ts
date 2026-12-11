// Firmware 3 mode must stay bit-identical: every built-in, stock and example pattern is run for a few frames
// (on a 3D map and on a plain strip, with sound) and its pixels hashed. The hashes in
// fixtures/fw3-golden-hashes.json were made at the commit before firmware 4 mode was added.
// To rebuild them on purpose (only for a deliberate firmware 3 change backed by device measurements):
//   UPDATE_FW3_GOLDEN=1 node --test tests/fw3-regression.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PixelblazeEmulator } from '../src/engine/index.ts'
import type { SoundSensors } from '../src/engine/emulator.ts'
import { EXAMPLES } from '../src/app/examples.ts'

const here = dirname(fileURLToPath(import.meta.url))
const GOLDEN = join(here, 'fixtures/fw3-golden-hashes.json')
const load = (f: string) =>
  JSON.parse(readFileSync(join(here, '../src/app', f), 'utf8')) as { patterns: { name: string; source: string }[] }

const N = 120
const MAP: number[][] = Array.from({ length: N }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / N
  const r = Math.sqrt(1 - y * y)
  const a = i * Math.PI * (3 - Math.sqrt(5))
  return [r * Math.cos(a) * 40, y * 40, r * Math.sin(a) * 40]
})

function sound(f: number): SoundSensors {
  const frequencyData = Array.from({ length: 32 }, (_, i) =>
    i < 12 && f % 8 < 2 ? 0.3 : 0.02 + 0.02 * Math.sin(f * 0.7 + i)
  )
  return {
    frequencyData,
    energyAverage: frequencyData.reduce((a, b) => a + b) / 32,
    maxFrequencyMagnitude: Math.max(...frequencyData),
    maxFrequency: 200,
  }
}

function fnv(bytes: Uint8Array, h = 2166136261): number {
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619)
  return h >>> 0
}

/** Deterministic Math.random and clock while patterns run. */
function frozen<T>(fn: () => T): T {
  const realRandom = Math.random
  const RealDate = Date
  let s = 12345
  Math.random = () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0
    return s / 4294967296
  }
  class FixedDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length) super(...(a as [number]))
      else super(2026, 5, 15, 13, 45, 30)
    }
    static override now() {
      return new RealDate(2026, 5, 15, 13, 45, 30).getTime()
    }
  }
  globalThis.Date = FixedDate as DateConstructor
  try {
    return fn()
  } finally {
    Math.random = realRandom
    globalThis.Date = RealDate
  }
}

function hashRun(source: string, map: number[][] | null): string {
  return frozen(() => {
    const emu = new PixelblazeEmulator({ opLimit: 2_000_000, numberMode: 'fw3' })
    emu.setPixelCount(N)
    emu.setMap(map)
    try {
      emu.load(source)
    } catch (e) {
      return `compile: ${(e as Error).message}`
    }
    let h = 2166136261
    for (let f = 0; f < 8; f++) {
      emu.sound = sound(f)
      try {
        const c = emu.renderFrame(37)
        h = fnv(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), h)
      } catch (e) {
        return `frame ${f}: ${(e as Error).message}`
      }
    }
    return h.toString(16)
  })
}

function allPatterns(): { key: string; source: string }[] {
  const out: { key: string; source: string }[] = []
  for (const [set, f] of [
    ['builtin', 'builtinPatterns.json'],
    ['stock', 'stockPatterns.json'],
  ] as const)
    load(f)
      // Patterns that came after the golden run (the Input emulator's tests, firmware 4 mostly) aren't in it.
      .patterns.filter((p) => !(p as { set?: string }).set)
      .forEach((p, i) => out.push({ key: `${set}/${i}/${p.name}`, source: p.source }))
  EXAMPLES.forEach((p, i) => out.push({ key: `example/${i}/${p.name}`, source: p.source }))
  return out
}

test('firmware 3 mode output is unchanged for every built-in, stock and example pattern', () => {
  const got: Record<string, string> = {}
  for (const p of allPatterns()) {
    got[`${p.key} @3D`] = hashRun(p.source, MAP)
    got[`${p.key} @strip`] = hashRun(p.source, null)
  }
  if (process.env.UPDATE_FW3_GOLDEN) {
    writeFileSync(GOLDEN, JSON.stringify(got, null, 1) + '\n')
    return
  }
  const want = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, string>
  assert.deepEqual(got, want)
})
