// The Input emulator's test patterns (patterns/builtin/input*.js, sensor*.js): each one reacts to its input the way
// its description says, in the engine with simulated inputs on a 2D map.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PixelblazeEmulator } from '../src/engine/index.ts'

const here = dirname(fileURLToPath(import.meta.url))
const bundle = JSON.parse(readFileSync(join(here, '../src/app/builtinPatterns.json'), 'utf8')) as {
  patterns: { id: string; name: string; source: string; set?: string }[]
}
const tests = bundle.patterns.filter((p) => p.set === 'inputs')
const src = (id: string) => tests.find((p) => p.id === id)!.source

// A 21 x 21 grid; the middle pixel sits at (0.5, 0.5) in map units.
const W = 21
const GRID = Array.from({ length: W * W }, (_, i) => [i % W, Math.floor(i / W)])
const MID = Math.floor((W * W) / 2)
const at = (x: number, y: number) => Math.round(y * (W - 1)) * W + Math.round(x * (W - 1))

function emulator(id: string, mode: 'fw4' | 'fw3' = 'fw4'): PixelblazeEmulator {
  const emu = new PixelblazeEmulator({ numberMode: mode })
  emu.setPixelCount(W * W)
  emu.setMap(GRID)
  emu.load(src(id))
  return emu
}
const rgb = (c: Float32Array, i: number) => [c[i * 3], c[i * 3 + 1], c[i * 3 + 2]].map((v) => Math.round(v * 100) / 100)
const lum = (c: Float32Array, i: number) => c[i * 3] + c[i * 3 + 1] + c[i * 3 + 2]
const frames = (emu: PixelblazeEmulator, n: number, ms = 20) => {
  let c = emu.renderFrame(ms)
  for (let k = 1; k < n; k++) c = emu.renderFrame(ms)
  return Float32Array.from(c)
}

test('there are twelve, and each compiles in firmware 4 (and firmware 3 where it says so)', () => {
  assert.equal(tests.length, 12)
  for (const p of tests) {
    emulator(p.id)
    if (/firmware 3 and 4/i.test(p.source)) emulator(p.id, 'fw3')
  }
})

test('Buttons: dim blue at the button while up, white while pressed, orange once held, green on a click', () => {
  const emu = emulator('inputButtons')
  emu.inputs.set([{ id: 'b', kind: 'button', x: 0.5, y: 0.5, holdMs: 500 }])
  let c = frames(emu, 3)
  assert.ok(c[MID * 3 + 2] > 0.2 && c[MID * 3] < 0.05, `up: ${rgb(c, MID)}`)
  emu.inputs.press('b')
  c = frames(emu, 2)
  assert.deepEqual(rgb(c, MID), [1, 1, 1])
  c = frames(emu, 30) // 600 ms: held
  assert.ok(c[MID * 3] > 0.9 && c[MID * 3 + 2] < 0.1, `held: ${rgb(c, MID)}`)
  emu.inputs.release('b')
  frames(emu, 2)
  emu.inputs.press('b')
  frames(emu, 2)
  emu.inputs.release('b')
  c = frames(emu, 2) // a short press: a click
  assert.ok(c[MID * 3 + 1] > 0.5 && c[MID * 3] < 0.2, `click: ${rgb(c, MID)}`)
  assert.ok(lum(c, at(0, 0)) < 0.1) // far from the button: dark
})

test('Analog: the ring fills clockwise from the top with the level', () => {
  const emu = emulator('inputAnalog')
  emu.inputs.set([{ id: 'a', kind: 'analog', x: 0.5, y: 0.5, holdMs: 0 }])
  const top = at(0.5, 0.4) // a tenth above the middle: on the ring, where it starts filling
  emu.inputs.setLevel('a', 0)
  assert.ok(lum(frames(emu, 2), top) < 0.4)
  emu.inputs.setLevel('a', 0.9)
  assert.ok(lum(frames(emu, 2), top) > 0.9)
})

test('Touch: brighter and wider the harder it is touched', () => {
  const emu = emulator('inputTouch')
  emu.inputs.set([{ id: 't', kind: 'touch', x: 0.5, y: 0.5, holdMs: 0 }])
  emu.inputs.setLevel('t', 0.2)
  const soft = frames(emu, 2)
  emu.inputs.setLevel('t', 1)
  const hard = frames(emu, 2)
  assert.ok(lum(hard, MID) > lum(soft, MID) * 2)
  assert.ok(lum(hard, at(0.6, 0.5)) > lum(soft, at(0.6, 0.5)))
})

test('Rotary: the dot starts at 12 o’clock and steps clockwise with each detent, back the other way', () => {
  const emu = emulator('inputRotary')
  emu.inputs.set([{ id: 'r', kind: 'rotary', x: 0.5, y: 0.5, holdMs: 0 }])
  const top = at(0.5, 0.6) // the map's y points up: 12 o'clock is above the middle
  const right = at(0.6, 0.5)
  const left = at(0.4, 0.5)
  assert.ok(lum(frames(emu, 2), top) > 0.5)
  emu.inputs.turn('r', 5) // a quarter turn forward: 3 o'clock
  let c = frames(emu, 2)
  assert.ok(lum(c, top) < 0.5 && lum(c, right) > 0.5)
  emu.inputs.turn('r', -10) // half a turn back: 9 o'clock
  c = frames(emu, 2)
  assert.ok(lum(c, left) > 0.5 && lum(c, right) < 0.5)
})

test('All four: each kind shows in its colour', () => {
  const emu = emulator('inputAll')
  emu.inputs.set([
    { id: 'b', kind: 'button', x: 0.2, y: 0.2, holdMs: 0 },
    { id: 't', kind: 'touch', x: 0.8, y: 0.8, holdMs: 0 },
  ])
  emu.inputs.press('b')
  emu.inputs.setLevel('t', 1)
  const c = frames(emu, 2)
  assert.deepEqual(rgb(c, at(0.2, 0.2)), [1, 1, 1])
  assert.ok(c[at(0.8, 0.8) * 3 + 2] > 0.8 && c[at(0.8, 0.8) * 3] < 0.6)
})

test('Light, bubble level, analog bars: they read the sensor board, and blink red without one', () => {
  let emu = emulator('sensorLight')
  let c = frames(emu, 2)
  assert.ok(c[0] > 0.3 && c[1] < 0.05) // no board: red
  emu.hardware.board = true
  emu.hardware.light = 0.9
  c = frames(emu, 2)
  assert.ok(lum(c, at(0.5, 0.5)) > 1.5)
  emu.hardware.light = 0.05
  assert.ok(lum(frames(emu, 2), at(0.5, 0.5)) < 0.3)

  emu = emulator('sensorBubble')
  emu.hardware.board = true
  emu.hardware.accel = [0.0202, 0, 0] // tilted: 1 g along x
  c = frames(emu, 2)
  assert.ok(lum(c, at(0.9, 0.5)) > 0.5 && lum(c, MID) < 0.1)

  emu = emulator('sensorAnalog')
  emu.hardware.board = true
  emu.hardware.analog = [0, 0, 1, 0, 0]
  c = frames(emu, 2)
  assert.ok(lum(c, at(0.5, 0.5)) > 0.9 && lum(c, at(0.1, 0.5)) < 0.1)
})

test('Six-axis: the ball follows gravity, a shake flashes white, and no sensor blinks red', () => {
  const emu = emulator('sensorSixAxis')
  let c = frames(emu, 2)
  assert.ok(c[0] > 0.3 && c[2] < 0.05)
  emu.hardware.sixAxis = [0, 1, 0, 0, 0, 0] // standing up: y down
  c = frames(emu, 2)
  assert.ok(lum(c, at(0.5, 0.9)) > 0.5 && lum(c, at(0.5, 0.1)) < 0.2)
  emu.hardware.sixAxis = [3, 0, 0, 0, 0, 0] // shaken hard
  c = frames(emu, 1)
  assert.ok(
    rgb(c, at(0.1, 0.1)).every((v) => v > 0.85),
    `shake: ${rgb(c, at(0.1, 0.1))}`
  ) // near white, fading
})

test('Pins: a pull-up button, analog and touch levels, and nothing written to any pin', () => {
  const emu = emulator('inputPins')
  let c = frames(emu, 2)
  assert.ok(c[at(0.1, 0.5) * 3 + 1] > 0.5) // pin 26 HIGH: green
  emu.hardware.pins.set(26, { digital: 0 })
  emu.hardware.pins.set(33, { analog: 1 })
  emu.hardware.pins.set(13, { touch: 1 })
  c = frames(emu, 2)
  assert.ok(c[at(0.1, 0.5) * 3] > 0.5 && c[at(0.1, 0.5) * 3 + 1] < 0.1) // pressed: red
  assert.ok(lum(c, at(0.5, 0.5)) > 1)
  assert.ok(lum(c, at(0.9, 0.5)) > 1)
  assert.ok([...emu.pinStates.values()].every((st) => !(st.mode & 2))) // no outputs
  assert.deepEqual([...emu.pinReadsSeen.keys()].sort(), [13, 26, 33])
})

test('Output test - Pin 25: an output switched about once a second, the display following it', () => {
  const emu = emulator('outputPin25')
  const seen = new Set<number>()
  for (let k = 0; k < 60; k++) {
    const c = frames(emu, 1, 50)
    const level = emu.pinStates.get(25)!.level
    seen.add(level)
    assert.equal(lum(c, MID) > 1, level === 1)
  }
  assert.deepEqual([...seen].sort(), [0, 1])
  assert.ok(emu.pinStates.get(25)!.mode & 2)
})

test('Controls: sliders raise bars, toggles light the top, triggers flash, colours fill the halves', () => {
  const emu = emulator('inputControls')
  emu.callControl('sliderOne', 1)
  emu.callControl('toggleTwo', 1)
  emu.callControl('hsvPickerColorOne', 0.33, 1, 1)
  let c = frames(emu, 2)
  assert.ok(lum(c, at(0.125, 0.8)) > 2.5) // slider 1's bar, near the top
  assert.ok(c[at(0.9, 1) * 3 + 1] > 0.9) // toggle 2: top right green
  assert.ok(c[at(0.3, 0.3) * 3 + 1] > 0.5 && c[at(0.3, 0.3) * 3] < 0.1) // colour 1 green on the left
  emu.callControl('triggerOne')
  c = frames(emu, 1)
  assert.ok(
    rgb(c, at(0.7, 0.3)).every((v) => v > 0.85),
    `trigger: ${rgb(c, at(0.7, 0.3))}`
  ) // near white, fading
})
