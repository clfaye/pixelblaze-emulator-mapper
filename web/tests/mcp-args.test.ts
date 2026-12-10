import { test } from 'node:test'
import assert from 'node:assert/strict'

import { paletteArg, paletteText, speedArg } from '../src/app/mcpArgs.ts'

const enabled: [number, string][] = [
  [0, 'Fire'],
  [3, 'Sunset'],
  [1000, 'My Blues'],
]

test('speed is 0.2x to 5x, as the header slider allows', () => {
  assert.equal(speedArg(1), 1)
  assert.equal(speedArg(0.2), 0.2)
  assert.equal(speedArg('2.5'), 2.5)
  for (const bad of [0.1, 6, 'fast', NaN, null, undefined, '']) assert.throws(() => speedArg(bad), /0\.2 to 5/)
})

test('palette: off, cycle, or an enabled palette by id or name', () => {
  assert.equal(paletteArg('off', enabled), null)
  assert.equal(paletteArg(null, enabled), null)
  assert.equal(paletteArg('cycle', enabled), -1)
  assert.equal(paletteArg(-1, enabled), -1)
  assert.equal(paletteArg(3, enabled), 3)
  assert.equal(paletteArg('1000', enabled), 1000)
  assert.equal(paletteArg('sunset', enabled), 3)
  assert.equal(paletteArg(' My Blues ', enabled), 1000)
})

test('a palette that is switched off or missing is an error listing the choices', () => {
  assert.throws(() => paletteArg(1, enabled), /off, cycle, 0 \(Fire\), 3 \(Sunset\), 1000 \(My Blues\)/)
  assert.throws(() => paletteArg('Ocean', enabled), /No such palette/)
  assert.throws(() => paletteArg(true, enabled), /No such palette/)
  assert.throws(() => paletteArg(2, []), /Choose off, cycle\.$/)
})

test('palette settings read in plain words', () => {
  assert.match(paletteText(null, enabled), /^off/)
  assert.match(paletteText(-1, enabled), /^cycle/)
  assert.equal(paletteText(3, enabled), 'Sunset (3)')
  assert.equal(paletteText(7, enabled), 'palette 7')
})
