// Firmware 4 mode: 32-bit float numbers and firmware 4's new built-ins (see the spec in the engine's comments).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PatternError, PixelblazeEmulator } from '../src/engine/index.ts'
import { BUILTIN_PALETTES } from '../src/engine/palettes.ts'
import type { SoundSensors } from '../src/engine/emulator.ts'

function run4(src: string, pixels = 1, map: number[][] | null = null): PixelblazeEmulator {
  const emu = new PixelblazeEmulator({ numberMode: 'fw4' })
  emu.setPixelCount(pixels)
  if (map) emu.setMap(map)
  emu.load(src)
  return emu
}

/** Evaluate an expression in firmware 4 mode. */
function ev(expr: string): number {
  const v = run4(`export var out = 0\nout = ${expr}`).getVarRaw('out')
  assert.equal(typeof v, 'number')
  return v as number
}

test('firmware 4 numbers are float32: no 16.16 wrapping, rounding to float32', () => {
  assert.equal(ev('32767 + 1'), 32768)
  assert.equal(ev('200 * 200'), 40000)
  assert.equal(ev('0.1'), Math.fround(0.1))
  assert.equal(ev('0.1 + 0.2'), Math.fround(Math.fround(0.1) + Math.fround(0.2)))
  assert.equal(ev('16777216 + 1'), 16777216) // 24-bit mantissa
  assert.equal(ev('1 / 65536 / 4'), 1 / 262144) // far below 16.16's smallest step
  assert.equal(ev('1 / 3'), Math.fround(1 / 3))
  assert.equal(ev('-7 % 3'), -1)
  assert.equal(ev('2 ** 3'), 8)
})

test('firmware 4 division by zero gives 0 (measured on 4.0); overflow goes to Infinity like float32', () => {
  assert.equal(ev('1 / 0'), 0)
  assert.equal(ev('-1 / 0'), 0)
  assert.equal(ev('0 / 0'), 0)
  assert.equal(ev('1e20 * 1e20'), Infinity)
  assert.equal(ev('3e38 + 3e38'), Infinity)
})

test('firmware 4 bitwise operators use the integer part; shifts keep the fraction', () => {
  assert.equal(ev('0.5 | 0.25'), 0)
  assert.equal(ev('5.7 & 3'), 1)
  assert.equal(ev('6 ^ 3.9'), 5)
  assert.equal(ev('~0.5'), -1)
  assert.equal(ev('~5'), -6)
  assert.equal(ev('1.5 << 2'), 6)
  assert.equal(ev('-1 >> 1'), -0.5)
  assert.equal(ev('3 >> 2'), 0.75)
  assert.equal(ev('0xFFFFFF & 0xF0F0F0'), 0xf0f0f0) // exact up to 24 bits
})

test('firmware 4 rounding helpers', () => {
  assert.equal(ev('floor(-1.25)'), -2)
  assert.equal(ev('ceil(1.25)'), 2)
  assert.equal(ev('round(2.5)'), 3)
  assert.equal(ev('trunc(-1.75)'), -1)
  assert.equal(ev('frac(-5.5)'), -0.5)
  assert.equal(ev('mod(-1, 3)'), 2)
  assert.equal(ev('mod(5, -3)'), -1)
  assert.equal(ev('clamp(5, 0, 1)'), 1)
  assert.equal(ev('hypot(3, 4)'), 5)
  assert.equal(ev('PI'), Math.fround(Math.PI))
  assert.equal(ev('pixelCount'), 1)
})

test('logical operators, comparisons and ++ in firmware 4', () => {
  assert.equal(ev('0 || 2.5'), 2.5)
  assert.equal(ev('3 && 0'), 0)
  assert.equal(ev('(0.1 < 0.2) + (1 == 1)'), 2)
  const emu = run4('export var a = 0.5\na++\na++')
  assert.equal(emu.getVar('a'), 2.5)
})

test('arrow functions, array literals and array methods work in firmware 4 mode', () => {
  const emu = run4(`
    export var a = [1, 2.5, 3]
    export var total = 0
    export var len = 0
    var dbl = (v) => v * 2
    a.mutate(dbl)
    total = a.sum()
    len = a.length
    export var b = array(3)
    a.mapTo(b, (v, i) => v + i)
    export var r = a.reduce((acc, v) => acc + v, 0)
    export var c = 0
    a.forEach((v) => { c = c + 1 })
    a.sortBy((x, y) => y - x)`)
  assert.equal(emu.getVar('total'), 13)
  assert.equal(emu.getVar('len'), 3)
  assert.deepEqual(emu.getVar('b'), [2, 6, 8])
  assert.equal(emu.getVar('r'), 13)
  assert.equal(emu.getVar('c'), 3)
  assert.deepEqual(emu.getVar('a'), [6, 5, 2])
  assert.equal(ev('array(2.9).length'), 2)
})

const FW4_ONLY = [
  'phasorHz(1)',
  'phasorBpm(120)',
  'phasorSec(2)',
  'phasorMin(1)',
  'phasorHr(1)',
  'phasorBeat()',
  'beat()',
  'phasorBar()',
  'agc()',
  'tempo()',
  'beatConfidence()',
  'setPaletteFrom(0)',
  'paletteCount()',
  'particlesCreate(4, 2)',
  'touchCount()',
  'analogCount()',
  'buttonCount()',
  'rotaryCount()',
  'buttonIsDown(0)',
]

test('firmware 4 built-ins are undefined in firmware 3 mode and work in firmware 4 mode', () => {
  for (const call of FW4_ONLY) {
    const src = `export var out = 0\nout = ${call}`
    const fw3 = new PixelblazeEmulator()
    assert.throws(() => fw3.compile(src, 'fw3'), PatternError, call)
    assert.throws(() => fw3.load(src), /Undefined function/, call)
    assert.doesNotThrow(() => fw3.compile(src, 'fw4'), call)
    assert.doesNotThrow(() => run4(src), call)
  }
})

test('a pattern can still use firmware 4 names for its own variables and functions', () => {
  assert.equal(ev('0; var beat = 3; out = beat'), 3)
  const emu = run4('export var out = 0\nfunction tempo() { return 7 }\nout = tempo()')
  assert.equal(emu.getVar('out'), 7)
})

test('phasors cycle rate times per second, per call site, and follow the speed', () => {
  const emu = run4(`
    export var a = 0, b = 0, c = 0, d = 0, e = 0, f = 0
    export var rate = 1
    export function beforeRender(delta) {
      a = phasorHz(rate)
      b = phasorHz(2, 10)
      c = phasorHz(1, 1, 0.5)
      d = phasorBpm(60)
      e = phasorSec(4)
      f = time(1 / 65.536)
    }
    export function render(i) {}`)
  emu.renderFrame(250)
  assert.ok(Math.abs((emu.getVar('a') as number) - 0.25) < 1e-6)
  assert.ok(Math.abs((emu.getVar('b') as number) - 5) < 1e-5) // 0.5 of a cycle * 10
  assert.ok(Math.abs((emu.getVar('c') as number) - 0.75) < 1e-6)
  assert.ok(Math.abs((emu.getVar('d') as number) - 0.25) < 1e-6)
  assert.ok(Math.abs((emu.getVar('e') as number) - 0.0625) < 1e-6)
  assert.ok(Math.abs((emu.getVar('f') as number) - 0.25) < 1e-6) // time() is in step
  // Changing the rate changes the speed, not the position.
  emu.setVar('rate', 2)
  emu.renderFrame(100)
  assert.ok(Math.abs((emu.getVar('a') as number) - 0.45) < 1e-6)
  // Global speed scales phasors and time().
  emu.speed = 2
  emu.renderFrame(100) // 0.2 s of pattern time
  assert.ok(Math.abs((emu.getVar('a') as number) - 0.85) < 1e-6)
  assert.ok(Math.abs((emu.getVar('f') as number) - 0.55) < 1e-6)
})

test('all calls of one phasor in a frame return the same phase', () => {
  const emu = run4(
    `
    export var seen = 0, first = -1
    export function render(i) {
      var p = phasorHz(0.5)
      if (first < 0) first = p
      if (p != first) seen = 1
    }`,
    50
  )
  emu.renderFrame(300)
  assert.equal(emu.getVar('seen'), 0)
})

test('beat phasors run at 120 BPM by default', () => {
  const emu = run4(`
    export var b = 0, bar = 0, t = 0, c = 0
    export function beforeRender(d) { b = beat(); bar = phasorBar(); t = tempo(); c = beatConfidence() }`)
  emu.renderFrame(250)
  assert.ok(Math.abs((emu.getVar('b') as number) - 0.5) < 1e-6)
  assert.ok(Math.abs((emu.getVar('bar') as number) - 0.125) < 1e-6)
  assert.equal(emu.getVar('t'), 120)
  assert.equal(emu.getVar('c'), 0)
})

function beats(f: number, every: number): SoundSensors {
  const hit = f % every === 0
  const frequencyData = Array.from({ length: 32 }, (_, i) => (hit && i < 8 ? 0.4 : 0.01 + 0.001 * ((f * 7 + i) % 5)))
  return {
    frequencyData,
    energyAverage: frequencyData.reduce((a, b) => a + b) / 32,
    maxFrequencyMagnitude: Math.max(...frequencyData),
    maxFrequency: 100,
  }
}

test('sound: agc, spectralFlux and a tempo from regular beats', () => {
  const emu = run4(`
    export var frequencyData = array(32), energyAverage = 0, spectralFlux = array(32)
    export var t = 0, c = 0, g = 0
    export function beforeRender(d) { t = tempo(); c = beatConfidence(); g = agc() }`)
  // 50 frames a second, a beat every 20 frames: 150 BPM.
  for (let f = 1; f <= 400; f++) {
    emu.sound = beats(f, 20)
    emu.renderFrame(20)
  }
  assert.ok(Math.abs((emu.getVar('t') as number) - 150) < 3, `tempo ${emu.getVar('t')}`)
  assert.ok((emu.getVar('c') as number) > 0.8)
  const g = emu.getVar('g') as number
  assert.ok(g > 1, `agc ${g}`)
  // The last frame was a hit after a quiet one.
  const flux = emu.getVar('spectralFlux') as number[]
  assert.ok(flux[0] > 0.3 && flux[20] < 0.01)
})

const round3 = (a: ArrayLike<number>) => Array.from(a).map((v) => Math.round(v * 1000) / 1000)

test('built-in palettes: the device’s ids and stops, setPaletteFrom, paletteCount and paint', () => {
  assert.equal(ev('paletteCount()'), 11)
  assert.deepEqual(
    BUILTIN_PALETTES.map((p) => p.id),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  )
  assert.equal(BUILTIN_PALETTES[10].name, 'Rainbow')
  const emu = run4(`setPaletteFrom(10)\nexport function render(i) { paint(i / pixelCount) }`, 20)
  const c = emu.renderFrame(10)
  assert.deepEqual(round3(c.slice(0, 3)), [1, 0, 0]) // red at 0
  assert.deepEqual(round3(c.slice(9, 12)), [1, 0.533, 0]) // pixel 3: the stop at 0.15
  assert.deepEqual(round3(c.slice(18, 21)), [1, 0.918, 0]) // pixel 6: the stop at 0.3
  // Fire: black to red at 0.2, halfway is half red.
  assert.deepEqual(
    round3(run4('setPaletteFrom(0)\nexport function render(i) { paint(0.1) }').renderFrame(1)),
    [0.5, 0, 0]
  )
  // Wraps: index 11 is the first palette again.
  const a = run4(`setPaletteFrom(11)\nexport function render(i) { paint(0.5) }`).renderFrame(1)
  const b = run4(`setPaletteFrom(0)\nexport function render(i) { paint(0.5) }`).renderFrame(1)
  assert.deepEqual(Array.from(a), Array.from(b))
})

test('the palette override (the device’s __palette) recolours paint and hsv', () => {
  const emu = run4('export function render(i) { hsv(0.1, 1, 0.5) }')
  const plain = Array.from(emu.renderFrame(1))
  emu.paletteOverride = 0 // Fire: at 0.1 half red
  assert.deepEqual(round3(emu.renderFrame(1)), [0.25, 0, 0]) // dimmed by value 0.5
  assert.notDeepEqual(plain, [0, 0, 0])
  const gray = run4('export function render(i) { hsv(0.3, 0, 1) }')
  gray.paletteOverride = 0
  assert.deepEqual(Array.from(gray.renderFrame(1)), [1, 1, 1]) // no saturation: white
  const p = run4('export function render(i) { paint(0) }')
  p.paletteOverride = 10
  assert.deepEqual(Array.from(p.renderFrame(1)), [1, 0, 0])
  // -1 cycles through the palettes, one every 10 s.
  const cyc = run4('export function render(i) { paint(0.5) }')
  cyc.paletteOverride = -1
  const first = round3(cyc.renderFrame(100)) // Fire at 0.5
  assert.deepEqual(first, [1, 0.5, 0])
  const later = round3(cyc.renderFrame(10000)) // Ocean
  assert.deepEqual(later, [0.059, 0.549, 0.549])
  // Firmware 3 mode ignores it.
  const fw3 = new PixelblazeEmulator()
  fw3.setPixelCount(1)
  fw3.load('export function render(i) { hsv(0.5, 1, 0.5) }')
  const before = Array.from(fw3.renderFrame(1))
  fw3.paletteOverride = 0
  assert.deepEqual(Array.from(fw3.renderFrame(1)), before)
})

test('particles: own arrays, grid build, proximity, density and query', () => {
  const emu = run4(`
    export var p = particlesCreate(3, 2)
    var xs = particlesX(p), ys = particlesY(p), rs = particlesRadius(p)
    xs[0] = 0.5; ys[0] = 0.5; rs[0] = 0.2
    xs[1] = 0.6; ys[1] = 0.5; rs[1] = 0.2
    xs[2] = 0.1; ys[2] = 0.1; rs[2] = 0
    particlesBuild(p)
    export var prox = particlesProximity(p, 0.5, 0.5)
    export var dens = particlesDensity(p, 10, 0.5, 0.5)
    export var capped = particlesDensity(p, 1, 0.5, 0.5)
    export var none = particlesProximity(p, 0.1, 0.1)
    export var best = particlesQuery(p, (i, d, r, dx, dy, dz) => i * 10 + dx, 0.5, 0.5)
    export var count = 0
    particlesQuery(p, (i) => { count = count + 1 }, 0.55)
    export var bad = particlesCreate(5, 4)
    export var lenZ = particlesZ(p)`)
  assert.equal(emu.getVar('p'), 0)
  assert.equal(emu.getVar('prox'), 1)
  assert.ok(Math.abs((emu.getVar('dens') as number) - (1 + 0.75)) < 1e-6)
  assert.equal(emu.getVar('capped'), 1)
  assert.equal(emu.getVar('none'), 0) // radius 0 is excluded
  assert.ok(Math.abs((emu.getVar('best') as number) - Math.fround(10 + Math.fround(0.1))) < 1e-5)
  assert.equal(emu.getVar('count'), 2) // y defaults to 0.5
  assert.equal(emu.getVar('bad'), -1)
  assert.equal(emu.getVar('lenZ'), 0)
})

test('placed inputs: nothing placed, so counts and reads are 0', () => {
  for (const f of ['touchCount()', 'touch(0)', 'analog(3)', 'buttonClickedEvent(0)', 'rotaryX(1)', 'touchY(0)'])
    assert.equal(ev(f), 0, f)
})

test('prngSeed returns the old seed in firmware 4 mode', () => {
  const emu = run4('export var a = prngSeed(5), b = prngSeed(7), x = prng(1), y = 0\nprngSeed(7)\ny = prng(1)')
  assert.equal(emu.getVar('a'), 0)
  assert.equal(emu.getVar('b'), 5)
  assert.equal(emu.getVar('x'), emu.getVar('y'))
})

test('render coordinates, controls and sound values are floats in firmware 4 mode', () => {
  const emu = run4(
    `export var sx = 0, s = 0
     export function sliderA(v) { s = v }
     export function render2D(i, x, y) { if (i == 1) sx = x; rgb(x, y, 0) }`,
    3,
    [
      [0, 0],
      [1, 2],
      [2, 4],
    ]
  )
  emu.callControl('sliderA', 0.3)
  assert.equal(emu.getVar('s'), Math.fround(0.3))
  emu.renderFrame(16)
  assert.ok(Math.abs((emu.getVar('sx') as number) - 0.5) < 1e-3)
})

test('switching number mode reloads the pattern', () => {
  const emu = new PixelblazeEmulator()
  emu.setPixelCount(1)
  emu.load('export var out = 32767 + 1')
  assert.equal(emu.getVar('out'), -32768)
  emu.setNumberMode('fw4')
  assert.equal(emu.runningMode, 'fw4')
  assert.equal(emu.getVar('out'), 32768)
  emu.setNumberMode('fw3')
  assert.equal(emu.getVar('out'), -32768)
})
