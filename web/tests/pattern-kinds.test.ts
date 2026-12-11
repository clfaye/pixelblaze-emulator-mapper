import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesKind, patternKinds } from '../src/app/patternKinds.ts'

test('render functions decide 1D, 2D and 3D', () => {
  assert.deepEqual(patternKinds('export function render(index) { hsv(0, 1, 1) }'), ['1D'])
  assert.deepEqual(patternKinds('export function render2D(i, x, y) {}\nexport function render3D(i, x, y, z) {}'), [
    '2D',
    '3D',
  ])
  assert.deepEqual(patternKinds('export var render = (i) => hsv(0, 0, 1)'), ['1D'])
})

test('commented-out render functions and look-alikes do not count', () => {
  assert.deepEqual(patternKinds('// export function render3D(i, x, y, z) {}\nexport function render(i) {}'), ['1D'])
  assert.deepEqual(patternKinds('/* export function render2D() {} */ export function renderSomething(i) {}'), [])
})

test('sound-reactive patterns use the sensor board variables', () => {
  const src = 'export var frequencyData\nexport function render2D(i, x, y) { v = frequencyData[3] }'
  assert.deepEqual(patternKinds(src), ['2D', 'Sound'])
  assert.ok(matchesKind(['2D', 'Sound'], 'Sound'))
  assert.ok(!matchesKind(['1D'], '3D'))
  assert.ok(matchesKind([], 'All'))
})

test('Testing: test patterns by name (inputs and sensors, axes, the map, colours, the scan, pin finders)', async () => {
  const { isTesting } = await import('../src/app/patternKinds.ts')
  for (const n of [
    'Input test - Buttons',
    'Sensor test - Six-axis (Pico+)',
    'Axis sweep test',
    'Map coverage',
    'Map Alignment Diagnostic',
    'Mapper scan loop (700 px)',
    'Test Pattern 2D',
    'White test',
    'Solid green (colour test)',
    'Analog Wiggle Finder',
  ])
    assert.ok(isTesting(n), n)
  for (const n of ['Aurora bands', 'Synchronized Random Numbers', 'Fast Palette Blending', 'Pride Progress', 'Contest'])
    assert.ok(!isTesting(n), n)
})
