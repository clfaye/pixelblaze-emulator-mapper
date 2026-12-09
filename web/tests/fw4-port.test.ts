// Firmware 4 in the app: following a Pixelblaze's firmware, the per-pattern speed and palette, library badges, and
// Port to firmware 4 (the static check, the run comparison and the firmware 4 copy).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askText, followAction, mismatchText, modeForFirmware, switchedText } from '../src/app/firmwareFollow.ts'
import {
  PALETTE_KEY,
  SPEED_KEY,
  applyFw4Extras,
  fw4Extras,
  setFw4Extra,
  sliderFromSpeed,
  speedFromSlider,
} from '../src/app/fw4Controls.ts'
import { compileBadge, compilesIn } from '../src/app/fwBadges.ts'
import { type FindingKind, checkSource, compareRuns, fw4CopyOf } from '../src/app/portCheck.ts'
import { parseState } from '../src/app/state.ts'

test('a Pixelblaze on firmware 4 or later means firmware 4 mode; anything else firmware 3', () => {
  assert.equal(modeForFirmware('4.0'), 'fw4')
  assert.equal(modeForFirmware('4.12'), 'fw4')
  assert.equal(modeForFirmware('3.70'), 'fw3')
  assert.equal(modeForFirmware('2.23'), 'fw3')
  assert.equal(modeForFirmware(''), 'fw3')
  assert.equal(modeForFirmware(undefined), 'fw3')
})

test('following the Pixelblaze: switch quietly, ask with unsaved changes, remember a no', () => {
  const base = { emuMode: 'fw3' as const, deviceMode: 'fw4' as const, device: 'chip1', memory: null }
  assert.deepEqual(followAction({ ...base, emuMode: 'fw4', editorDirty: true }), { kind: 'none' })
  assert.deepEqual(followAction({ ...base, editorDirty: false }), { kind: 'switch', to: 'fw4' })
  assert.deepEqual(followAction({ ...base, editorDirty: true }), { kind: 'ask', to: 'fw4' })
  const declined = { device: 'chip1', deviceMode: 'fw4' as const, declined: true }
  // Same device and mode as last time: don't ask again, just show the notice.
  assert.deepEqual(followAction({ ...base, editorDirty: true, memory: declined }), { kind: 'notice', to: 'fw4' })
  assert.deepEqual(followAction({ ...base, editorDirty: false, memory: declined }), { kind: 'notice', to: 'fw4' })
  // Another device, or the same one now on other firmware: ask (or switch) again.
  assert.equal(followAction({ ...base, device: 'chip2', editorDirty: true, memory: declined }).kind, 'ask')
  assert.equal(
    followAction({ ...base, emuMode: 'fw4', deviceMode: 'fw3', editorDirty: false, memory: declined }).kind,
    'switch'
  )
  assert.equal(switchedText('fw4'), 'Emulator switched to firmware 4 to match your Pixelblaze.')
  assert.equal(mismatchText('fw3', 'fw4'), 'Emulator: firmware 3 · your Pixelblaze: firmware 4')
  assert.match(askText('fw4'), /32-bit floats/)
  assert.match(askText('fw4'), /stays in the editor/)
})

test('speed and palette are kept per pattern as the device’s __speed and __palette controls', () => {
  assert.equal(speedFromSlider(0), 0.2)
  assert.equal(speedFromSlider(0.5), 1)
  assert.equal(speedFromSlider(1), 5)
  assert.ok(Math.abs(sliderFromSpeed(2.5) - 0.7847) < 1e-3)
  assert.ok(Math.abs(speedFromSlider(sliderFromSpeed(3)) - 3) < 1e-9)
  const c: Record<string, number[]> = { sliderSpeed: [0.3] }
  assert.deepEqual(fw4Extras(c), { speed: 1, palette: null })
  setFw4Extra(c, SPEED_KEY, 2.123456)
  setFw4Extra(c, PALETTE_KEY, -1)
  assert.deepEqual(c, { sliderSpeed: [0.3], __speed: [2.1235], __palette: [-1] })
  assert.deepEqual(fw4Extras(c), { speed: 2.1235, palette: -1 })
  setFw4Extra(c, SPEED_KEY, 9)
  assert.deepEqual(c.__speed, [5])
  setFw4Extra(c, SPEED_KEY, 1)
  setFw4Extra(c, PALETTE_KEY, null)
  assert.deepEqual(c, { sliderSpeed: [0.3] }) // defaults leave nothing behind
  const emu = { speed: 0, paletteOverride: 3 as number | null }
  applyFw4Extras(emu, { __palette: [7] })
  assert.deepEqual(emu, { speed: 1, paletteOverride: 7 })
})

test('library badges say which modes a pattern compiles in', () => {
  assert.deepEqual(compilesIn('export function render(i) { hsv(0, 1, 1) }'), { fw3: true, fw4: true })
  assert.deepEqual(compilesIn('export function render(i) { hsv(phasorHz(1), 1, 1) }'), { fw3: false, fw4: true })
  assert.deepEqual(compilesIn('export function render(i) { hsv(0, 1, 1 }'), { fw3: false, fw4: false })
  assert.equal(compileBadge({ fw3: true, fw4: true }).text, 'fw3 fw4')
  assert.equal(compileBadge({ fw3: false, fw4: true }).text, 'fw4')
  assert.equal(compileBadge({ fw3: false, fw4: false }).text, 'no compile')
})

const kinds = (src: string): FindingKind[] => checkSource(src).map((f) => f.kind)
const lineKinds = (src: string) => checkSource(src).map((f) => `${f.line}:${f.kind}`)

test('the static check points at lines that behave differently in 16.16 and float32', () => {
  const src = [
    'export var t = 0',
    'export function beforeRender(delta) {',
    '  t += delta / 1000', // 3: grows without wrapping
    '}',
    'export function render2D(index, x, y) {',
    '  var a = (x * 1000) & 255', // 6: big multiply and bitwise on a fraction
    '  var b = 40000', // 7: past 32768
    '  var c = x >> 1', // 8: shift on a fraction
    '  var d = 1 / y', // 9: y may be 0
    '  var e = 0.000001', // 10: below 1/65536
    '  var f = index & 7', // 11: integer: fine
    '  var g = 1 << 4', // 12: plain integer shift: fine
    '  hsv(a + b + c + d + e + f + g, 1, 1)',
    '}',
  ].join('\n')
  const got = lineKinds(src)
  for (const want of ['3:precision', '6:bitwise', '7:range', '8:shift', '9:divzero', '10:precision'])
    assert.ok(got.includes(want), `${want} in ${got.join(', ')}`)
  assert.ok(!got.some((g) => g.startsWith('11:') || g.startsWith('12:') || g === '6:range'), got.join(', '))
  const f = checkSource(src).find((x) => x.line === 6 && x.kind === 'bitwise')!
  assert.equal(f.code, 'var a = (x * 1000) & 255')
  assert.match(f.text, /firmware 4 drops the fraction/)
})

test('the static check follows fractional values through variables', () => {
  assert.ok(kinds('var t = time(0.1)\nexport var o = 0\no = t & 15').includes('bitwise'))
  assert.ok(!kinds('var t = floor(time(0.1) * 16)\nexport var o = 0\no = t & 15').includes('bitwise'))
})

test('the static check names what firmware 4 lists as unsupported, and new built-in names', () => {
  const k = kinds('let a = 2 ** 3\nconst b = 1\ndo { a-- } while (a > 0)\nvar beat = 1')
  assert.equal(k.filter((x) => x === 'syntax').length, 4)
  assert.ok(k.includes('names'))
  const closure = checkSource('function outer(v) {\n  var f = () => v * 2\n  return f()\n}')
  assert.ok(closure.some((x) => x.kind === 'syntax' && x.line === 2 && /'v'/.test(x.text)))
  const onlyFw4 = checkSource('export function render(i) { hsv(phasorHz(1), 1, 1) }')
  assert.ok(onlyFw4.some((x) => x.kind === 'names' && /Only compiles for firmware 4/.test(x.text)))
  assert.deepEqual(checkSource('export function render(i) { hsv(i / pixelCount, 1, 1) }'), [])
})

const setup = { pixelCount: 30, map: null, mapMode: 'fill' as const, frames: 30 }

test('the run comparison says identical, slightly or very different', () => {
  const same = compareRuns('export function render(i) { rgb(i / pixelCount, 0.5, 0) }', setup)
  assert.equal(same.verdict, 'identical')
  assert.equal(same.fw3.width, 100)
  assert.equal(same.fw3.height, 30)
  // Bitwise on a fraction: 16.16 keeps the fraction bits, floats drop them.
  const bits = compareRuns('export function render(i) { v = (i / pixelCount * 4) | 0.5; rgb(v / 4, 0, 0) }', setup)
  assert.equal(bits.verdict, 'very different')
  assert.ok(bits.maxDiff > 20)
  assert.equal(bits.framesDiffering, 1)
  // Past 32768: firmware 3 wraps around.
  const wraps = compareRuns('export function render(i) { v = 30000 + i * 200; rgb(v > 0, 0, 0) }', setup)
  assert.equal(wraps.verdict, 'very different')
  const fails = compareRuns('export function render(i) { hsv(phasorHz(1), 1, 1) }', setup)
  assert.equal(fails.verdict, 'fails')
  assert.match(fails.text, /firmware 3 mode/)
  // Small rounding differences only.
  const slight = compareRuns('export function render(i) { rgb(i / pixelCount * 0.999 + 0.0004, 0, 0) }', setup)
  assert.ok(slight.verdict === 'identical' || slight.verdict === 'slightly different', slight.text)
})

test('a firmware 4 copy keeps the original and is marked for firmware 4', () => {
  const p = { id: 'a1', name: 'Fire', source: 'export function render(i) {}', origin: 'electromage:x' }
  const c = fw4CopyOf(p, 'b2', ['Fire', 'Fire (firmware 4)'])
  assert.deepEqual(c, {
    id: 'b2',
    name: 'Fire (firmware 4) 2',
    source: p.source,
    preview: undefined,
    firmware: 4,
    portedFrom: 'a1',
  })
})

test('libraries load with and without the firmware 4 fields', () => {
  const old = parseState(
    JSON.stringify({ version: 2, patterns: [{ id: 'x', name: 'Old', source: '' }], settings: { pixelCount: 5 } })
  )!
  assert.equal(old.patterns[0].firmware, undefined)
  assert.equal(old.settings.emuFirmware, undefined) // = firmware 3
  const next = parseState(
    JSON.stringify({
      version: 2,
      patterns: [{ id: 'y', name: 'New', source: '', firmware: 4, portedFrom: 'x' }],
      settings: { emuFirmware: 'fw4' },
    })
  )!
  assert.equal(next.patterns[0].firmware, 4)
  assert.equal(next.settings.emuFirmware, 'fw4')
})
