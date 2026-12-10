import { test } from 'node:test'
import assert from 'node:assert/strict'

import { pixelMismatch } from '../src/app/pixelText.ts'

test('a map with more points than pixels says only the first ones light up', () => {
  assert.equal(
    pixelMismatch(700, 196),
    'The map has 700 points but the emulator has 196 pixels: only the first 196 light up (the rest show grey, at Preview settings’ Unlit level).'
  )
})

test('more pixels than map points says the rest have no place', () => {
  assert.match(pixelMismatch(100, 700) ?? '', /700 pixels but the map has only 100 points/)
})

test('no warning when they agree or there is no map', () => {
  assert.equal(pixelMismatch(700, 700), null)
  assert.equal(pixelMismatch(0, 196), null)
})
