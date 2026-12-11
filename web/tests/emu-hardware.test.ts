// The Inputs tab's rules (emuHardware.ts): saved settings, what the emulator gets, and DMX channels to actions.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cleanHardwareState,
  defaultHardwareState,
  dmxActions,
  dmxChannelNames,
  hardwareFor,
  pinsOf,
} from '../src/app/emuHardware.ts'

test('saved settings are completed and cleaned', () => {
  assert.deepEqual(cleanHardwareState(null), defaultHardwareState())
  const s = cleanHardwareState({ model: 'picoplus', light: 7, accelG: [1, 2], osc: { port: 99999, listen: true } })
  assert.equal(s.model, 'picoplus')
  assert.equal(s.light, 1)
  assert.deepEqual(s.accelG, [0, 0, 1]) // wrong length: the default
  assert.deepEqual(s.osc, { port: 65535, listen: true })
  assert.equal(s.remote.length, 9)
})

test('the emulator gets the board’s units, the six-axis sensor only on a Pico+, and the board’s own pins', () => {
  const s = defaultHardwareState()
  s.accelG = [0, 0, 1]
  s.pins = { '4': { digital: 0 }, '5': { digital: 1 } }
  let h = hardwareFor(s)
  assert.ok(Math.abs(h.accel[2] - 0.0202) < 1e-9)
  assert.equal(h.sixAxis, null)
  assert.equal(h.board, 'auto')
  assert.deepEqual([...h.pins.keys()], [4]) // pin 5 isn't on a Standard
  s.model = 'picoplus'
  s.sensorBoard = 'off'
  h = hardwareFor(s, { shake: [1, 0, 0, 0, 0, 0] })
  assert.deepEqual(h.sixAxis, [1, 0, 1, 0, 0, 0])
  assert.equal(h.board, false)
  assert.deepEqual(pinsOf('pico'), [0])
})

test('DMX: channels become firmware 4’s actions, each only when it changes', () => {
  assert.equal(dmxChannelNames(8).length, 18)
  assert.equal(dmxChannelNames(16).length, 30)
  const ch = new Array<number>(18).fill(0)
  ch[0] = 255 // dimmer full
  ch[1] = 3 // playlist entry 3
  ch[3] = 128 // speed 1x
  ch[10] = 51 // slider 1 at 0.2
  ch[14] = 200 // toggle 1 on
  ch[16] = 9 // trigger 1
  const first = dmxActions(null, ch, 8)
  assert.deepEqual(
    first.map((a) => [a.method, a.args.map((v) => +v.toFixed(2))]),
    [
      ['brightness/set', [1]],
      ['seq/pos', [2]],
      ['speed/set', [0.5]],
      ['slider/0/set', [0.2]],
      ['toggle/0/set', [1]],
      ['trigger/0', []],
    ]
  )
  // Nothing changed: nothing to do. A trigger held up doesn't fire again; going to 0 and up again does.
  assert.deepEqual(dmxActions(ch, [...ch], 8), [])
  const off = [...ch]
  off[16] = 0
  assert.deepEqual(dmxActions(ch, off, 8), [])
  assert.deepEqual(
    dmxActions(off, ch, 8).map((a) => a.method),
    ['trigger/0']
  )
  // Palette 0 is the pattern's own colours; a colour channel sends all three.
  const pal = [...ch]
  pal[2] = 2
  pal[5] = 255
  assert.deepEqual(
    dmxActions(ch, pal, 8).map((a) => [a.method, a.args]),
    [
      ['palette/set', [1]],
      ['color/0/rgb', [0, 1, 0]],
    ]
  )
})
