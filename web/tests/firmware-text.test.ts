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
