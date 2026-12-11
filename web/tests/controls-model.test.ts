import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  actionOf,
  actionsFor,
  addressProblem,
  calibrateTouch,
  decodeValue,
  defaultRow,
  encodeValue,
  newInput,
  pinsInUse,
  remoteDefaultRow,
  sourceClass,
} from '../src/app/controlsModel.ts'

const inputs = {
  buttons: [],
  analogs: [
    {
      sourceType: 1,
      source1: 33,
      invert: false,
      clamp: true,
      quantize: 0,
      hysteresis: 0.01,
      filterMs: 50,
      scale: 1,
      offset: 0,
    },
  ],
  touches: [],
  rotaries: [{ sourceType: 1, source1: 2, source2: 4, swap: false, pullUp: true }],
  otherSections: [],
}

test('values are stored as firmware 4 stores them', () => {
  // The bytes firmware 4's page wrote for a Slider binding at 0.5.
  assert.deepEqual(encodeValue(18, 0.5), [0, 0, 0, 0x3f, 0, 0])
  assert.equal(decodeValue(18, [0, 0, 0, 0x3f, 0, 0]), 0.5)
  assert.deepEqual(encodeValue(11, 3), [3, 0, 0, 0, 0, 0])
  assert.deepEqual(decodeValue(24, encodeValue(24, [1, 0, 0.5])), [1, 0, 32768 / 65535])
  assert.deepEqual(encodeValue(9, 0), [0, 0, 0, 0, 0, 0])
})

test('the board button binding reads as Sequencer, Up', () => {
  const a = actionOf(9)
  assert.equal(a?.action.label, 'Sequencer')
  assert.equal(a?.mode, 'up')
  assert.equal(actionOf(13)?.action.label, 'Palette')
})

test('each kind of input offers the actions firmware 4 offers', () => {
  assert.equal(sourceClass(1, 0), 'edge')
  assert.equal(sourceClass(1, 5), 'level')
  assert.equal(sourceClass(3, 0), 'level')
  assert.equal(sourceClass(5, 0), 'delta')
  assert.equal(sourceClass(6, 0, 'I'), 'edge')
  assert.equal(sourceClass(6, 0, 'f'), 'level')
  assert.equal(actionsFor('edge').length, 18)
  assert.deepEqual(
    actionsFor('delta').map((a) => a.id),
    ['brightness', 'speed', 'sequencer', 'palette', 'slider', 'number']
  )
  assert.ok(!actionsFor('level').some((a) => a.id === 'colorRgb'))
  assert.equal(defaultRow({ kind: 3, key: 0, slot: 0 }, 'level').method.kind, 18)
  assert.equal(defaultRow({ kind: 1, key: 0, slot: 1 }, 'edge').method.kind, 9)
  assert.equal(decodeValue(6, defaultRow({ kind: 5, key: 0, slot: 0 }, 'delta').value) as number, Math.fround(0.1))
})

test('new inputs get firmware 4 defaults on a free pin', () => {
  // As the yard unit's page did: the first button lands on GPIO 13 (0, 2 and 4 are taken... here 2 and 4).
  const b = newInput('buttons', { ...inputs, touches: [{ ...inputs.analogs[0]!, source1: 0 }] })
  assert.deepEqual(b, {
    sourceType: 1,
    source1: 13,
    invert: true,
    pullUp: true,
    pullDown: false,
    debounceMs: 30,
    holdMs100: 10,
    threshold: 0.5,
  })
  assert.equal((newInput('analogs', inputs) as { source1: number }).source1, 34)
  assert.deepEqual(
    pinsInUse(inputs).map(([p, w]) => `${p} ${w}`),
    ['2 rotary 0 A', '4 rotary 0 B', '33 analog 0']
  )
})

test('remote keys, touch calibration and OSC address checks', () => {
  assert.equal(remoteDefaultRow(0).method.kind, 2)
  assert.equal(remoteDefaultRow(9).method.n, 2)
  assert.deepEqual(calibrateTouch(0.2), { offset: -0.2, scale: 1.25 })
  assert.equal(addressProblem('/fader/1', []), '')
  assert.equal(addressProblem('', []), 'Enter an address.')
  assert.equal(addressProblem('a b', []), 'Spaces are not allowed.')
  assert.equal(addressProblem('slider/2/set', []), 'This address is a method.')
  assert.equal(addressProblem('x', ['x']), 'This address is already in the list.')
  assert.equal(addressProblem('a#', []), '"#" is not allowed.')
})
