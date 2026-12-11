import { test } from 'node:test'
import assert from 'node:assert/strict'
test("outputs over the expander's documented pixels per output are warned about", async () => {
  const { expanderOverLimit } = await import('../src/app/expanderTable.ts')
  const ch = (channel: number, type: number, colorOrder: string, pixels: number) => ({
    channel,
    type,
    colorOrder,
    pixels,
    start: 0,
  })
  assert.equal(expanderOverLimit([ch(0, 1, 'GRB', 800), ch(1, 3, 'BGR', 600)]), '')
  assert.match(expanderOverLimit([ch(0, 1, 'GRBW', 601)]), /board 0 output 1 \(601\)/)
  assert.match(expanderOverLimit([ch(9, 1, 'GRB', 801)]), /board 1 output 2 \(801\)/)
})
