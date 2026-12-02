import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEpe, readPatternFile } from '../src/app/patternFiles.ts'
import { PixelblazeEmulator } from '../src/engine/index.ts'

const CODE = 'export function render(index) { hsv(index / pixelCount, 1, 1) }'

test('an .epe export gives its name, code and preview', () => {
  const p = parseEpe(
    JSON.stringify({ name: '  Rainbow  ', id: 'abc', sources: { main: CODE }, preview: 'A'.repeat(40) })
  )
  assert.equal(p.name, 'Rainbow')
  assert.equal(p.source, CODE)
  assert.equal(p.preview, 'data:image/jpeg;base64,' + 'A'.repeat(40))
})

test('an .epe without a name is named after the file, and a bad preview is ignored', () => {
  const p = parseEpe(JSON.stringify({ sources: { main: CODE }, preview: '<script>' }), 'Fire Swirl.epe')
  assert.equal(p.name, 'Fire Swirl')
  assert.equal(p.preview, undefined)
})

test('files that are not .epe exports are explained', () => {
  assert.throws(() => parseEpe('not json', 'x.epe'), /isn't JSON/)
  assert.throws(() => parseEpe(JSON.stringify({ name: 'x' }), 'x.epe'), /no pattern code/)
  assert.throws(() => parseEpe(JSON.stringify({ sources: { main: 42 } }), 'x.epe'), /no pattern code/)
})

test('readPatternFile unpacks .epe and keeps .js as source', async () => {
  const epe = new File([JSON.stringify({ name: 'From export', sources: { main: CODE } })], 'export.epe')
  assert.deepEqual(await readPatternFile(epe), { name: 'From export', source: CODE, preview: undefined })
  const js = new File([CODE], 'plain pattern.js')
  assert.deepEqual(await readPatternFile(js), { name: 'plain pattern', source: CODE })
})

test('an imported pattern runs in the emulator', () => {
  const emu = new PixelblazeEmulator()
  emu.setPixelCount(10)
  emu.load(parseEpe(JSON.stringify({ name: 'r', sources: { main: CODE } })).source)
  assert.ok(emu.renderFrame(16).some((v) => v > 0))
})
