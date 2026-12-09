import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { PixelblazeEmulator } from '../src/engine/index.ts'

// Patterns run on a real Pixelblaze on firmware 4.0, their exported values read back with getVars: the emulator's
// firmware 4 mode must give the same (to the 7 digits the device prints).
const dir = new URL('./fixtures/fw4-measured/', import.meta.url)
const device = JSON.parse(readFileSync(new URL('device-values.json', dir), 'utf8')).values as Record<string, unknown>

const num = (v: unknown): number => (typeof v === 'string' ? Number(v) : (v as number))

test('firmware 4 maths matches a real 4.0 device: range, rounding, bitwise, shifts, division by zero', () => {
  const got: Record<string, number> = {}
  for (const f of ['range.js', 'bitwise.js', 'errors.js']) {
    const emu = new PixelblazeEmulator({ numberMode: 'fw4' })
    emu.setPixelCount(10)
    emu.load(readFileSync(new URL(f, dir), 'utf8'))
    emu.renderFrame(16)
    for (const n of emu.exportedVars) got[n] = emu.getVar(n) as number
  }
  for (const [name, raw] of Object.entries(device)) {
    const want = num(raw)
    const have = got[name]!
    const ok = Number.isNaN(want)
      ? Number.isNaN(have)
      : have === want || (Number.isFinite(want) && Math.abs(have - want) <= Math.max(1e-6, Math.abs(want) * 1e-6))
    assert.ok(ok, `${name}: device ${String(raw)}, emulator ${have}`)
  }
})
