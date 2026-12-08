import { test } from 'node:test'
import assert from 'node:assert/strict'

import { patternControls } from '../src/app/pbControlList.ts'

test('the controls a pattern exports, labelled like the Pixelblaze page', () => {
  const src = `
export function sliderMaxLevel(v) { max = v }
export function hsvPickerColor(h, s, v) {}
export function rgbPicker_tint(r, g, b) {}
export function toggleMirror(on) {}
export function beforeRender(delta) {}
function sliderHidden(v) {}
`
  assert.deepEqual(patternControls(src), [
    { name: 'sliderMaxLevel', kind: 'slider', label: 'Max Level' },
    { name: 'hsvPickerColor', kind: 'hsvPicker', label: 'Color' },
    { name: 'rgbPicker_tint', kind: 'rgbPicker', label: 'tint' },
    { name: 'toggleMirror', kind: 'toggle', label: 'Mirror' },
  ])
})

test('buttons, number inputs and readouts are controls too', () => {
  const src = `
export function triggerFireLasers() {}
export function inputNumberScale(v) {}
export function showNumberEnergyAverage() { return 1 }
export function gaugeLightLevel() { return 0.5 }
`
  assert.deepEqual(
    patternControls(src).map((c) => [c.kind, c.label]),
    [
      ['trigger', 'Fire Lasers'],
      ['inputNumber', 'Scale'],
      ['showNumber', 'Energy Average'],
      ['gauge', 'Light Level'],
    ]
  )
})
