import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { DeviceInfo } from '../src/app/bridge.ts'
import { whatWorks } from '../src/app/firmwareText.ts'

const dev = (firmware: string, level: DeviceInfo['level'], supported = false): DeviceInfo =>
  ({ address: '10.0.0.5', name: 'PB', pixelCount: 1, firmware, supported, level }) as DeviceInfo

test('firmware 4 is named as newer than the app knows, not as too old', () => {
  const text = whatWorks(dev('4.0', 'newer'))
  assert.match(text, /newer than this app knows/)
  assert.match(text, /http:\/\/10\.0\.0\.5/)
  assert.doesNotMatch(text, /needs firmware/)
})

test('each firmware level gets its own line', () => {
  assert.equal(whatWorks(dev('3.70', 'full', true)), '')
  assert.match(whatWorks(dev('2.23', 'basic')), /need firmware 3\.5/)
  assert.match(whatWorks(dev('1.8', 'none')), /needs firmware 2\.0/)
})
