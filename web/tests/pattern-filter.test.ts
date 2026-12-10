import { test } from 'node:test'
import assert from 'node:assert/strict'

import { dropIndex, matchesSearch, moveItem, previewColumn } from '../src/app/patternFilter.ts'

test('search matches the name or the code, ignoring case', () => {
  const code = 'export function render2D(index, x, y) { hsv(x, 1, 1) }'
  assert.ok(matchesSearch('Aurora bands', code, ''))
  assert.ok(matchesSearch('Aurora bands', code, '  '))
  assert.ok(matchesSearch('Aurora bands', code, 'AURORA'))
  assert.ok(matchesSearch('Aurora bands', code, 'render2d'))
  assert.ok(!matchesSearch('Aurora bands', code, 'render3D'))
  // A Pixelblaze pattern whose code isn't downloaded yet: by name only.
  assert.ok(matchesSearch('Fire', undefined, 'fir'))
  assert.ok(!matchesSearch('Fire', undefined, 'hsv'))
})

test('moving a playlist entry', () => {
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd'])
  assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c'])
  assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 9), ['a', 'c', 'b'])
  assert.deepEqual(moveItem(['a', 'b'], 5, 0), ['a', 'b'])
})

test('where a dragged row drops', () => {
  const middles = [10, 30, 50, 70] // rows 20 px apart
  assert.equal(dropIndex(5, middles, 2), 0) // above every row
  assert.equal(dropIndex(40, middles, 0), 1) // past row 1's middle
  assert.equal(dropIndex(90, middles, 1), 3) // below every row: last place
  assert.equal(dropIndex(45, middles, 2), 2) // not past another middle: stays
})

test('LEDs take the stored preview’s columns the way the device does', () => {
  assert.equal(previewColumn(0, 700, 100), 0)
  assert.equal(previewColumn(699, 700, 100), 99)
  assert.equal(previewColumn(5, 10, 100), 55)
  assert.equal(previewColumn(0, 1, 100), 50)
})
