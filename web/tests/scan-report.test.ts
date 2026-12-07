import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FILLED_IN, FOUND, NEVER_SEEN, buildReport, kindOf, listRuns, runs } from '../src/app/scanReport.ts'

test('each LED is one of four kinds, the Coverage view’s colours', () => {
  assert.equal(kindOf(FOUND, 3), 0) // found by two or more clips: green
  assert.equal(kindOf(FOUND, 1), 1) // found by one clip only: blue
  assert.equal(kindOf(FILLED_IN, 0), 2) // filled in: yellow
  assert.equal(kindOf(NEVER_SEEN, 0), 3) // never seen: red
})

test('LED numbers are listed as ranges', () => {
  assert.deepEqual(runs([1, 2, 3, 7, 9, 10]), [
    [1, 3],
    [7, 7],
    [9, 10],
  ])
  assert.equal(listRuns(runs([1, 2, 3, 7, 9, 10])), 'LEDs 1–3, 7 and 9–10')
  assert.equal(listRuns(runs([4])), 'LED 4')
  assert.equal(listRuns(runs([1, 3, 5, 7]), 2), 'LEDs 1, 3 and 2 more places')
})

test('the report counts each kind and says where the never-seen LEDs are and how they were placed', () => {
  // 0: never seen (start), 1-5 found by 2+, 6 by one clip, 7-8 filled in, 9-30 found, 31-44 never seen (a long
  // gap), 45-48 found, 49 never seen (end).
  const status: number[] = []
  const views: number[] = []
  for (let i = 0; i < 50; i++) {
    const s = i === 0 || i === 49 || (i >= 31 && i <= 44) ? NEVER_SEEN : i === 7 || i === 8 ? FILLED_IN : FOUND
    status.push(s)
    views.push(s === FOUND ? (i === 6 ? 1 : 3) : 0)
  }
  const text = buildReport({ mode: '3d', clips: 8, status, views, lastSeen: 49, rmsPx: 2.81 })
    .join('\n')
    .replace(/<[^>]+>/g, '')
  assert.match(text, /3D map built from 8 clips\. Found 32 of 50 LEDs \(64%\)/)
  assert.match(text, /31 found by two or more clips/)
  assert.match(text, /1 found by one clip only/)
  assert.match(text, /2 filled in: .*LEDs 7–8/)
  assert.match(text, /16 never seen/)
  assert.match(text, /LED 0: at the start of the strip, before the first found LED; placed at LED 1's position/)
  assert.match(text, /LEDs 31–44: in the middle, .* between LEDs 30 and 45/)
  assert.match(text, /LED 49: at the end of the strip, after the last found LED; placed at LED 48's position/)
  assert.match(text, /Fit error 2\.81 px/)
})

test('a clean map has no weak lines', () => {
  const text = buildReport({ mode: '2d', clips: 1, status: [1, 1, 1], views: [2, 2, 2], lastSeen: 2, rmsPx: 0 }).join(
    '\n'
  )
  assert.doesNotMatch(text, /one clip only|filled in|never seen|Fit error|weak/)
})
