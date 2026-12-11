// Firmware 4's Palettes tab: the palette list, its changes, the gradient bar, the stop editor's rules, SVG import,
// and the emulator cycling through the enabled palettes with the cycle interval and blend.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PixelblazeEmulator } from '../src/engine/index.ts'
import { BUILTIN_PALETTES, paletteSet, setPaletteSet } from '../src/engine/palettes.ts'
import {
  addUserPalette,
  cleanEmuPalettes,
  defaultEmuPalettes,
  deleteUserPalette,
  editorProblems,
  editorStops,
  enabledPalettes,
  fitName,
  gradientCss,
  moveUserPalette,
  normalHex,
  paletteEntries,
  parseSvgGradient,
  setBuiltinEnabled,
  stopsOf,
  toPaletteSet,
  updateUserPalette,
} from '../src/app/paletteList.ts'

const round3 = (a: ArrayLike<number>) => Array.from(a).map((v) => Math.round(v * 1000) / 1000)

function run4(src: string): PixelblazeEmulator {
  const emu = new PixelblazeEmulator({ numberMode: 'fw4' })
  emu.setPixelCount(1)
  emu.load(src)
  return emu
}

test('the list: built-ins first, then the user’s as 1000 + id, always enabled', () => {
  let list = defaultEmuPalettes()
  assert.equal(paletteEntries(list).length, 11)
  list = addUserPalette(list, 'Mine', [0, 1, 0, 0, 1, 0, 0, 1])
  list = addUserPalette(list, 'Two', [1, 0, 1, 0])
  list = setBuiltinEnabled(list, 3, false)
  const menu = enabledPalettes(list)
  assert.equal(menu.length, 12)
  assert.deepEqual(menu.slice(-2), [
    [1000, 'Mine'],
    [1001, 'Two'],
  ])
  assert.ok(!menu.some(([id]) => id === 3))
  list = moveUserPalette(list, 1, 0)
  assert.deepEqual(
    list.user.map((u) => u.name),
    ['Two', 'Mine']
  )
  list = updateUserPalette(list, 0, 'Renamed', [1, 1, 1, 1])
  assert.equal(list.user[1].name, 'Renamed')
  list = deleteUserPalette(list, 1)
  assert.deepEqual(
    list.user.map((u) => u.id),
    [0]
  )
  assert.equal(list.nextUserId, 2) // ids aren't reused
  assert.deepEqual(setBuiltinEnabled(list, 3, true).disabled, [])
})

test('saved lists are cleaned: bad parts get the defaults, times are clamped', () => {
  assert.deepEqual(cleanEmuPalettes(undefined), defaultEmuPalettes())
  const c = cleanEmuPalettes({
    disabled: [1, 'x'],
    user: [{ id: 4, name: 'a', stops: [0, 0, 0, 0] }, { id: 'bad' }],
    nextUserId: 0,
    timerS: 0.1,
    blendMs: 9000,
  })
  assert.deepEqual(c.disabled, [1])
  assert.equal(c.user.length, 1)
  assert.equal(c.nextUserId, 5)
  assert.equal(c.timerS, 0.5)
  assert.equal(c.blendMs, 5000)
})

test('the gradient bar is drawn like the device page’s', () => {
  assert.equal(
    gradientCss([0, 1, 0, 0, 1, 0, 0, 1]),
    'linear-gradient(to right, rgb(255 0 0) 0.00%, rgb(0 0 255) 100.00%)'
  )
  assert.equal(gradientCss([0.5, 0, 1, 0]), 'rgb(0 255 0)') // one stop: solid
  assert.match(gradientCss([0, 1, 1, 1, 0.5, 1, 1, 1]), /rgb\(0 0 0\) 50\.00%\)$/) // black after an early last stop
})

test('the stop editor: sorted stops, a single stop is solid, the device’s problems', () => {
  const rows = editorStops([0, 1, 0, 0, 1, 0, 0, 1])
  assert.deepEqual(rows, [
    { position: 0, hex: '#ff0000' },
    { position: 1, hex: '#0000ff' },
  ])
  assert.deepEqual(
    stopsOf([
      { position: 1, hex: '#fff' },
      { position: -0.5, hex: '000000' },
    ]),
    [0, 0, 0, 0, 1, 1, 1, 1]
  )
  assert.deepEqual(stopsOf([{ position: 0.2, hex: '#ff0000' }]), [1, 1, 0, 0])
  assert.deepEqual(editorProblems(' ', []), ['Enter a palette name', 'Add one or more stops'])
  assert.deepEqual(editorProblems('x', rows), [])
  assert.equal(normalHex('ABC'), '#aabbcc')
  assert.equal(normalHex('#12345'), null)
  assert.equal(fitName('Ä'.repeat(20)), 'Ä'.repeat(15)) // 31 bytes of UTF-8 at most
})

test('SVG gradients import like on the device (cpt-city style)', () => {
  const svg = `<svg><linearGradient id="g" data-name="es_ocean_breeze">
    <stop offset="0%" stop-color="#000"/>
    <stop offset="50%" style="stop-color:rgb(255, 0, 0);stop-opacity:1"/>
    <stop offset='1' stop-color='#0000ff' stop-opacity='0.5'/>
    <stop offset="x" stop-color="#fff"/>
  </linearGradient></svg>`
  const g = parseSvgGradient(svg, 'whatever.svg')
  assert.equal(g.name, 'es ocean breeze')
  assert.deepEqual(g.stops, [0, 0, 0, 0, 0.5, 1, 0, 0, 1, 0, 0, 1])
  assert.equal(
    parseSvgGradient('<linearGradient><stop offset="0" stop-color="#fff"/>', 'my-file_name.svg').name,
    'my file name'
  )
  assert.throws(() => parseSvgGradient('<svg></svg>', 'a.svg'), /No gradient found/)
  assert.throws(() => parseSvgGradient('<linearGradient></linearGradient>', 'a.svg'), /No usable color stops/)
  // More than 16 stops: resampled to 16 evenly spaced.
  const many = Array.from(
    { length: 40 },
    (_, i) => `<stop offset="${i / 39}" stop-color="#${i % 2 ? 'ffffff' : '000000'}"/>`
  )
  const r = parseSvgGradient(`<linearGradient>${many.join('')}</linearGradient>`, 'a.svg')
  assert.equal(r.stops.length, 64)
  assert.equal(r.stops[60], 1)
})

test('the emulator cycles through the enabled palettes with the cycle interval and blend', () => {
  const saved = { ...paletteSet }
  try {
    let list = defaultEmuPalettes()
    for (const p of BUILTIN_PALETTES) list = setBuiltinEnabled(list, p.id, false)
    list = setBuiltinEnabled(list, 10, true) // Rainbow
    list = addUserPalette(list, 'Green', [0, 0, 1, 0, 1, 0, 1, 0])
    setPaletteSet(toPaletteSet({ ...list, timerS: 2, blendMs: 1000 }))
    const emu = run4('export function render(i) { paint(0) }')
    emu.paletteOverride = -1
    assert.deepEqual(round3(emu.renderFrame(100)), [1, 0, 0]) // Rainbow at 0
    assert.deepEqual(round3(emu.renderFrame(1400)), [0.5, 0.5, 0]) // halfway into Green
    assert.deepEqual(round3(emu.renderFrame(600)), [0, 1, 0]) // Green, 2.1 s in
    // A user palette by its id; a switched-off built-in still works by id, like the device.
    const fixed = run4('export function render(i) { paint(0) }')
    fixed.paletteOverride = 1000
    assert.deepEqual(round3(fixed.renderFrame(1)), [0, 1, 0])
    fixed.paletteOverride = 1 // Ocean, switched off
    assert.deepEqual(round3(fixed.renderFrame(1)), [0.008, 0.251, 0.349])
    // setPaletteFrom and paletteCount see the enabled ones.
    const from = run4('export var n = paletteCount()\nsetPaletteFrom(1)\nexport function render(i) { paint(0) }')
    assert.equal(from.getVarRaw('n'), 2)
    assert.deepEqual(round3(from.renderFrame(1)), [0, 1, 0])
  } finally {
    setPaletteSet(saved)
  }
})

test('the palette preview knows when a pattern colours through paint() or hsv()', async () => {
  const { usesPalette } = await import('../src/app/paletteList.ts')
  assert.ok(usesPalette('export function render(i) { hsv(i / pixelCount, 1, 1) }'))
  assert.ok(usesPalette('export function render(i) { paint(wave(t1)) }'))
  assert.ok(!usesPalette('export function render(i) { rgb(1, 0, 0) } // hsv(0, 1, 1) in a comment'))
  assert.ok(!usesPalette('/* paint(x) */ export function render(i) { rgb(0, 1, 0) }'))
})
