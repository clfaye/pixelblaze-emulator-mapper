import { test } from 'node:test'
import assert from 'node:assert/strict'

import { type SheetKeyParts, evictionPlan, needsTouch, sheetStoreKey, TOUCH_AFTER_MS } from '../src/app/previewStore.ts'

const base: SheetKeyParts = {
  pattern: 'lib:abc:123',
  geometry: 'emu:99:contain:500:3',
  numberMode: 'fw3',
  controls: { sliderSpeed: [0.5], hsvPickerColor: [0.1, 1, 1] },
}

test('the same pattern, map and settings give the same key', () => {
  assert.equal(sheetStoreKey(base), sheetStoreKey({ ...base, controls: { ...base.controls } }))
})

test('control order does not matter, but their values do', () => {
  const reordered = { hsvPickerColor: [0.1, 1, 1], sliderSpeed: [0.5] }
  assert.equal(sheetStoreKey(base), sheetStoreKey({ ...base, controls: reordered }))
  assert.notEqual(sheetStoreKey(base), sheetStoreKey({ ...base, controls: { ...base.controls, sliderSpeed: [0.6] } }))
  assert.notEqual(sheetStoreKey(base), sheetStoreKey({ ...base, controls: undefined }))
})

test('a changed pattern, map, pixel count or firmware mode makes a new key', () => {
  const k = sheetStoreKey(base)
  assert.notEqual(k, sheetStoreKey({ ...base, pattern: 'lib:abc:124' }))
  assert.notEqual(k, sheetStoreKey({ ...base, geometry: 'emu:98:contain:500:3' }))
  assert.notEqual(k, sheetStoreKey({ ...base, geometry: 'emu:99:contain:501:3' }))
  assert.notEqual(k, sheetStoreKey({ ...base, numberMode: 'fw4' }))
})

test('nothing is dropped while under both caps', () => {
  const entries = [
    { key: 'a', size: 10, at: 1 },
    { key: 'b', size: 10, at: 2 },
  ]
  assert.deepEqual(evictionPlan(entries, 20, 2), [])
  assert.deepEqual(evictionPlan([], 0, 0), [])
})

test('over the byte cap, the least recently used go first until it fits', () => {
  const entries = [
    { key: 'new', size: 40, at: 300 },
    { key: 'old', size: 30, at: 100 },
    { key: 'mid', size: 30, at: 200 },
  ]
  assert.deepEqual(evictionPlan(entries, 70, 10), ['old'])
  assert.deepEqual(evictionPlan(entries, 40, 10), ['old', 'mid'])
  assert.deepEqual(evictionPlan(entries, 10, 10), ['old', 'mid', 'new'])
})

test('over the count cap, the oldest go first', () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({ key: `k${i}`, size: 1, at: 10 - i }))
  assert.deepEqual(evictionPlan(entries, 1000, 3), ['k4', 'k3'])
})

test('a use is written back only when the last one is old', () => {
  assert.equal(needsTouch(1000, 1000 + TOUCH_AFTER_MS), false)
  assert.equal(needsTouch(1000, 1001 + TOUCH_AFTER_MS), true)
})
