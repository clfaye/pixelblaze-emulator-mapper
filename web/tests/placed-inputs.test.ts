// Firmware 4's placed inputs in the emulator: what a pattern reads when the Controls tab presses, turns and sets them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PixelblazeEmulator } from '../src/engine/index.ts'

const SRC = `
export var n, down, held, clicked, holdEv, bx, by, turned, total, a, ax, t, rc
export function beforeRender(delta) {
  n = buttonCount(); down = buttonIsDown(0); held = buttonIsHeld(0)
  clicked = buttonClickedEvent(0); holdEv = buttonHoldEvent(0)
  bx = buttonX(0); by = buttonY(0)
  turned = rotary(0); total += turned; rc = rotaryCount()
  a = analog(0); ax = analogX(0); t = touch(1)
}
export function render(index) { rgb(0, 0, 0) }
`

function emu(): PixelblazeEmulator {
  const e = new PixelblazeEmulator({ numberMode: 'fw4' })
  e.setPixelCount(1)
  e.inputs.set([
    { id: 'b', kind: 'button', x: 0.25, y: 0.75, holdMs: 500 },
    { id: 'r', kind: 'rotary', x: 0.5, y: 0.5 },
    { id: 'a', kind: 'analog', x: 0.1, y: 0.2 },
    { id: 't0', kind: 'touch', x: 0, y: 0 },
    { id: 't1', kind: 'touch', x: 1, y: 1 },
  ])
  e.load(SRC)
  return e
}
const v = (e: PixelblazeEmulator, name: string) => e.getVarRaw(name) as number

test('counts, positions and levels of placed inputs', () => {
  const e = emu()
  e.inputs.setLevel('a', 0.4)
  e.inputs.setLevel('t1', 0.9)
  e.renderFrame(16)
  assert.equal(v(e, 'n'), 1)
  assert.equal(v(e, 'rc'), 1)
  assert.equal(v(e, 'bx'), 0.25)
  assert.equal(v(e, 'by'), 0.75)
  assert.equal(v(e, 'a'), Math.fround(0.4))
  assert.equal(v(e, 'ax'), Math.fround(0.1))
  assert.equal(v(e, 't'), Math.fround(0.9))
})

test('a short press is a click for exactly one frame; a long one is held, with one hold event', () => {
  const e = emu()
  e.renderFrame(16)
  e.inputs.press('b')
  e.renderFrame(16)
  assert.equal(v(e, 'down'), 1)
  assert.equal(v(e, 'clicked'), 0)
  e.inputs.release('b')
  e.renderFrame(16)
  assert.equal(v(e, 'down'), 0)
  assert.equal(v(e, 'clicked'), 1)
  e.renderFrame(16)
  assert.equal(v(e, 'clicked'), 0)

  e.inputs.press('b')
  e.renderFrame(16)
  for (let k = 0; k < 40; k++) e.renderFrame(16) // past the 500 ms hold time
  assert.equal(v(e, 'held'), 1)
  e.inputs.release('b')
  e.renderFrame(16)
  assert.equal(v(e, 'clicked'), 0) // a held press is not a click
  assert.equal(v(e, 'held'), 0)
})

test('the hold event fires once, at the frame the press reaches the hold time', () => {
  const e = emu()
  e.inputs.press('b')
  let events = 0
  for (let k = 0; k < 60; k++) {
    e.renderFrame(16)
    events += v(e, 'holdEv')
  }
  assert.equal(events, 1)
})

test('rotary reads the detents since the previous frame, then 0', () => {
  const e = emu()
  e.inputs.turn('r', 1)
  e.inputs.turn('r', 1)
  e.inputs.turn('r', -3)
  e.renderFrame(16)
  assert.equal(v(e, 'turned'), -1)
  e.renderFrame(16)
  assert.equal(v(e, 'turned'), 0)
  assert.equal(v(e, 'total'), -1)
})

test('indexes past the count read 0, and a new pattern starts with no pending events', () => {
  const e = emu()
  e.inputs.turn('r', 5)
  e.load(SRC)
  e.renderFrame(16)
  assert.equal(v(e, 'turned'), 0)
  e.load(
    'export var q\nexport function beforeRender(d) { q = buttonIsDown(1) + analog(7) + rotaryX(-1) }\nexport function render(i) {}'
  )
  e.inputs.press('b')
  e.renderFrame(16)
  assert.equal(e.getVarRaw('q'), 0)
})
