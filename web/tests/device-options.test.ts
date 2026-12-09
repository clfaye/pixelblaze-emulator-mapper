import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LED_TYPES, dataSpeeds, defaultSpeed, ledTypes, wifiProblem } from '../src/app/deviceOptions.ts'

test('every LED type the device accepts is offered, with its data speeds', () => {
  const byValue = (a: number, b: number): number => a - b
  assert.deepEqual(LED_TYPES.map(([v]) => Number(v)).sort(byValue), [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11])
  assert.deepEqual(
    ledTypes(false)
      .map(([v]) => Number(v))
      .sort(byValue),
    [0, 1, 2, 3, 5, 6, 7, 8, 9]
  ) // 10 and 11 came with firmware 4
  assert.equal(dataSpeeds(5).length, 1) // 3.x: the expander runs at 2 MHz
  assert.equal(dataSpeeds(5, true).length, 4) // firmware 4: up to 5 Mbps with a v4 expander
  assert.equal(defaultSpeed(11), 8000000) // the v4 expander over SPI
  assert.equal(defaultSpeed(1), 2000000) // clocked LEDs default to 2 MHz
  assert.equal(dataSpeeds(1).length, 10)
  assert.equal(defaultSpeed(2), 3500000) // WS2812-style: one fixed timing
  assert.equal(defaultSpeed(5), 2000000) // output expander
  assert.equal(defaultSpeed(0), undefined)
})

test('the WiFi form is checked like the device checks it', () => {
  assert.equal(wifiProblem('AP', 'Wilderness', ''), '')
  assert.equal(wifiProblem('AP', 'Wilderness', '12345678'), '')
  assert.match(wifiProblem('AP', '', ''), /1 to 32/)
  assert.match(wifiProblem('AP', 'x'.repeat(33), ''), /1 to 32/)
  assert.match(wifiProblem('CLIENT', 'Home', 'short'), /8 to 63/)
  assert.match(wifiProblem('CLIENT', 'Home', 'x'.repeat(64)), /8 to 63/)
  assert.equal(wifiProblem('SETUP', '', ''), '')
})
