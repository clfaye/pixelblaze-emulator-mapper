// The built-in patterns bundled by packaging/bundle_builtin_patterns.py: the bundle matches the .js files,
// and every one runs on a 3D map and lights it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { PixelblazeEmulator } from '../src/engine/index.ts'
import type { SoundSensors } from '../src/engine/emulator.ts'

const here = dirname(fileURLToPath(import.meta.url))
const bundle = JSON.parse(readFileSync(join(here, '../src/app/builtinPatterns.json'), 'utf8')) as {
  patterns: { id: string; name: string; source: string; set?: string }[]
}
/** The original built-ins (the Input emulator's test patterns are tested in input-test-patterns.test.ts). */
const looks = bundle.patterns.filter((p) => !p.set)

// A test map: N points spread evenly over a unit sphere (golden-angle spiral), y up.
const N = 300
const MAP: number[][] = Array.from({ length: N }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / N
  const r = Math.sqrt(1 - y * y)
  const a = i * Math.PI * (3 - Math.sqrt(5))
  return [r * Math.cos(a), y, r * Math.sin(a)]
})

// Music-like sensor-board input for frame f: a beat in the bass every 8 frames over a quieter, changing spectrum.
function sound(f: number): SoundSensors {
  const frequencyData = Array.from({ length: 32 }, (_, i) =>
    i < 12 && f % 8 < 2 ? 0.3 : 0.02 + 0.02 * Math.sin(f * 0.7 + i)
  )
  return {
    frequencyData,
    energyAverage: frequencyData.reduce((a, b) => a + b) / 32,
    maxFrequencyMagnitude: Math.max(...frequencyData),
    maxFrequency: 200,
  }
}

function runOnMap(source: string, frames: number, withSound: boolean): Float32Array[] {
  const emu = new PixelblazeEmulator()
  emu.setPixelCount(N)
  emu.setMap(MAP)
  emu.load(source)
  const out: Float32Array[] = []
  for (let f = 0; f < frames; f++) {
    emu.sound = withSound ? sound(f) : null
    out.push(Float32Array.from(emu.renderFrame(50)))
  }
  return out
}

test('the bundled patterns are exactly the files in patterns/builtin', () => {
  const dir = join(here, '../../patterns/builtin')
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => f.slice(0, -3))
    .sort()
  assert.deepEqual(bundle.patterns.map((p) => p.id).sort(), files, 'run packaging/bundle_builtin_patterns.py')
  for (const p of bundle.patterns)
    assert.equal(
      p.source,
      readFileSync(join(dir, `${p.id}.js`), 'utf8'),
      `${p.id}: run packaging/bundle_builtin_patterns.py`
    )
})

test('every built-in pattern runs on a 3D map and lights it', () => {
  assert.equal(looks.length, 6)
  for (const p of looks) {
    const emu = new PixelblazeEmulator()
    emu.setPixelCount(N)
    emu.setMap(MAP)
    emu.load(p.source)
    let lit = 0
    for (let f = 0; f < 40; f++) {
      emu.sound = sound(f) // the sound-reactive ones are dark without it
      const c = emu.renderFrame(50)
      lit = 0
      for (const v of c) {
        assert.ok(Number.isFinite(v), `${p.id}: colour is not a number`)
        if (v > 0.01) lit++
      }
    }
    assert.ok(lit > 0, `${p.id}: every pixel is dark`)
    assert.ok(!/sphere/i.test(p.name), p.name)
  }
})

const source = (id: string) => bundle.patterns.find((p) => p.id === id)!.source
const total = (c: Float32Array) => c.reduce((a, b) => a + b, 0)

for (const id of ['lawsonSpectrum', 'lawsonScroll', 'lawsonEnergy']) {
  test(`${id} is dark without sound and follows the music with it`, () => {
    assert.equal(total(runOnMap(source(id), 20, false).at(-1)!), 0)
    const sums = runOnMap(source(id), 60, true).slice(20).map(total)
    assert.ok(Math.max(...sums) > 0, 'lit with sound')
    assert.ok(Math.max(...sums) - Math.min(...sums) > 1, 'changes with the beat')
  })

  test(`${id} runs at every Strip pixels setting`, () => {
    for (const v of [0, 0.5, 1]) {
      const emu = new PixelblazeEmulator()
      emu.setPixelCount(N)
      emu.setMap(MAP)
      emu.load(source(id))
      emu.callControl('sliderStripPixels', v)
      let sum = 0
      for (let f = 0; f < 30; f++) {
        emu.sound = sound(f)
        const c = emu.renderFrame(50)
        for (const x of c) assert.ok(Number.isFinite(x))
        sum = total(Float32Array.from(c))
      }
      assert.ok(sum > 0, `lit at slider ${v}`)
    }
  })
}
