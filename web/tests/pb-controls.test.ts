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
