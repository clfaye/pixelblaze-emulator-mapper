import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeFrame, expandLive } from '../src/app/liveColors.ts'

test('one preview pixel per LED maps straight across', () => {
  const rgb = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255])
  const out = expandLive(rgb, 3, new Float32Array(9))
  assert.deepEqual(Array.from(out), [1, 0, 0, 0, 1, 0, 0, 0, 1])
})

test('fewer preview pixels than LEDs are spread evenly; pixels past the device are dark', () => {
  const rgb = new Uint8Array([255, 0, 0, 0, 0, 255]) // 2 preview pixels for 4 LEDs
  const out = expandLive(rgb, 4, new Float32Array(6 * 3)) // the app has 6 pixels
  const reds = Array.from({ length: 6 }, (_, i) => out[i * 3])
  const blues = Array.from({ length: 6 }, (_, i) => out[i * 3 + 2])
  assert.deepEqual(reds, [1, 1, 0, 0, 0, 0])
  assert.deepEqual(blues, [0, 0, 1, 1, 0, 0])
})

test('frames arrive as base64', () => {
  assert.deepEqual(Array.from(decodeFrame(btoa(String.fromCharCode(1, 2, 250)))), [1, 2, 250])
})
