// Firmware 4's Controls configuration in words: bindings, input names, Art-Net port addresses.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  type DeviceControlsConfig,
  type DeviceRoute,
  actionText,
  artNetAddress,
  artNetParts,
  bindingsOf,
  inputName,
  triggerText,
} from '../src/app/deviceControls.ts'

const f32 = (v: number): number[] => {
  const b = new Uint8Array(6)
  new DataView(b.buffer).setFloat32(0, v, true)
  return [...b]
}
const route = (source: [number, number, number], kind: number, n = 0, value = [0, 0, 0, 0, 0, 0]): DeviceRoute => ({
  source: { kind: source[0], key: source[1], slot: source[2] },
  method: { kind, n, compOrOp: 0, flags: 0 },
  value,
})

test('bindings read as the device page shows them', () => {
  assert.equal(actionText(route([1, 0, 0], 9)), 'Sequencer next')
  assert.equal(actionText(route([3, 0, 0], 18, 2, f32(0.5))), 'Slider 2 set 0.5')
  assert.equal(actionText(route([6, 0, 0], 12, 0, [2, 0, 0, 0, 0, 0])), 'Sequencer mode 2')
  const rgb = route([2, 0, 0], 24, 1, [0xff, 0xff, 0, 0, 0xff, 0xff])
  assert.equal(actionText(rgb), 'Color 1, RGB 1, 0, 1')
  assert.equal(triggerText(route([1, 7, 0], 9)), 'double click')
  assert.equal(triggerText(route([2, 4, 0], 6)), 'key bright')
  assert.equal(triggerText(route([5, 0, 0], 8)), 'turn')
})

test('inputs are named and their bindings found by type and slot', () => {
  assert.equal(inputName(1, 0), 'Board button')
  assert.equal(inputName(4, 2), 'Rotary 2')
  const cfg: DeviceControlsConfig = {
    inputs: null,
    placements: null,
    remotes: null,
    routes: { rows: [route([1, 0, 0], 9), route([3, 0, 1], 5), route([5, 0, 1], 8)], addresses: [] },
    problems: [],
    settings: {},
  }
  assert.equal(bindingsOf(cfg, 1, 0).length, 1)
  assert.equal(bindingsOf(cfg, 2, 1)[0]!.method.kind, 5) // analog inputs bind as source kind 3
  assert.equal(bindingsOf(cfg, 4, 1)[0]!.method.kind, 8) // rotaries as 5
  assert.equal(bindingsOf(cfg, 3, 1).length, 0)
})

test('Art-Net port address splits into net, subnet and universe', () => {
  assert.deepEqual(artNetParts(0x123), [1, 2, 3])
  assert.equal(artNetAddress(1, 2, 3), 0x123)
  assert.equal(artNetAddress(127, 15, 15), 0x7fff)
})
