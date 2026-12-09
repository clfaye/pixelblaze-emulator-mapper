// Firmware 4's sound helpers, derived from the sensor-board values the emulator already gets (the PC's sound):
// agc(), tempo(), beatConfidence() and the spectralFlux export var. The device's own algorithms aren't documented;
// these are simple stand-ins:
// - agc: a slow running normaliser. It follows the loudest energyAverage (falling back over about 5 s) and is the
//   number that brings that peak to AGC_TARGET, between 1/4 and 1000. 1 with no sound.
// - spectralFlux: per bin, how much the bin rose since the last frame (0 when it fell).
// - tempo: onsets are frames whose total flux stands well above the recent average (at most one per 0.2 s). The
//   gaps between the last few seconds' onsets, folded into 60..180 BPM, vote; the most common tempo wins, and
//   beatConfidence is the share of gaps that agree with it. 120 BPM with confidence 0 until there are 4 onsets.

import type { SoundSensors } from './emulator.ts'

const BINS = 32
const AGC_TARGET = 0.5
const AGC_FALL_S = 5
const ONSET_GAP_S = 0.2
const WINDOW_S = 8

export class SoundAnalysis {
  agc = 1
  tempo = 120
  confidence = 0
  flux = new Array<number>(BINS).fill(0)
  /** True on a frame with an onset (used to line the beat phasor up with the music when confident). */
  onset = false

  private peak = 0
  private prev: number[] | null = null
  private fluxMean = 0
  private fluxVar = 0
  private onsets: number[] = []
  private lastOnset = -Infinity

  reset(): void {
    this.agc = 1
    this.tempo = 120
    this.confidence = 0
    this.flux.fill(0)
    this.onset = false
    this.peak = 0
    this.prev = null
    this.fluxMean = this.fluxVar = 0
    this.onsets = []
    this.lastOnset = -Infinity
  }

  /** Once per frame: nowS is real time in seconds, dtS the frame's length. */
  update(s: SoundSensors | null, nowS: number, dtS: number): void {
    this.onset = false
    if (!s) {
      this.flux.fill(0)
      this.prev = null
      this.agc = 1
      return
    }
    const fd = s.frequencyData
    // agc
    const fall = dtS > 0 ? Math.exp(-dtS / AGC_FALL_S) : 1
    this.peak = Math.max(s.energyAverage, this.peak * fall)
    this.agc = this.peak > 0 ? Math.max(0.25, Math.min(1000, AGC_TARGET / this.peak)) : 1
    // spectral flux
    let total = 0
    for (let i = 0; i < BINS; i++) {
      const v = fd[i] ?? 0
      const d = this.prev ? v - (this.prev[i] ?? 0) : 0
      this.flux[i] = d > 0 ? d : 0
      total += this.flux[i]
    }
    this.prev = fd.slice(0, BINS)
    // onsets: total flux well above its running mean
    const sd = Math.sqrt(this.fluxVar)
    if (total > this.fluxMean + 1.5 * sd && total > 1e-4 && nowS - this.lastOnset >= ONSET_GAP_S) {
      this.onset = true
      this.lastOnset = nowS
      this.onsets.push(nowS)
    }
    const a = 0.1
    const diff = total - this.fluxMean
    this.fluxMean += a * diff
    this.fluxVar = (1 - a) * (this.fluxVar + a * diff * diff)
    while (this.onsets.length && this.onsets[0] < nowS - WINDOW_S) this.onsets.shift()
    this.estimateTempo()
  }

  private estimateTempo(): void {
    const t = this.onsets
    if (t.length < 4) {
      this.tempo = 120
      this.confidence = 0
      return
    }
    const bpms: number[] = []
    for (let i = 1; i < t.length; i++) {
      const gap = t[i] - t[i - 1]
      if (gap <= 0) continue
      let bpm = 60 / gap
      while (bpm < 60) bpm *= 2
      while (bpm > 180) bpm /= 2
      bpms.push(bpm)
    }
    let best = 120
    let votes = 0
    for (const c of bpms) {
      const v = bpms.filter((b) => Math.abs(b - c) <= c * 0.04).length
      if (v > votes) {
        votes = v
        best = c
      }
    }
    const agreeing = bpms.filter((b) => Math.abs(b - best) <= best * 0.04)
    this.tempo = agreeing.reduce((s, b) => s + b, 0) / agreeing.length
    this.confidence = bpms.length ? agreeing.length / bpms.length : 0
  }
}
