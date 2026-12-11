import { test } from 'node:test'
import assert from 'node:assert/strict'

import { compileProblem } from '../src/app/firmwareText.ts'

test('an unknown name on older firmware is explained as a newer built-in it lacks', () => {
  assert.equal(
    compileProblem('Undefined symbol perlin', { firmware: '2.23', supported: false }),
    "This pattern uses perlin, which firmware 2.23 doesn't have (it came later). Change the pattern, or use a Pixelblaze 3."
  )
  assert.equal(
    compileProblem('Undefined symbol foo', { firmware: '3.70', supported: true }),
    "The Pixelblaze's compiler said: Undefined symbol foo"
  )
})

test('code older firmware cannot read is named in plain words', () => {
  const old = { firmware: '2.23', supported: false }
  assert.match(
    compileProblem('Unsupported type ArrayExpression', old),
    /a list written as \[a, b, …\] \(make it with array\(n\)/
  )
  assert.match(
    compileProblem('Incorrect number of operation arguments for atan2 found 2 expected 1', old),
    /calls atan2 the newer way/
  )
})

test('a deliberate stop line is not called a missing function', () => {
  assert.match(
    compileProblem('Undefined symbol BY_REMOVING_THESE_INVALID_LINES', { firmware: '2.29', supported: false }),
    /stops itself from running on firmware 2\.29: its author put in the line BY_REMOVING_THESE_INVALID_LINES/
  )
})

test("the brightness panel marks what decides the output, as firmware 4's does", async () => {
  const { brightnessRows } = await import('../src/app/brightnessText.ts')
  const on = brightnessRows(0.05, null, true, 100)
  assert.deepEqual(
    on.map((r) => [r.label, r.value, r.decides]),
    [
      ['Override', 'None', false],
      ['Power', 'On', false],
      ['Brightness', '5.0%', true],
      ['Max brightness', '100.0%', false],
      ['Output', '5.0%', false],
    ]
  )
  assert.equal(brightnessRows(0.5, null, false, 100).find((r) => r.decides)?.label, 'Power')
  assert.equal(brightnessRows(0.5, 0.2, true, 50).at(-1)?.value, '10.0%')
})
