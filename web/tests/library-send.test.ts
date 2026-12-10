import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  deviceCopy,
  inOrder,
  keepExisting,
  sameSource,
  selectRange,
  selectShown,
  selectedLine,
  sendSummary,
  sendingLine,
  toggleSelected,
} from '../src/app/librarySend.ts'
import { onTargetText } from '../src/app/targetLabel.ts'

test('same source ignores line endings and trailing spaces, not real changes', () => {
  const a = 'export function render(index) {\n  hsv(time(.1), 1, 1)\n}\n'
  assert.ok(sameSource(a, a))
  assert.ok(sameSource(a, a.replace(/\n/g, '\r\n')))
  assert.ok(sameSource(a, a.trimEnd() + '\n\n  '))
  assert.ok(sameSource(a, a.replace('{\n', '{   \n')))
  assert.ok(!sameSource(a, a.replace('.1', '.2')))
  assert.ok(!sameSource(a, a.replace('  hsv', 'hsv'))) // indentation counts
})

test('how a library pattern stands on the Pixelblaze', () => {
  assert.equal(deviceCopy('a', false, undefined), 'none')
  assert.equal(deviceCopy('a', false, 'a'), 'none') // linked once, deleted there since
  assert.equal(deviceCopy('a', true, undefined), 'unknown')
  assert.equal(deviceCopy('a\r\n', true, 'a\n'), 'same')
  assert.equal(deviceCopy('a', true, 'b'), 'different')
})

test('ticking patterns: one, all shown, a shift-click run', () => {
  const none = new Set<string>()
  assert.deepEqual([...toggleSelected(none, 'a')], ['a'])
  assert.deepEqual([...toggleSelected(new Set(['a']), 'a')], [])
  // Select all shown keeps ticks hidden by the filter.
  assert.deepEqual([...selectShown(new Set(['z']), ['a', 'b'], true)].sort(), ['a', 'b', 'z'])
  assert.deepEqual([...selectShown(new Set(['a', 'z']), ['a', 'b'], false)], ['z'])
  const shown = ['a', 'b', 'c', 'd', 'e']
  assert.deepEqual([...selectRange(none, shown, 'b', 'd')].sort(), ['b', 'c', 'd'])
  assert.deepEqual([...selectRange(none, shown, 'd', 'b')].sort(), ['b', 'c', 'd'])
  // No earlier click (or it's filtered out now): just this one.
  assert.deepEqual([...selectRange(none, shown, null, 'c')], ['c'])
  assert.deepEqual([...selectRange(none, shown, 'x', 'c')], ['c'])
  assert.deepEqual([...keepExisting(new Set(['a', 'gone']), ['a', 'b'])], ['a'])
  const lib = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(
    inOrder(lib, new Set(['c', 'a'])).map((p) => p.id),
    ['a', 'c']
  )
})

test('select bar and progress lines', () => {
  assert.equal(selectedLine(0, 0), 'Tick the patterns to send.')
  assert.equal(selectedLine(3, 3), '3 selected')
  assert.equal(selectedLine(3, 1), '3 selected (2 hidden by the search or filter)')
  assert.equal(sendingLine(3, 12, 'Fire'), 'Sending 3 of 12: Fire…')
})

test('the summary after sending several', () => {
  assert.equal(sendSummary([{ name: 'Fire' }], 1, 'PB'), 'Saved "Fire" on PB.')
  assert.equal(sendSummary([{ name: 'A' }, { name: 'B' }], 2, 'PB'), 'Saved both on PB.')
  assert.equal(sendSummary([{ name: 'A' }, { name: 'B' }, { name: 'C' }], 3, 'PB'), 'Saved all 3 on PB.')
  assert.equal(
    sendSummary([{ name: 'A' }, { name: 'B', error: 'it ran out of space' }, { name: 'C' }], 3, 'PB'),
    'Saved 2 of 3 on PB. Not saved: B (it ran out of space).'
  )
  assert.equal(sendSummary([{ name: 'A' }], 5, 'PB'), 'Stopped after 1 of 5. Saved 1 of 1 on PB.')
  assert.equal(sendSummary([], 5, 'PB'), 'Stopped: nothing was sent.')
})

test('the "on Emulator" / "on <name>" label', () => {
  assert.equal(onTargetText('emulator', 'Pixelblaze_44FD6B'), 'on Emulator')
  assert.equal(onTargetText('pixelblaze', 'Pixelblaze_44FD6B'), 'on Pixelblaze_44FD6B')
  assert.equal(onTargetText('pixelblaze', null), 'on Emulator') // no device: the target falls back anyway
})
