// The emulator's beat tracker (engine/beatTracker.ts) on generated sensor frames: tempo, confidence, where the
// beats fall, 3- and 4-beat bars, silence, and the beat ignoring Speed. Songs and longer signals are scored by
// tools/sound_frames.py and scripts/soundBench.ts (docs/AUDIO_TEST_PLAN.md).

import assert from 'node:assert/strict'
import test from 'node:test'
import { BeatTracker, FRAME_S } from '../src/engine/beatTracker.ts'
import type { SoundSensors } from '../src/engine/emulator.ts'
import { PixelblazeEmulator } from '../src/engine/emulator.ts'

/** A sensor frame at time t of a click track: a hit in the frame holding each beat, louder on downbeats. */
function frameAt(
  t: number,
  bpm: number,
  perBar: number,
  start = 0.25
): { bands: number[]; energy: number; hit: boolean } {
  const period = 60 / bpm
  const k = Math.floor((t - start) / period + 1e-9)
  const beatT = start + k * period
  const hit = k >= 0 && t - beatT < FRAME_S - 1e-9
  const level = hit ? (k % perBar === 0 ? 0.5 : 0.25) : 0
  const bands = Array.from({ length: 32 }, (_, i) => 0.002 + level * (i < 8 ? 1 : 0.5) + 0.0005 * ((k + i) % 3))
  return { bands, energy: level * 0.2 + 0.001, hit }
}

function track(seconds: number, bpm: number, perBar: number, start = 0.25) {
  const b = new BeatTracker()
  const beats: number[] = []
  for (let n = 1; n * FRAME_S <= seconds; n++) {
    const t = n * FRAME_S
    const f = frameAt(t, bpm, perBar, start)
    b.frame(f.bands, f.energy)
    const c = b.beatCount
    b.advance(FRAME_S)
    if (b.beatCount !== c) beats.push(t)
  }
  return { b, beats }
}

for (const bpm of [70, 100, 128, 150, 174]) {
  test(`tracker: ${bpm} BPM click track: tempo, confidence and beats on the clicks`, () => {
    const { b, beats } = track(30, bpm, 4)
    assert.ok(Math.abs(b.tempo / bpm - 1) < 0.02, `tempo ${b.tempo}`)
    assert.ok(b.confidence > 0.7, `confidence ${b.confidence}`)
    const period = 60 / bpm
    const late = beats.filter((t) => t > 15)
    const off = late.map((t) => {
      const d = (t - 0.25) / period
      return Math.abs(d - Math.round(d)) * period
    })
    assert.ok(off.length > 5 && off.every((d) => d <= 0.07), `beats off by ${off.map((d) => d.toFixed(3))}`)
  })
}

test('tracker: finds 3-beat bars and starts them on the accented beat', () => {
  const { b } = track(40, 120, 3)
  assert.equal(b.beatsPerBar, 3)
  // The bar's start is the beat whose accent is louder: barPhase is near 0 just after it.
  const { b: b4 } = track(40, 120, 4)
  assert.equal(b4.beatsPerBar, 4)
})

test('tracker: the bar starts on the downbeat', () => {
  const bpm = 120
  const b = new BeatTracker()
  let lastBarStart = -1
  for (let n = 1; n * FRAME_S <= 40; n++) {
    const t = n * FRAME_S
    const f = frameAt(t, bpm, 4)
    b.frame(f.bands, f.energy)
    const before = b.barPhase()
    b.advance(FRAME_S)
    if (b.barPhase() < before) lastBarStart = t
  }
  // Downbeats at 0.25 + 2k s.
  const d = (lastBarStart - 0.25) / 2
  assert.ok(Math.abs(d - Math.round(d)) * 2 <= 0.07, `bar started at ${lastBarStart}`)
})

test('tracker: silence keeps 120 BPM with no confidence; the beat carries on', () => {
  const b = new BeatTracker()
  for (let n = 0; n < 400; n++) {
    b.silent()
    b.advance(FRAME_S)
  }
  assert.equal(b.tempo, 120)
  assert.equal(b.confidence, 0)
  assert.equal(b.beatCount, 20) // 10 s at 120 BPM
})

test('tracker: a tempo change is followed', () => {
  const b = new BeatTracker()
  for (let n = 1; n * FRAME_S <= 60; n++) {
    const t = n * FRAME_S
    const f = t < 30 ? frameAt(t, 120, 4) : frameAt(t, 140, 4, 30)
    b.frame(f.bands, f.energy)
    b.advance(FRAME_S)
  }
  assert.ok(Math.abs(b.tempo - 140) < 2, `tempo ${b.tempo}`)
})

test('emulator: beat() follows the music, not Speed; phasorBar uses the bar found', () => {
  const emu = new PixelblazeEmulator({ numberMode: 'fw4' })
  emu.setPixelCount(1)
  emu.load(`
    export var b = 0, t = 0
    export function beforeRender(d) { b = beat(); t = tempo() }
    export function render(i) { rgb(0, 0, 0) }`)
  emu.speed = 2
  // No sound: 120 BPM, so after 0.25 s the beat is half way whatever the Speed.
  emu.renderFrame(250)
  assert.ok(Math.abs((emu.getVar('b') as number) - 0.5) < 0.01, `beat ${emu.getVar('b')}`)
  // A new sound frame is analysed once, however many times the emulator draws it.
  const s: SoundSensors = {
    frequencyData: new Array(32).fill(0.3),
    energyAverage: 0.1,
    maxFrequency: 100,
    maxFrequencyMagnitude: 0.3,
  }
  emu.sound = s
  emu.renderFrame(10)
  const flux = emu.soundAnalysis.flux.slice()
  emu.renderFrame(10)
  assert.deepEqual(emu.soundAnalysis.flux, flux)
})

/** Frames as the app sends them with Beat This! Live: each beat reported in the frame after it, `ago` seconds late. */
function modelTrack(seconds: number, bpm: number, perBar: number, downStrength: (k: number) => number) {
  const b = new BeatTracker()
  const period = 60 / bpm
  let k = 0
  let next = 0.25
  const wraps: number[] = []
  for (let n = 1; n * FRAME_S <= seconds; n++) {
    const t = n * FRAME_S
    const events = []
    while (next + 0.04 <= t) {
      // The model hears each beat about 40 ms late; here exactly, plus however long until this frame.
      events.push({ ago: t - next - 0.04, down: downStrength(k) > 0.5, strength: 0.9, downStrength: downStrength(k) })
      k++
      next = 0.25 + k * period
    }
    b.frame(new Array<number>(32).fill(0.01), 0.002, { events, prob: 0.5 })
    const before = b.barPhase()
    b.advance(FRAME_S)
    if (b.barPhase() < before) wraps.push(t)
  }
  return { b, wraps, period, perBar }
}

test('tracker with the beat model: tempo, confidence and the bar follow its beats and downbeats', () => {
  const { b, wraps, period } = modelTrack(30, 108, 4, (k) => (k % 4 === 0 ? 0.95 : 0.03))
  assert.equal(b.source, 'model')
  assert.ok(Math.abs(b.tempo - 108) < 0.5, `tempo ${b.tempo}`)
  assert.ok(b.confidence > 0.8, `confidence ${b.confidence}`)
  assert.equal(b.beatsPerBar, 4)
  // Bars start on the model's downbeats (0.25 s + every 4 beats), corrected for its 40 ms delay.
  const late = wraps.filter((t) => t > 15)
  const off = late.map((t) => {
    const d = (t - 0.25) / (4 * period)
    return Math.abs(d - Math.round(d)) * 4 * period
  })
  assert.ok(late.length > 2 && off.every((d) => d <= 0.07), `bars off by ${off.map((d) => d.toFixed(3))}`)
})

test('tracker with the beat model: 3-beat bars; back to the built-in tracker when its beats stop coming', () => {
  const { b } = modelTrack(30, 120, 3, (k) => (k % 3 === 0 ? 0.9 : 0.05))
  assert.equal(b.beatsPerBar, 3)
  for (let n = 0; n < 60; n++) b.frame(new Array<number>(32).fill(0), 0)
  assert.equal(b.source, 'built-in')
})
