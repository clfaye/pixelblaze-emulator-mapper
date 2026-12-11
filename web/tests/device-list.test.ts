import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { DeviceInfo } from '../src/app/bridge.ts'
import { type KnownDevices, deviceRows, shortError } from '../src/app/deviceList.ts'

const dev = (address: string, name: string, firmware = '3.70', more: Partial<DeviceInfo> = {}): DeviceInfo => ({
  address,
  name,
  pixelCount: 100,
  firmware,
  activeProgramId: null,
  activeProgramName: null,
  supported: !firmware.startsWith('2.'),
  level: firmware.startsWith('2.') ? 'basic' : 'full',
  chipId: '',
  mapFit: 'fill',
  ...more,
})

const known = (k: Partial<KnownDevices>): KnownDevices => ({
  connected: null,
  connectedError: '',
  found: [],
  seen: [],
  remembered: '',
  searched: false,
  ...k,
})

test('one list: the connected one first, then the search results by name, then the last used', () => {
  const a = dev('192.0.2.20', 'Alpha')
  const z = dev('192.0.2.10', 'Zulu', '3.70', { activeProgramName: 'Rainbow' })
  const rows = deviceRows(known({ connected: z, found: [a, z], remembered: '192.0.2.99' }))
  assert.deepEqual(
    rows.map((r) => [r.name, r.address, r.connected]),
    [
      ['Zulu', '192.0.2.10', true],
      ['Alpha', '192.0.2.20', false],
      ['Pixelblaze', '192.0.2.99', false],
    ]
  )
  assert.equal(rows[0]!.detail, 'firmware 3.70, playing Rainbow')
  assert.ok(rows.every((r) => r.usable))
  assert.equal(rows[2]!.detail, 'last used')
})

test('the detail says what works and what is wrong, in plain words', () => {
  const old = dev('192.0.2.125', 'Desk', '2.29')
  const gone = dev('192.0.2.5', 'Pixelblaze', '?', {
    supported: false,
    level: 'none',
    error: "Couldn't reach a Pixelblaze at 192.0.2.5 (timed out).",
  })
  const ancient = dev('192.0.2.6', 'Old', '1.8', { supported: false, level: 'none' })
  const rows = deviceRows(known({ found: [old, gone, ancient], remembered: '192.0.2.125', searched: true }))
  const by = Object.fromEntries(rows.map((r) => [r.address, r]))
  assert.equal(by['192.0.2.125']!.detail, 'firmware 2.29 (last used)')
  assert.match(by['192.0.2.125']!.title, /need firmware 3\.5/)
  assert.equal(by['192.0.2.5']!.detail, "couldn't reach it: timed out")
  assert.equal(by['192.0.2.5']!.usable, false)
  assert.equal(by['192.0.2.6']!.detail, "firmware 1.8: can't connect")
  assert.equal(by['192.0.2.6']!.usable, false)
  assert.equal(rows.length, 3) // the remembered one is the found one, not listed twice
})

test('one used earlier stays listed after switching away; a fallback address is warned about', () => {
  const rows = deviceRows(
    known({ seen: [dev('192.0.2.30', 'Earlier')], found: [dev('169.254.3.4', 'Lost')], searched: true })
  )
  assert.deepEqual(
    rows.map((r) => r.name),
    ['Earlier', 'Lost']
  )
  assert.match(rows[1]!.warn, /no address from the router/)
  assert.equal(rows[0]!.warn, '')
})

test('a failed check of the connected one shows on its row', () => {
  const c = dev('192.0.2.10', 'Yard')
  const [r] = deviceRows(
    known({ connected: c, connectedError: "The Pixelblaze at 192.0.2.10 didn't answer (timed out)." })
  )
  assert.equal(r!.detail, 'firmware 3.70. Last check failed: timed out')
  assert.equal(r!.problem, true)
  assert.equal(r!.usable, true)
})

test('the remembered address the search did not find says so', () => {
  const [r] = deviceRows(known({ remembered: '10.0.0.9', searched: true }))
  assert.match(r!.detail, /didn.t find it/)
  assert.equal(shortError('no parentheses here.'), 'no parentheses here')
})
