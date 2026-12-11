import { test } from 'node:test'
import assert from 'node:assert/strict'

import { agoText, pruneDrafts, restoreCandidate, type Draft } from '../src/app/editHistoryText.ts'
import { parseMap } from '../src/app/layouts.ts'
import {
  LAYOUT_EXAMPLE,
  coordinatesExample,
  parseCoordinates,
  parseLayout,
  tableMapPoints,
  tableStatus,
} from '../src/app/mapTables.ts'

test('Layout: each LED index sits at its column and row', () => {
  const t = parseLayout('0\t1\n\t2')
  assert.deepEqual(tableMapPoints(t), [
    [0, 0],
    [1, 0],
    [1, 1],
  ])
  assert.deepEqual(tableStatus(t), { tone: 'success', text: '3 pixels mapped and live.' })
})

test('Layout: the device example is a whole 110-LED map', () => {
  const t = parseLayout(LAYOUT_EXAMPLE)
  assert.equal(t.gaps.length, 0)
  assert.equal(tableMapPoints(t)?.length, 110)
  assert.deepEqual(t.points[7], [9, 0]) // a blank cell before it in the top row
  assert.deepEqual(t.points[98], [1, 6])
})

test('missing indices stop the map; duplicates warn and the last wins', () => {
  const gap = parseLayout('0\t2')
  assert.equal(tableMapPoints(gap), null)
  assert.deepEqual(tableStatus(gap), { tone: 'error', text: 'Map not applied. Missing index: 1.' })
  const dup = parseLayout('0\t1\t1')
  assert.deepEqual(dup.points[1], [2, 0])
  assert.equal(tableStatus(dup).tone, 'warning')
  assert.match(tableStatus(dup).text, /^2 pixels mapped and live\. Duplicate index: 1 \(last one pasted wins\)\.$/)
  assert.deepEqual(tableStatus(parseLayout('')), {
    tone: 'muted',
    text: 'Paste tab-separated data below, or load the example.',
  })
})

test('Coordinates: index, x, y rows; a header is skipped; z makes it 3D', () => {
  const t = parseCoordinates('i\tx\ty\n1\t2.5\t3\n0\t-1\t0')
  assert.deepEqual(tableMapPoints(t), [
    [-1, 0],
    [2.5, 3],
  ])
  const z = parseCoordinates('0\t0\t0\t5\n1\t1\t1')
  assert.deepEqual(tableMapPoints(z), [
    [0, 0, 5],
    [1, 1, 0],
  ])
  // The coordinates example is the layout example written as rows.
  assert.deepEqual(tableMapPoints(parseCoordinates(coordinatesExample())), tableMapPoints(parseLayout(LAYOUT_EXAMPLE)))
})

test('map functions run like on the device: undeclared names are allowed', () => {
  const ring = `function (pixelCount) {
  var map = [];
  for (i = 0; i < pixelCount; i++) {
    c = i / pixelCount * Math.PI * 2
    map.push([Math.cos(c), Math.sin(c)])
  }
  return map
}`
  assert.equal(parseMap(ring, 12).length, 12)
})

test('autosave history: how long ago, in words', () => {
  const now = 1_000_000_000_000
  assert.equal(agoText(now - 5_000, now), 'just now')
  assert.equal(agoText(now - 60_000, now), 'a minute ago')
  assert.equal(agoText(now - 5 * 60_000, now), '5 minutes ago')
  assert.equal(agoText(now - 3_600_000, now), 'an hour ago')
  assert.equal(agoText(now - 10 * 86_400_000, now), '10 days ago')
  assert.equal(agoText(now - 90 * 86_400_000, now), '3 months ago')
  assert.equal(agoText(now - 800 * 86_400_000, now), '2 years ago')
})

test('autosave history: the draft offered back', () => {
  const d = (id: string, at: number, extra: Partial<Draft> = {}): Draft => ({
    id,
    name: id,
    source: `// ${id}`,
    patternId: null,
    at,
    saved: false,
    ...extra,
  })
  const saved = new Map([['p1', '// c']])
  const drafts = [d('a', 1), d('b', 2, { saved: true }), d('c', 3, { patternId: 'p1' }), d('e', 4, { dismissed: true })]
  // c's code is what its pattern has saved, b was saved, e dismissed: a is offered.
  assert.equal(restoreCandidate(drafts, '', null, (id) => saved.get(id))?.id, 'a')
  // Not the one open now, nor one with the editor's own code.
  assert.equal(
    restoreCandidate(drafts, '', 'a', (id) => saved.get(id)),
    null
  )
  assert.equal(
    restoreCandidate([d('x', 1)], '// x', null, () => undefined),
    null
  )
  assert.deepEqual(
    pruneDrafts([d('a', 1), d('b', 3), d('c', 2)], 2).map((x) => x.id),
    ['b', 'c']
  )
})

test('Reference links to ElectroMage’s documentation, the fitting firmware first, and the Pixelblaze’s own page', async () => {
  const { referenceLinks } = await import('../src/app/referenceLinks.ts')
  const fw4 = referenceLinks('language', { fw4: true, device: null })
  assert.deepEqual(
    fw4.links.map((l) => l.href),
    ['https://electromage.com/docs/language-reference', 'https://electromage.com/docs/language-reference-v3']
  )
  const fw3 = referenceLinks('language', { fw4: false, device: { name: 'PB', address: '10.0.0.2' } })
  assert.deepEqual(
    fw3.links.map((l) => l.href),
    [
      'https://electromage.com/docs/language-reference-v3',
      'https://electromage.com/docs/language-reference',
      'http://10.0.0.2/',
    ]
  )
  const map = referenceLinks('mapper', { fw4: true, device: null })
  assert.equal(map.title, 'Pixel Mapper Reference')
  assert.deepEqual(
    map.links.map((l) => l.href),
    ['https://electromage.com/docs/intro-to-mapping']
  )
})

test("New Pattern puts firmware 4's example in the editor, which history doesn't keep", async () => {
  const { NEW_PATTERN_SOURCE, isStarterSource } = await import('../src/app/editHistoryText.ts')
  assert.match(NEW_PATTERN_SOURCE, /^export function beforeRender\(delta\) \{\n {2}t1 = time\(\.1\)\n\}/)
  assert.ok(NEW_PATTERN_SOURCE.endsWith('  hsv(h, s, v)\n}'))
  assert.ok(isStarterSource(NEW_PATTERN_SOURCE))
  assert.ok(!isStarterSource(NEW_PATTERN_SOURCE + '\n'))
  assert.ok(!isStarterSource(''))
})

test('Preview settings: the unlit level for points the colour frame does not reach', async () => {
  const { framePointRgb, PREVIEW_DEFAULTS } = await import('../src/app/mapPreview.ts')
  assert.equal(PREVIEW_DEFAULTS.unlit, 64) // firmware 4's default
  const frame = new Float32Array([1, 0, 0.5, 0, 1, 0]) // two pixels; the map has more points
  assert.deepEqual(framePointRgb(frame, 0, 64), [255, 0, 186]) // gamma 1/2.2 on the frame's colours
  assert.deepEqual(framePointRgb(frame, 1, 64), [0, 255, 0])
  assert.deepEqual(framePointRgb(frame, 2, 64), [64, 64, 64]) // past the strip: the unlit level, as is
  assert.deepEqual(framePointRgb(frame, 9, 0), [0, 0, 0])
  assert.deepEqual(framePointRgb(frame, 9, 300), [255, 255, 255])
})

test('Preview settings: Spin X period times the nod, Spin Z period the turn', async () => {
  const { spinAngles, PREVIEW_DEFAULTS } = await import('../src/app/mapPreview.ts')
  assert.equal(PREVIEW_DEFAULTS.spinXPeriodMs, 20000) // firmware 4's defaults
  assert.equal(PREVIEW_DEFAULTS.spinZPeriodMs, 25000)
  const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
  const [yaw0, pitch0] = spinAngles(0, 25000, 20000)
  close(yaw0, 0)
  close(pitch0, 0.3)
  // A quarter of the Spin X period: the nod at its top; a quarter turn needs a quarter of Spin Z.
  close(spinAngles(5000, 25000, 20000)[1], 0.3 + 1 / 6)
  close(spinAngles(2500, 10000, 4000)[0], Math.PI / 2)
  close(spinAngles(1000, 10000, 4000)[1], 0.3 + 1 / 6)
  // Back where it started after a whole period.
  close(spinAngles(4000, 10000, 4000)[1], 0.3)
})
