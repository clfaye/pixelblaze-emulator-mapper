import { test } from 'node:test'
import assert from 'node:assert/strict'

import { nowStats, storageLine } from '../src/app/deviceStatsText.ts'
import { autoStarts, expanderGap } from '../src/app/expanderTable.ts'

const ch = (channel: number, pixels: number, start: number) => ({ channel, type: 1, colorOrder: 'GRB', pixels, start })

test('an Output Expander table must cover every pixel once, and Auto numbers the outputs in order', () => {
  assert.equal(expanderGap([ch(0, 10, 0), ch(1, 10, 10)]), '')
  assert.match(expanderGap([ch(0, 10, 0), ch(1, 10, 12)]), /^Pixel 10 of 20 isn't on any output/)
  assert.deepEqual(
    autoStarts([ch(9, 5, 0), ch(0, 10, 99), ch(1, 0, 3)]).map((c) => [c.channel, c.start]),
    [
      [0, 0],
      [1, 10],
      [9, 10],
    ]
  )
})

test('the status at the right of each row, and the Pixelblaze’s free storage', () => {
  assert.equal(nowStats({ fps: 46.94 }), '46.9 fps')
  assert.equal(nowStats({ fps: 23, mem: 1234, exp: 3 }), '23.0 fps · memory 1234 · sensor board + 6-axis')
  assert.equal(nowStats({}), '')
  assert.equal(
    storageLine({ storageSize: 2048 * 1024, storageUsed: 1024 * 1024 }),
    '1,024 KB free of 2,048 KB for patterns.'
  )
  assert.equal(storageLine({}), '')
})
