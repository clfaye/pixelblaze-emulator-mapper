import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  clipAt,
  clipAtLooped,
  clipSeconds,
  clock,
  computePeaks,
  dragTarget,
  exportFileName,
  exportPlaylist,
  fitToMarkers,
  importPlaylist,
  insertIndexAt,
  moveClip,
  resizeTo,
  rollTo,
  starts,
} from '../src/app/playlistModel.ts'

const list = [
  { id: 'a', ms: 10_000 },
  { id: 'b', ms: 20_000 },
  { id: 'c', ms: 5_000 },
]

test('clips lie end to end and the playhead finds the one under it', () => {
  assert.deepEqual(starts(list), [0, 10_000, 30_000])
  assert.deepEqual(clipAt(list, 12_000), { index: 1, offsetMs: 2_000 })
  assert.equal(clipAt(list, 35_000), null)
  assert.deepEqual(clipAtLooped(list, 35_000 + 1_000), { index: 0, offsetMs: 1_000 })
  assert.equal(clipAtLooped([], 5), null)
})

test('dropping and dragging place clips by their middles, as firmware 4 does', () => {
  assert.equal(insertIndexAt(list, 4_000), 0)
  assert.equal(insertIndexAt(list, 6_000), 1)
  assert.equal(insertIndexAt(list, 99_000), 3)
  assert.equal(dragTarget(list, 0, 21_000), 1) // past b's middle (20 s)
  assert.equal(dragTarget(list, 0, 19_000), 0)
  assert.equal(dragTarget(list, 2, 4_000), 1) // back before b's middle
  assert.deepEqual(
    moveClip(list, 0, 2).map((c) => c.id),
    ['b', 'c', 'a']
  )
})

test('resizing snaps to markers and keeps a minimum length', () => {
  const r = resizeTo(list, 1, 29_700, [30_000], 500)
  assert.equal(r[1]!.ms, 20_000) // snapped to the marker at 30 s
  assert.equal(resizeTo(list, 1, 10_050, [], 500)[1]!.ms, 100)
  assert.equal(resizeTo(list, 1, 10_050, [], 500, 1000)[1]!.ms, 1000)
  const roll = rollTo(list, 0, 15_000, [], 0)
  assert.deepEqual(
    roll.map((c) => c.ms),
    [15_000, 15_000, 5_000]
  )
  const fit = fitToMarkers(list, new Set([0, 1]), [12_000, 40_000])
  assert.deepEqual(
    fit.map((c) => c.ms),
    [12_000, 28_000, 5_000]
  )
})

test('the waveform keeps the lowest and highest sample of each slice', () => {
  const p = computePeaks(Float32Array.from([0, 1, -1, 0.5, 0.2, -0.3]), 1000, 3)
  assert.deepEqual([...p.min], [0, -1, -0.30000001192092896])
  assert.deepEqual([...p.max], [1, 0.5, 0.20000000298023224])
})

test('times read like firmware 4 writes them', () => {
  assert.equal(clock(65_400), '1:05')
  assert.equal(clipSeconds(90_000), '90s')
  assert.equal(clipSeconds(2_500), '2.5s')
  assert.equal(exportFileName('My show!', new Date(2026, 11, 9)), 'My_show_2026-12-09.json')
})

test('a playlist file goes out and comes back', () => {
  const peaks = { min: Float32Array.from([-0.5, -0.25]), max: Float32Array.from([0.5, 0.75]), durationMs: 3000 }
  const text = exportPlaylist({
    name: 'Show',
    items: [{ id: 'a', ms: 1000, name: 'Aurora' }],
    markers: [500, 1500],
    audio: { fileName: 'song.mp3', peaks },
  })
  const raw = JSON.parse(text) as Record<string, unknown>
  assert.equal(raw.version, 1)
  const back = importPlaylist(text)
  assert.equal(back.name, 'Show')
  assert.deepEqual(back.items, [{ id: 'a', ms: 1000, name: 'Aurora' }])
  assert.deepEqual(back.markers, [500, 1500])
  assert.deepEqual([...back.audio!.peaks.max], [0.5, 0.75])
  assert.equal(back.audio!.peaks.durationMs, 3000)
})

test('firmware 4 files read, and bad files say what is wrong', () => {
  const fw4 = importPlaylist('{"version":1,"items":[{"id":"x","ms":30000}]}')
  assert.deepEqual(fw4.items, [{ id: 'x', ms: 30000 }])
  assert.equal(fw4.audio, null)
  assert.throws(() => importPlaylist('nope'), /isn’t JSON/)
  assert.throws(() => importPlaylist('{"version":2,"items":[]}'), /version 2/)
  assert.throws(() => importPlaylist('{"items":[{"id":"x"}]}'), /Entry 1/)
})
