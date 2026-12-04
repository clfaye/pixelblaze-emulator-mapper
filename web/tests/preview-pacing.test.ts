import { test } from 'node:test'
import assert from 'node:assert/strict'

import { MAX_GAP_MS, SLOW_KBPS, previewPace } from '../src/app/previewPacing.ts'

test('a quick download on a good link barely waits', () => {
  const p = previewPace(10000, 300, false, false) // about 33 KB/s
  assert.equal(p.slow, false)
  assert.equal(p.gapMs, 75)
})

test('while the live view streams, the link gets as long idle as the download took', () => {
  const p = previewPace(10000, 300, true, false)
  assert.equal(p.slow, false)
  assert.equal(p.gapMs, 300)
})

test('slow downloads, failures and a struggling live view wait longer and say so', () => {
  const slowSpeed = previewPace(SLOW_KBPS * 1024 * 0.5, 1000, true, false)
  assert.equal(slowSpeed.slow, true)
  assert.equal(slowSpeed.gapMs, 2000)
  const failed = previewPace(0, 10000, false, false)
  assert.equal(failed.slow, true)
  assert.equal(failed.gapMs, 5000)
  const live = previewPace(10000, 300, true, true)
  assert.equal(live.slow, true)
  assert.equal(live.gapMs, 1000) // at least a second
  assert.equal(previewPace(0, 60000, true, true).gapMs, MAX_GAP_MS)
})
