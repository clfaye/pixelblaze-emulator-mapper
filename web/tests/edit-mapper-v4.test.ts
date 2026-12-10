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
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const docs = JSON.parse(readFileSync(join(here, '../src/app/referenceDocs.json'), 'utf8')) as {
  language: string
  mapper: string
}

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

test('the bundled Reference: every table-of-contents link has its heading', () => {
  for (const html of [docs.language, docs.mapper]) {
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]))
    const links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])
    assert.ok(links.length > 5)
    for (const l of links) assert.ok(ids.has(l), `#${l}`)
    assert.ok(
      [...ids].every((i) => i.startsWith('pbref-')),
      'ids are prefixed so they cannot clash with the app'
    )
  }
  assert.match(docs.language, /Pixelblaze looks for a few exported functions/)
  assert.match(docs.mapper, /Pixel Mapping System Overview/)
})
