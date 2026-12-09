import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  controlNames,
  controlsToWrite,
  fromDevice,
  libraryControlsDiffer,
  toDevice,
  toDeviceMs,
} from '../src/app/playlistSyncPlan.ts'

const SOURCE = `
export function sliderSpeed(v) { speed = v }
export function hsvPickerColor(h, s, v) { hue = h }
function sliderNotExported(v) {}
export function beforeRender(delta) {}
`

test('the controls a pattern exports', () => {
  assert.deepEqual([...controlNames(SOURCE)].sort(), ['hsvPickerColor', 'sliderSpeed'])
})

test('emulator controls become the device shape, dropping ones the code no longer has', () => {
  const saved = { sliderSpeed: [0.25], hsvPickerColor: [0.1, 1, 0.5], sliderGone: [0.9] }
  assert.deepEqual(toDevice(saved, SOURCE), { sliderSpeed: 0.25, hsvPickerColor: [0.1, 1, 0.5] })
  assert.deepEqual(toDevice(undefined, SOURCE), {})
})

test('device controls become the emulator shape', () => {
  assert.deepEqual(fromDevice({ sliderSpeed: 0.5112, hsvPickerColor: [0.1, 1, 0.5] }), {
    sliderSpeed: [0.5112],
    hsvPickerColor: [0.1, 1, 0.5],
  })
})

test('only controls the device lacks or has differently need writing (its 4-decimal rounding is the same)', () => {
  const want = { sliderSpeed: 0.51119, hsvPickerColor: [0.1, 1, 0.5], sliderSize: 0.3 }
  const have = { sliderSpeed: 0.5112, hsvPickerColor: [0.2, 1, 0.5], sliderOther: 1 }
  assert.deepEqual(controlsToWrite(want, have).sort(), ['hsvPickerColor', 'sliderSize'])
  assert.deepEqual(controlsToWrite({ sliderSpeed: 0.5 }, { sliderSpeed: 0.5 }), [])
})

test('library controls differ from the device only for controls the code has', () => {
  assert.equal(libraryControlsDiffer({ sliderSpeed: [0.5] }, { sliderSpeed: 0.5 }, SOURCE), false)
  assert.equal(libraryControlsDiffer({ sliderSpeed: [0.5] }, { sliderSpeed: 0.7 }, SOURCE), true)
  assert.equal(libraryControlsDiffer(undefined, { sliderSpeed: 0.7 }, SOURCE), true) // the device has a value
  assert.equal(libraryControlsDiffer(undefined, { sliderGone: 0.7 }, SOURCE), false) // not a control of this code
  assert.equal(libraryControlsDiffer(undefined, {}, SOURCE), false)
})

test('playlist times are 1 second to 24 hours, in milliseconds', () => {
  assert.equal(toDeviceMs(15), 15000)
  assert.equal(toDeviceMs(0), 1000)
  assert.equal(toDeviceMs(100000), 86400000)
})

test('firmware 4 keeps speed and palette with the controls; 3.x leaves them out', () => {
  const saved = { sliderSpeed: [0.25], __speed: [2], __palette: [3] }
  assert.deepEqual(toDevice(saved, SOURCE), { sliderSpeed: 0.25 })
  assert.deepEqual(toDevice(saved, SOURCE, true), { sliderSpeed: 0.25, __speed: 2, __palette: 3 })
})
