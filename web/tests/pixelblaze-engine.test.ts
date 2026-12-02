// Run with: node --test tests/   (Node 23+ runs TypeScript directly)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ONE, PatternError, PixelblazeEmulator, fdiv, fmod, fmul, toFixed } from '../src/engine/index.ts'
import { parseMap } from '../src/app/layouts.ts'

const here = dirname(fileURLToPath(import.meta.url))

function run(src: string, pixels = 1, map: number[][] | null = null): PixelblazeEmulator {
  const emu = new PixelblazeEmulator()
  emu.setPixelCount(pixels)
  if (map) emu.setMap(map)
  emu.load(src)
  return emu
}

/** Evaluate an expression in pattern code and return the raw 16.16 result. */
function evalRaw(expr: string): number {
  const emu = run(`export var out = 0\nout = ${expr}`)
  const v = emu.getVarRaw('out')
  assert.equal(typeof v, 'number')
  return v as number
}

test('fixed-point arithmetic matches 16.16 semantics', () => {
  assert.equal(fmul(toFixed(0.5), toFixed(0.5)), toFixed(0.25))
  assert.equal(fmul(toFixed(-1.5), toFixed(2)), toFixed(-3))
  assert.equal(fmul(toFixed(200), toFixed(200)), toFixed(40000 - 65536)) // wraps like int32
  assert.equal(fdiv(ONE, 3 * ONE), 21845)
  assert.equal(fdiv(-ONE, 3 * ONE), -21845)
  assert.equal(fmod(toFixed(-7), toFixed(3)), toFixed(-1))
  assert.equal(evalRaw('32767 + 1'), toFixed(-32768))
  assert.equal(evalRaw('0.5 | 0.25'), toFixed(0.75))
  assert.equal(evalRaw('1 << 4'), toFixed(16))
  assert.equal(evalRaw('-1 >> 1'), toFixed(-0.5))
  assert.equal(evalRaw('0xFF'), toFixed(255))
  assert.equal(evalRaw('2 ** 3'), toFixed(8))
})

test('built-in rounding helpers operate on fixed-point values', () => {
  assert.equal(evalRaw('floor(-1.25)'), toFixed(-2))
  assert.equal(evalRaw('ceil(1.25)'), toFixed(2))
  assert.equal(evalRaw('round(2.5)'), toFixed(3))
  assert.equal(evalRaw('trunc(-1.75)'), toFixed(-1))
  assert.equal(evalRaw('frac(2.25)'), toFixed(0.25))
  assert.equal(evalRaw('mod(-1, 3)'), toFixed(2))
  assert.equal(evalRaw('-1 % 3'), toFixed(-1))
  assert.equal(evalRaw('clamp(5, 0, 1)'), ONE)
  assert.equal(evalRaw('triangle(0.25)'), toFixed(0.5))
  assert.equal(evalRaw('square(0.2, 0.5)'), ONE)
  assert.ok(Math.abs(evalRaw('wave(0.25)') - ONE) <= 1)
})

// Raw 16.16 results read back bit-exactly from a real Pixelblaze 3 (fw 3.70) running the same
// expressions (each exported as floor(x) and x << 16). Keep these in sync with the device.
const DEVICE_TRUTH: Record<string, number> = {
  '0.1': 6552,
  '0.3333333': 21844,
  '-0.1': -6554,
  '1.00001': 65536,
  '0.00001': 0,
  '0.99999': 65534,
  '12.345': 809040,
  '-12.345': -809042,
  '0.7': 45874,
  '-(tiny * 3) * 0.5': -2,
  '(tiny * 3) * 0.5': 1,
  '-1.3 * 0.7': -59636,
  '300 * 300': 1603272704,
  '0.7 * 0.3': 13761,
  '-0.7 * 0.3': -13763,
  '-1 / 3': -21845,
  '1 / 3': 21845,
  '1 / 0': 0,
  '-1 / 0': 0,
  '0 / 0': 0,
  'tiny / 3': 0,
  '1000 / 0.001': -1610612736,
  '0.7 / 0.3': 152919,
  '-7 % 3': -65536,
  '-7.5 % 2': -98304,
  'mod(-7.5, 2)': 32768,
  '7.25 % 2': 81920,
  'sqrt(2)': 92681,
  'exp(1)': 178145,
  'log2(10)': 217705,
  'pow(2, 0.5)': 92681,
  'hypot(3, 4)': 327680,
  'wave(0.1)': 52024,
  'wave(0.7)': 1604,
  'triangle(0.3)': 39320,
  'triangle(0.8)': 26216,
  'square(0.3, 0.5)': 65536,
  'floor(-1.5)': -131072,
  'ceil(-1.5)': -65536,
  'round(2.5)': 196608,
  'round(-1.5)': -65536,
  'trunc(-1.75)': -65536,
  'frac(-1.25)': -16384,
  'frac(-1.75)': -49152,
  'abs(-3.25)': 212992,
  'clamp(1.5, 0, 1)': 65536,
  'mix(0, 10, 0.3)': 196600,
  'smoothstep(0, 1, 0.25)': 10240,
  '30000 + 30000': -362807296,
  '-(0 - 32768)': -2147483648,
  '-1 >> 1': -32768,
  '~0': -65536,
  '~0.5': -65536,
  '~1': -131072,
  '~(-2.25)': 131072,
  '~3.75': -262144,
  '1 << 14': 1073741824,
  '0.75 & 0.5': 32768,
  '0.25 | 0.5': 49152,
  '0.75 ^ 0.25': 32768,
  '(0.1 + 0.2 == 0.3)': 0,
  '0 || 3': 196608,
  '2 && 5': 327680,
  '!0': 65536,
  PI: 205886,
  PI2: 411774,
  E: 178144,
  'min(-1, 2)': -65536,
  'max(-1, 2)': 131072,
}

test('matches values measured on a real Pixelblaze bit for bit', () => {
  for (const [expr, want] of Object.entries(DEVICE_TRUTH)) {
    const emu = run(`var tiny = 1 >> 16\nexport var out = 0\nout = ${expr}`)
    assert.equal(emu.getVarRaw('out'), want, expr)
  }
})

// The device's sin/cos/tan/log differ by a few LSB, and atan/asin/acos/atan2 by up to ~0.0026,
// because the firmware uses its own approximations. These bound how far the emulator may drift.
const DEVICE_APPROX: [string, number, number][] = [
  ['sin(1)', 55147, 4],
  ['cos(1)', 35408, 4],
  ['sin(-2.5)', -39220, 4],
  ['tan(1)', 102070, 8],
  ['log(10)', 150904, 4],
  ['atan(0.5)', 30502, 200],
  ['atan2(1, 2)', 30502, 200],
  ['asin(0.5)', 34480, 200],
  ['acos(0.5)', 68463, 200],
]

test('approximate functions stay close to the device', () => {
  for (const [expr, want, tol] of DEVICE_APPROX) {
    const got = evalRaw(expr)
    assert.ok(Math.abs(got - want) <= tol, `${expr}: ${got} vs device ${want}`)
  }
})

test('unsupported >>> is rejected like the device compiler', () => {
  assert.throws(() => run('export var a = 0\na = -1 >>> 1'), /doesn't support the >>> operator/)
})

test('transform() needs 16 arguments, like the device compiler', () => {
  assert.throws(
    () => run('export function beforeRender(d) { transform([1, 0, 0]) }\nexport function render(i) {}'),
    /Incorrect number of operation arguments for transform found 1 expected 16/
  )
})

test('comparisons, logic and ternaries return Pixelblaze truth values', () => {
  assert.equal(evalRaw('3 > 2'), ONE)
  assert.equal(evalRaw('!(3 > 2)'), 0)
  assert.equal(evalRaw('0 || 5'), toFixed(5))
  assert.equal(evalRaw('2 && 0'), 0)
  assert.equal(evalRaw('1 == 1.0 ? 7 : 8'), toFixed(7))
})

test('rainbow pattern: beforeRender, render, time, hsv', () => {
  const emu = run(
    `export function beforeRender(delta) { t1 = time(.1) }
     export function render(index) { hsv(t1 + index / pixelCount, 1, 1) }`,
    6
  )
  const c = emu.renderFrame(16)
  assert.equal(c.length, 18)
  // pixel 0 at t~0 is red
  assert.ok(c[0] > 0.99 && c[1] < 0.02 && c[2] < 0.02)
  // pixel 3 of 6 is hue 0.5: cyan
  assert.ok(c[9] < 0.02 && c[10] > 0.98 && c[11] > 0.98)
})

test('controls are discovered and change pattern state', () => {
  const emu = run(
    `export var speed = 0.5
     export function sliderSpeed(v) { speed = v }
     export function hsvPickerColor(h, s, v) { hue = h }
     export function toggleOn(on) { enabled = on }
     export function showNumberSpeed() { return speed * 10 }
     var hue = 0, enabled = 1
     export function render(i) { rgb(speed, 0, 0) }`
  )
  assert.deepEqual(
    emu.controls.map((c) => [c.kind, c.label]),
    [
      ['slider', 'Speed'],
      ['hsvPicker', 'Color'],
      ['toggle', 'On'],
      ['showNumber', 'Speed'],
    ]
  )
  emu.callControl('sliderSpeed', 0.25)
  assert.equal(emu.getVar('speed'), 0.25)
  assert.equal(emu.callControl('showNumberSpeed'), 2.5)
  assert.ok(Math.abs(emu.renderFrame(16)[0] - 0.25) < 1e-4)
})

test('arrays, array literals, methods and arrow functions', () => {
  const emu = run(
    `var a = array(4)
     var lit = [1, 2, 3]
     a.mutate((v, i) => i * 2)
     export var total = 0, n = 0, first = 0, red = 0
     total = a.sum() + arraySum(lit)
     n = a.length
     arrayForEach(lit, function(v, i) { first = first + v })
     a[1] += 10
     red = a[1]
     var hit = lit[9]`
  )
  assert.equal(emu.getVar('total'), 0 + 2 + 4 + 6 + 6)
  assert.equal(emu.getVar('n'), 4)
  assert.equal(emu.getVar('first'), 6)
  assert.equal(emu.getVar('red'), 12)
})

test('loops, nested functions, implicit globals and early return', () => {
  const emu = run(
    `function fib(n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2) }
     function setG() { implicitG = 42 }
     setG()
     export var f = 0, s = 0, g = 0
     f = fib(10)
     for (var i = 0; i < 10; i++) { if (i == 5) continue; if (i == 8) break; s += i }
     var k = 0
     while (k < 3) k++
     do { k-- } while (k > 0)
     g = implicitG + k`
  )
  assert.equal(emu.getVar('f'), 55)
  assert.equal(emu.getVar('s'), 0 + 1 + 2 + 3 + 4 + 6 + 7)
  assert.equal(emu.getVar('g'), 42)
})

test('render2D gets world-unit coordinates: Contain centers the short axis, Fill stretches it', () => {
  const map = [
    [0, 0],
    [10, 0],
    [10, 5],
  ]
  const emu = run(`export function render2D(i, x, y) { rgb(x, y, 0) }`, 3, map)
  assert.equal(emu.renderFn, 'render2D')
  const c = emu.renderFrame(16) // default contain: y spans 0.25..0.75 of the 10-wide world
  assert.ok(Math.abs(c[3] - 65535 / 65536) < 1e-6, String(c[3]))
  assert.ok(Math.abs(c[1] - 0.25) < 1e-4 && Math.abs(c[7] - 0.75) < 1e-4, `${c[1]} ${c[7]}`)
  emu.setMapMode('fill')
  const f = emu.renderFrame(16)
  assert.ok(Math.abs(f[7] - 65535 / 65536) < 1e-6)
})

test('render3D is preferred for a 3D map, with transforms applied in call order', () => {
  const emu = run(
    `export function beforeRender(d) { resetTransform(); translate3D(-0.5, -0.5, -0.5); scale3D(2, 2, 2) }
     export function render3D(i, x, y, z) { rgb(x, y, z) ; out = x }
     export function render(i) { rgb(1, 1, 1) }
     export var out = 0`,
    2,
    [
      [0, 0, 0],
      [1, 1, 1],
    ]
  )
  assert.equal(emu.renderFn, 'render3D')
  const c = emu.renderFrame(16)
  // pixel 0: (0 - 0.5) * 2 = -1 -> clamped to 0; pixel 1: (1 - 0.5) * 2 = 1
  assert.deepEqual(
    Array.from(c.slice(3, 6)).map((v) => Math.round(v * 1000) / 1000),
    [1, 1, 1]
  )
  assert.ok(Math.abs((emu.getVar('out') as number) - 1) < 1e-4) // far edge is 65535/65536
})

test('map built-ins, world units and transforms match the real Pixelblaze', () => {
  const fx = JSON.parse(readFileSync(join(here, 'fixtures', 'device-map-probes.json'), 'utf8'))
  const failures: string[] = []
  for (const c of fx.cases) {
    const emu = new PixelblazeEmulator()
    emu.setPixelCount(700)
    emu.setMapMode(c.fit)
    emu.setMap(c.map ? parseMap(fx.maps[c.map], 700) : null)
    emu.load(fx.probe.replace('${setup}', c.setup))
    emu.renderFrame(16)
    const oi = emu.getVarRaw('outI') as number[]
    const of = emu.getVarRaw('outF') as number[]
    for (let k = 0; k < 40; k++) {
      const raw = Number(BigInt.asIntN(32, BigInt((oi[k] >> 16) * 65536 + ((of[k] >> 16) & 0xffff))))
      if (raw !== c.expected[k]) failures.push(`${c.name} slot ${k}: emulator ${raw}, device ${c.expected[k]}`)
    }
  }
  assert.deepEqual(failures, [])
})

test('map queries, mapPixels and transform()', () => {
  const emu = run(
    `export var dims = 0, two = 0, three = 0, sumX = 0, count = 0
     export function beforeRender(d) {
       dims = pixelMapDimensions(); two = has2DMap(); three = has3DMap()
       sumX = 0; count = 0
       mapPixels((i, x, y, z) => { sumX += x; count++ })
       resetTransform()
       transform(2, 0, 0, 0,  0, 1, 0, 0,  0, 0, 1, 0,  0, 0, 0, 1)
     }
     export function render2D(i, x, y) { rgb(x, 0, 0) }`,
    3,
    [
      [0, 0],
      [5, 0],
      [10, 0],
    ]
  )
  const c = emu.renderFrame(16)
  assert.equal(emu.getVar('dims'), 2)
  assert.equal(emu.getVar('two'), 1)
  assert.equal(emu.getVar('three'), 0)
  assert.equal(emu.getVar('count'), 3)
  assert.ok(Math.abs((emu.getVar('sumX') as number) - 1.5) < 1e-3) // 0 + 0.5 + 1 before the transform
  assert.ok(Math.abs(c[3] - 1) < 1e-3) // pixel 1: x 0.5 scaled by 2 -> 1
})

test('Mapper 3D preview projection matches the device page', async () => {
  // Our tests run without a DOM, so import the module lazily (it only touches the DOM when drawing).
  const { makeProjector } = await import('../src/app/mapPreview.ts')
  const project = makeProjector(4.934567288812841, 5.193220724936817)
  const device: [number[], number[]][] = [
    [
      [0, 0, 0],
      [175.0171, 203.181, 1.0827],
    ],
    [
      [256, 0, 0],
      [227.7561, 207.0336, 0.7221],
    ],
    [
      [0, 256, 0],
      [9.3404, 205.5717, 0.8589],
    ],
    [
      [0, 0, 256],
      [169.71, 2.8282, 0.9605],
    ],
    [
      [128, 128, 128],
      [128, 128, 0.75],
    ],
    [
      [256, 256, 256],
      [103.0851, 88.1606, 0.5737],
    ],
  ]
  for (const [pt, want] of device) {
    const got = project(pt[0], pt[1], pt[2])
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) < 1e-3, `${pt} -> ${got} vs device ${want}`)
  }
})

test('Mapper view buttons look straight along each axis with the map upright', async () => {
  const { makeOrbitProjector, MapPreview } = await import('../src/app/mapPreview.ts')
  // Pixelblaze 3D axes: x right, y up, z toward the front. For each view: where +x, +y, +z go on
  // screen (right / left / down / up) or in depth (away / toward).
  const want: Record<string, [string, string, string]> = {
    front: ['right', 'up', 'toward'],
    back: ['left', 'up', 'away'],
    top: ['right', 'toward', 'down'],
    bottom: ['right', 'away', 'up'],
    right: ['toward', 'up', 'left'],
    left: ['away', 'up', 'right'],
  }
  for (const [view, axes] of Object.entries(want)) {
    const [yaw, pitch] = MapPreview.VIEWS[view]
    const p = makeOrbitProjector(yaw, pitch)
    const o = p(128, 128, 128)
    const where = (dx: number, dy: number, dz: number) => {
      const q = p(128 + dx, 128 + dy, 128 + dz)
      const sx = q[0] - o[0],
        sy = q[1] - o[1]
      if (q[2] < o[2] - 0.01) return 'away'
      if (q[2] > o[2] + 0.01) return 'toward'
      return Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 'right' : 'left') : sy > 0 ? 'down' : 'up'
    }
    assert.deepEqual([where(13, 0, 0), where(0, 13, 0), where(0, 0, 13)], axes, view)
  }
})

test('Mapper orbit drag: sideways turns about the vertical axis, up/down tips the top toward you', async () => {
  const { makeOrbitProjector } = await import('../src/app/mapPreview.ts')
  const front = makeOrbitProjector(0, 0)
  const turned = makeOrbitProjector(0.3, 0) // dragged right
  const tipped = makeOrbitProjector(0, 0.3) // dragged down
  const top = [128, 256, 128] as const
  const side = [256, 128, 128] as const
  // turning keeps heights: the top of the map stays where it is on screen
  assert.ok(Math.abs(turned(...top)[1] - front(...top)[1]) < 1e-9)
  // dragging right moves the front of the map right
  assert.ok(turned(128, 128, 256)[0] > front(128, 128, 256)[0])
  // tipping keeps the left-right position of points on the x axis, and brings the top toward you
  assert.ok(Math.abs(tipped(...side)[0] - front(...side)[0]) < 1e-9)
  assert.ok(tipped(...top)[2] > front(...top)[2])
})

test('palette paint interpolates between stops', () => {
  const emu = run(
    `setPalette([0, 1, 0, 0,   1, 0, 0, 1])
     export function render(i) { paint(0.5) }`
  )
  const c = emu.renderFrame(16)
  assert.ok(Math.abs(c[0] - 0.5) < 1e-3 && Math.abs(c[2] - 0.5) < 1e-3)
})

test('errors report line numbers', () => {
  assert.throws(
    () => run('var a = 1\nexport function render(i) {\n  rgb(nope, 0, 0)\n}'),
    (e: unknown) => {
      return e instanceof PatternError && e.line === 3 && /nope/.test(e.message)
    }
  )
  assert.throws(
    () => run('var a = (1 + \n\n'),
    (e: unknown) => e instanceof PatternError && /Line 3/.test((e as Error).message)
  )
  assert.throws(() => run('export function render(i) { notAFunction(1) }'), /Undefined function 'notAFunction'/)
})

test('infinite loops are stopped instead of freezing the page', () => {
  const emu = new PixelblazeEmulator({ opLimit: 10000 })
  emu.setPixelCount(1)
  emu.load('export function beforeRender(d) { while (1) {} }\nexport function render(i) {}')
  assert.throws(() => emu.renderFrame(16), /stuck in a loop/)
})

test('the Mapper scan pattern renders exactly the codebook frames', () => {
  const src = readFileSync(join(here, 'fixtures', 'mapper-scan-700.js'), 'utf8')
  const codes: number[][] = JSON.parse(readFileSync(join(here, 'fixtures', 'mapper-scan-700-codes.json'), 'utf8'))
  const emu = run(src, 700)
  const level = 0.55
  // Step through each 300 ms step at its middle.
  emu.renderFrame(150)
  const steps: string[] = []
  for (let step = 0; step < 13; step++) {
    const c = emu.renderFrame(step === 0 ? 0 : 300)
    if (step === 0) {
      assert.ok(
        c.every((v) => v === 0),
        'step 0 is dark'
      )
      continue
    }
    for (let i = 0; i < 700; i++) {
      const want = step < 4 ? step - 1 : codes[i][step - 4]
      for (let ch = 0; ch < 3; ch++) {
        const exp = ch === want ? level : 0
        assert.ok(Math.abs(c[i * 3 + ch] - exp) < 1e-4, `step ${step} pixel ${i} channel ${ch}`)
      }
    }
    steps.push(String(step))
  }
  assert.equal(steps.length, 12)
})

test('syntax the device compiler accepts: trailing call commas, null, exports in a top-level block', () => {
  assert.equal(evalRaw('max(1, 2,)'), toFixed(2))
  assert.equal(evalRaw('null'), 0)
  const emu = run(
    '{\n  var s = 0.25\n  export function sliderS(v) { s = v }\n}\nexport var out\nexport function beforeRender(d) { out = s }\nexport function render(i) {}'
  )
  assert.deepEqual(
    emu.controls.map((c) => c.name),
    ['sliderS']
  )
  emu.renderFrame(16)
  assert.equal(emu.getVarRaw('out'), toFixed(0.25))
})

test('GPIO constants match the device (ESP32 table) and the pins read as 0', () => {
  assert.equal(evalRaw('OUTPUT'), toFixed(2))
  assert.equal(evalRaw('INPUT_PULLUP'), toFixed(5))
  assert.equal(evalRaw('ANALOG'), toFixed(192))
  assert.equal(evalRaw('pinMode(4, INPUT) + digitalRead(4) + HIGH'), toFixed(1))
})

test('a declared function can be replaced by assignment, as on the device', () => {
  const emu = run(
    'export var out = 0\nfunction hit() { out = 1 }\nexport function beforeRender(d) { hit(); hit = () => { out = 2 } }\nexport function render(i) {}'
  )
  emu.renderFrame(16)
  assert.equal(emu.getVarRaw('out'), toFixed(1))
  emu.renderFrame(16)
  assert.equal(emu.getVarRaw('out'), toFixed(2))
})

test('an exported function can be replaced too; the emulator calls the new one', () => {
  const emu = run(
    'export var out = 0\nexport function beforeRender(d) { out = 1; beforeRender = (d) => { out = 2 } }\nexport function render(i) {}'
  )
  emu.renderFrame(16)
  assert.equal(emu.getVarRaw('out'), toFixed(1))
  emu.renderFrame(16)
  assert.equal(emu.getVarRaw('out'), toFixed(2))
})

test('a bare return at the end of a line does not swallow the next line', () => {
  // f(0) sets out = 5; f(1) returns early, so `out = 5` must not become its return value.
  const emu = run(
    'export var out = 0\nfunction f(a) {\n  if (a) return\n  out = out + 5\n}\nf(0)\nf(1)\nexport function render(i) {}'
  )
  assert.equal(emu.getVarRaw('out'), toFixed(5))
})

test('sound values reach the exported sensor variables each frame, like a sensor board', () => {
  const emu = run(
    'export var frequencyData\nexport var energyAverage = 0.5\nexport var maxFrequency\nexport var out\n' +
      'export function beforeRender(d) { out = frequencyData[3] + maxFrequency }\nexport function render(i) {}'
  )
  emu.renderFrame(16)
  assert.equal(emu.getVar('energyAverage'), 0.5) // no sound source: the pattern's own default stays
  const bands = Array.from({ length: 32 }, (_, i) => i / 64)
  emu.sound = { frequencyData: bands, energyAverage: 0.125, maxFrequencyMagnitude: 0.25, maxFrequency: 440 }
  emu.renderFrame(16)
  assert.equal(emu.getVar('energyAverage'), 0.125)
  assert.ok(Math.abs((emu.getVar('out') as number) - (3 / 64 + 440)) < 1e-3)
  assert.equal((emu.getVar('frequencyData') as number[]).length, 32)
})

test('with sound on, patterns that check `light != -1` see a sensor board', () => {
  const src =
    'export var light = -1\nexport var analogInputs\nexport var on = 0\n' +
    'export function beforeRender(d) { on = light != -1 }\nexport function render(i) {}'
  const emu = run(src)
  emu.renderFrame(16)
  assert.equal(emu.getVar('on'), 0)
  emu.sound = { frequencyData: new Array(32).fill(0), energyAverage: 0, maxFrequencyMagnitude: 0, maxFrequency: 0 }
  emu.renderFrame(16)
  assert.equal(emu.getVar('on'), 1)
  assert.deepEqual(emu.getVar('analogInputs'), [0, 0, 0, 0, 0])
})
