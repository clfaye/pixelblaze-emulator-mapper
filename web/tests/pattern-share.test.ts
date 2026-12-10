import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SHARE_ORIGIN, SHARE_PAGE, isShareAck, shareMessage, sharePayload } from '../src/app/shareData.ts'

test('the payload is what firmware 4 sends: name, id, sources.main, base64 preview, controls', () => {
  const p = sharePayload({
    name: 'Rainbow',
    id: 'abc',
    source: 'export function render(i) { hsv(0, 1, 1) }',
    preview: 'data:image/jpeg;base64,AAAABBBB',
    controls: { sliderSpeed: [0.25], hsvPickerColor: [0.1, 1, 0.5], toggleOn: 1 },
  })
  assert.deepEqual(p, {
    name: 'Rainbow',
    id: 'abc',
    sources: { main: 'export function render(i) { hsv(0, 1, 1) }' },
    preview: 'AAAABBBB',
    controls: { sliderSpeed: 0.25, hsvPickerColor: [0.1, 1, 0.5], toggleOn: 1 },
  })
  assert.deepEqual(shareMessage(p), { source: 'pixelblaze-pattern-api', type: 'SHARE_PATTERN', pattern: p })
})

test('no preview or controls: empty ones', () => {
  const p = sharePayload({ name: 'x', id: '1', source: 'y', preview: 'data:image/png;base64,QQ==' })
  assert.equal(p.preview, '')
  assert.deepEqual(p.controls, {})
})

test('only the library itself can acknowledge', () => {
  const ack = { source: 'pixelblaze-pattern-api', type: 'SHARE_ACK' }
  assert.ok(isShareAck(SHARE_ORIGIN, ack))
  assert.ok(!isShareAck('https://example.com', ack))
  assert.ok(!isShareAck(SHARE_ORIGIN, { ...ack, type: 'TRY_PATTERN' }))
  assert.ok(!isShareAck(SHARE_ORIGIN, null))
})

test('the browser fallback page carries no pattern data', () => {
  assert.equal(SHARE_PAGE, 'https://patterns.electromage.com/share')
})
