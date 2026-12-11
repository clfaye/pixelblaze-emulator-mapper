// Firmware 4's sound helpers, derived from the sensor-board values the emulator gets (the PC's sound): agc(),
// tempo(), beatConfidence(), beat() / phasorBeat(), phasorBar() and the spectralFlux export var. The device's own
// algorithms are closed; these follow firmware 4's documentation and published methods (beatTracker.ts), so patterns
// behave alike but the numbers won't match a real Pixelblaze exactly.
// - agc: follows the loudest energyAverage (falling back over about 5 s) and is the number that brings that peak to
//   AGC_TARGET, between 1/4 and 1000. 1 with no sound.
// - spectralFlux: per band, how much the band rose since the last sound frame (0 when it fell), times agc, so it
//   reads alike for loud and quiet music.
// - tempo, confidence, beat and bars: beatTracker.ts.
// The emulator renders faster than sound frames arrive (~40 a second): a frame is analysed once, when it is new.

import { BeatTracker } from './beatTracker.ts'
import type { SoundSensors } from './emulator.ts'

const BINS = 32
const AGC_TARGET = 0.5
const AGC_FALL_S = 5

export class SoundAnalysis {
  agc = 1
  flux = new Array<number>(BINS).fill(0)
  readonly beats = new BeatTracker()

  private peak = 0
  private prev: number[] | null = null
  private last: SoundSensors | null = null
  private lastAt = -Infinity

  get tempo(): number {
    return this.beats.tempo
  }
  get confidence(): number {
    return this.beats.confidence
  }
  get beatPhase(): number {
    return this.beats.beatPhase
  }
  get beatCount(): number {
    return this.beats.beatCount
  }
  get beatsPerBar(): number {
    return this.beats.beatsPerBar
  }

  reset(): void {
    this.agc = 1
    this.flux.fill(0)
    this.peak = 0
    this.prev = null
    this.last = null
    this.lastAt = -Infinity
    this.beats.reset()
  }

  /** Once per rendered frame: nowS is real time in seconds, dtS the frame's length. */
  update(s: SoundSensors | null, nowS: number, dtS: number): void {
    if (!s) {
      this.flux.fill(0)
      this.prev = null
      this.agc = 1
      // No sensor board: the tracker still hears silence at the board's frame rate, so confidence fades.
      while (nowS - this.lastAt >= 0.025) {
        this.lastAt = this.lastAt === -Infinity ? nowS : this.lastAt + 0.025
        this.beats.silent()
      }
      return
    }
    if (s === this.last) return
    this.last = s
    this.lastAt = nowS
    const fd = s.frequencyData
    // agc
    const fall = dtS > 0 ? Math.exp(-dtS / AGC_FALL_S) : 1
    this.peak = Math.max(s.energyAverage, this.peak * fall)
    this.agc = this.peak > 0 ? Math.max(0.25, Math.min(1000, AGC_TARGET / this.peak)) : 1
    // spectral flux
    for (let i = 0; i < BINS; i++) {
      const v = fd[i] ?? 0
      const d = this.prev ? v - (this.prev[i] ?? 0) : 0
      this.flux[i] = d > 0 ? d * this.agc : 0
    }
    this.prev = fd.slice(0, BINS)
    this.beats.frame(fd, s.energyAverage, s.beat)
  }

  /** Move the beat on by dtS seconds (once per rendered frame, after update()). */
  advanceBeat(dtS: number): void {
    this.beats.advance(dtS)
  }

  /** phasorBar(): where the current bar is, 0..1. */
  barPhase(): number {
    return this.beats.barPhase()
  }
}
