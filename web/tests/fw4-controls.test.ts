import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  BUILTIN_PALETTES,
  isReserved,
  paletteChoice,
  paletteValue,
  sliderFromSpeed,
  speedFromSlider,
} from '../src/app/fw4Controls.ts'

test('the speed slider is logarithmic, 0.2x to 5x with 1x in the middle, as on the device', () => {
  assert.ok(Math.abs(speedFromSlider(0) - 0.2) < 1e-9)
  assert.equal(speedFromSlider(0.5), 1)
  assert.ok(Math.abs(speedFromSlider(1) - 5) < 1e-9)
  for (const v of [0.2, 0.5, 1, 2.5, 5]) assert.ok(Math.abs(speedFromSlider(sliderFromSpeed(v)) - v) < 1e-9)
  assert.equal(sliderFromSpeed(99), 1) // clamped
})

test('palette override values: null off, -1 cycle, an id for one palette', () => {
  assert.equal(paletteChoice(null), 'off')
  assert.equal(paletteChoice(undefined), 'off')
  assert.equal(paletteChoice(-1), 'cycle')
  assert.equal(paletteChoice(3), '3')
  assert.equal(paletteValue('off'), null)
  assert.equal(paletteValue('cycle'), -1)
  assert.equal(paletteValue('10'), 10)
  assert.deepEqual(
    BUILTIN_PALETTES.map(([id]) => id),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  )
  assert.ok(isReserved('__speed') && isReserved('__palette') && !isReserved('sliderSpeed'))
})
