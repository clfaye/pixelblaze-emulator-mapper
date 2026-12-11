// The emulator's beat tracker for firmware 4's tempo(), beatConfidence(), beat() / phasorBeat() and phasorBar().
//
// Two sources of beats:
// - Beat This! Live (CPJKU), a neural beat tracker the app runs on the PC's sound (src/pbmapper/beats): each sound
//   frame then carries the beats and downbeats it found (`BeatInfo`). Tempo comes from the gaps between its beats,
//   confidence from how regular and how sure they are, the bar from its downbeats, and the beat clock is nudged to
//   its beats. This is the normal source.
// - The built-in tracker below, used when frames carry no beats (no PyTorch, the model still loading, the tests).
// The device's own tracker is closed (ElectroMage describes a small neural network); this one follows the published
// real-time approach of BTrack (Stark, Davies, Plumbley) on the sensor board's 32 bands, so it gives similar answers
// but not the same numbers. Tested against generated signals and songs with tools/sound_frames.py and
// scripts/soundBench.ts (see docs/AUDIO_TEST_PLAN.md).
//
// It works once per sound frame (the board's ~40 frames a second; each frame is a fixed slice of audio):
// - onset strength: per band, how much the log-compressed level rose since the last frame, summed (log makes loud
//   and quiet music alike);
// - tempo, every quarter second: the onset strength of the last 8 s is autocorrelated and each tempo from 60 to
//   180 BPM is scored by how well it repeats at 1-4 beats, weighted gently towards 120; a new tempo is taken only
//   after it has won for a second, and a nearby one is eased towards;
// - confidence: how far the best tempo's score stands above the typical one (0 in silence);
// - beat: a clock running at the tempo whose speed is nudged (at most 25%) towards where the onsets of the last few
//   seconds line up best with a pulse at that tempo, so it never jumps or runs backwards and carries on through
//   breaks;
// - bars: each beat's accent (the strongest onset near it) is kept; a 3- or 4-beat bar wins once one beat position
//   clearly stands out for several bars, and phasorBar() then starts at that beat. 4 beats until then.

export const FRAME_S = 0.025 // one sensor frame: 25 ms of audio (the app's live sound and the test bench)
const FPS = 1 / FRAME_S
const HISTORY = 8 * FPS // onset strength kept for tempo and phase
const MIN_BPM = 60
const MAX_BPM = 180
const BPM_STEP = 0.5
const TEMPO_EVERY = 10 // frames (a quarter second)
const PRIOR_OCTAVES = 0.9 // width of the gentle pull towards 120 BPM, in octaves
const SWITCH_FRAMES = 4 // tempo updates a new tempo must win before it is taken
const NUDGE_GAIN = 0.6 // speed change per beat of phase error
const NUDGE_MAX = 0.25
const LATENCY_FRAMES = 1 // an onset shows in the frame after it starts, on average
const ACCENTS = 32 // beats of accent history for the bar (up to 16 s of it is kept)
const BAR_CONTRAST = 1.3

/** A beat Beat This! Live found: how long before this frame it fell, whether it's a downbeat, and how sure. */
export interface BeatEvent {
  ago: number
  down: boolean
  strength: number
  downStrength: number
}
/** What the app's beat model says with a sound frame. */
export interface BeatInfo {
  events: BeatEvent[]
  prob: number // its beat probability for the newest sound, 0..1
}

const MODEL_TIMEOUT_S = 1 // frames without beat info for this long: back to the built-in tracker
const MODEL_BEATS = 16 // model beats kept for tempo, confidence and the bar
// The model's beats arrive this much after the true beat (its output, the spectrogram and resampling; measured on
// the bench's click and drum tracks: median 42 ms, middle half 34-49 ms). The clock is lined up with the true beat.
const MODEL_LATE_S = 0.04

export class BeatTracker {
  tempo = 120
  confidence = 0
  beatPhase = 0
  beatCount = 0
  beatsPerBar = 4
  /** The beat count (mod beatsPerBar) on which bars start. */
  barStart = 0

  private odf: number[] = []
  private accent: number[] = [] // how strongly each frame hits: the rise in loudness and bass (for the bar)
  private prevBass = 0
  private prevEnergy = 0
  private prevLog: Float64Array | null = null
  private frames = 0
  private candidate = 0
  private candidateWins = 0
  private rawConfidence = 0
  private target: number | null = null // the phase the onsets say it is now, 0..1
  private beatFrames: { count: number; frame: number }[] = []
  private barVotes = 0
  private barChoice = '4:0'
  /** Where the beats come from now: the app's beat model, or the built-in tracker. */
  source: 'model' | 'built-in' = 'built-in'
  /** The model's beat probability for the newest sound (0 with the built-in tracker). */
  beatProb = 0
  private lastModelFrame = -Infinity
  private modelBeats: {
    t: number
    strength: number
    downStrength: number
    down: boolean
    index: number
    frame: number
  }[] = []
  private modelIndex = 0
  private modelCandidate = 0
  private modelCandidateWins = 0

  reset(): void {
    Object.assign(this, new BeatTracker())
  }

  /** A new sound frame: 32 band values and energyAverage (0..1 of the board's range), and the model's beats. */
  frame(bands: readonly number[], energy = 0, beat?: BeatInfo | null): void {
    const n = bands.length
    const lg = new Float64Array(n)
    let flux = 0
    for (let i = 0; i < n; i++) {
      lg[i] = Math.log1p(1000 * Math.max(0, bands[i] ?? 0))
      if (this.prevLog) flux += Math.max(0, lg[i] - this.prevLog[i])
    }
    this.prevLog = lg
    this.odf.push(flux / n)
    if (this.odf.length > HISTORY) this.odf.shift()
    // The bands compress loud against soft hits; energyAverage doesn't, and bars are marked by loudness and bass.
    let bass = 0
    for (let i = 0; i < 8 && i < n; i++) bass += bands[i] ?? 0
    const hit = 4 * Math.max(0, energy - this.prevEnergy) + Math.max(0, bass - this.prevBass)
    this.prevBass = bass
    this.prevEnergy = energy
    this.accent.push(hit)
    if (this.accent.length > 2 * HISTORY) this.accent.shift()
    this.frames++
    if (beat) {
      this.source = 'model'
      this.lastModelFrame = this.frames
      this.beatProb = beat.prob
      for (const e of beat.events) this.modelBeat(e)
      this.modelFade()
      return
    }
    if (this.source === 'model' && (this.frames - this.lastModelFrame) * FRAME_S < MODEL_TIMEOUT_S) return
    this.source = 'built-in'
    this.beatProb = 0
    if (this.frames % TEMPO_EVERY === 0) this.updateTempo()
    this.updatePhase()
  }

  /** No sound: the beat carries on at its tempo while confidence fades. */
  silent(): void {
    this.frame(new Array<number>(32).fill(0), 0)
  }

  /** Move the beat on by dtS seconds of real time (once per rendered frame). */
  advance(dtS: number): void {
    let rate = this.tempo / 60
    if (this.target !== null && this.confidence > 0.2) {
      let e = this.target - this.beatPhase
      e -= Math.round(e) // -0.5..0.5 beats
      rate *= 1 + Math.max(-NUDGE_MAX, Math.min(NUDGE_MAX, NUDGE_GAIN * e))
      // The target moves on with time too.
      this.target = (this.target + dtS * (this.tempo / 60)) % 1
    }
    this.beatPhase += dtS * rate
    while (this.beatPhase >= 1) {
      this.beatPhase -= 1
      this.beatCount++
      this.beatFrames.push({ count: this.beatCount, frame: this.frames })
      if (this.beatFrames.length > ACCENTS) this.beatFrames.shift()
      if (this.source === 'built-in') this.updateBar()
    }
  }

  /** phasorBar(): where the current bar is, 0..1. */
  barPhase(): number {
    const n = this.beatsPerBar
    const k = (((this.beatCount - this.barStart) % n) + n) % n
    return (k + this.beatPhase) / n
  }

  /** One beat from the model: tempo, confidence, the beat clock's target and the bar. */
  private modelBeat(event: BeatEvent): void {
    const e = { ...event, ago: event.ago + MODEL_LATE_S }
    const now = this.frames * FRAME_S
    const t = now - e.ago
    this.modelBeats.push({
      t,
      strength: e.strength,
      downStrength: e.downStrength,
      down: e.down,
      index: this.modelIndex++,
      frame: this.frames - Math.round(event.ago / FRAME_S), // the frame the beat was heard in (for its accent)
    })
    if (this.modelBeats.length > MODEL_BEATS) this.modelBeats.shift()
    const b = this.modelBeats
    // Tempo from the last beats, folded into 60..180 BPM.
    const gaps: number[] = []
    for (let i = Math.max(1, b.length - 8); i < b.length; i++) gaps.push(b[i].t - b[i - 1].t)
    if (gaps.length >= 2) {
      // The beat length: number the recent beats by how many beats apart they are (a missed beat counts two),
      // then fit a straight line through their times; steadier than any one gap.
      const sorted = [...gaps].sort((p, q) => p - q)
      const rough = sorted[Math.floor(sorted.length / 2)]
      const recentBeats = b.slice(-gaps.length - 1)
      const ks = recentBeats.map((x) => Math.round((x.t - recentBeats[0].t) / rough))
      const ts = recentBeats.map((x) => x.t)
      const n = ks.length
      const mk = ks.reduce((p, q) => p + q, 0) / n
      const mt = ts.reduce((p, q) => p + q, 0) / n
      let num = 0
      let den = 0
      for (let i = 0; i < n; i++) {
        num += (ks[i] - mk) * (ts[i] - mt)
        den += (ks[i] - mk) ** 2
      }
      const gap = den > 0 && num > 0 ? num / den : rough
      let bpm = 60 / gap
      while (bpm < MIN_BPM) bpm *= 2
      while (bpm > MAX_BPM) bpm /= 2
      if (Math.abs(bpm / this.tempo - 1) <= 0.08) {
        this.tempo += 0.4 * (bpm - this.tempo)
        this.modelCandidateWins = 0
      } else if (Math.abs(bpm / this.modelCandidate - 1) <= 0.08) {
        if (++this.modelCandidateWins >= 3) {
          this.tempo = bpm
          this.modelCandidateWins = 0
        }
      } else {
        this.modelCandidate = bpm
        this.modelCandidateWins = 1
      }
      // Confidence: how many gaps agree with the tempo (or twice its beat), times how sure the model was.
      const period = 60 / this.tempo
      const agree = gaps.filter((g) => [1, 2].some((k) => Math.abs(g / (k * period) - 1) <= 0.12)).length / gaps.length
      const recent = b.slice(-gaps.length - 1)
      const sure = recent.reduce((s, x) => s + x.strength, 0) / recent.length
      const c = Math.max(0, Math.min(1, agree * (0.5 + 0.5 * sure)))
      this.confidence += 0.4 * (c - this.confidence)
    }
    // The beat fell `ago` seconds before now: the clock should be that far into a beat.
    this.target = ((e.ago * this.tempo) / 60) % 1
    this.modelBar(e)
  }

  /** No beat for a while (a break, silence): confidence fades; the clock carries on at its tempo. */
  private modelFade(): void {
    const last = this.modelBeats[this.modelBeats.length - 1]
    const since = last ? this.frames * FRAME_S - last.t : Infinity
    if (since > (2.5 * 60) / this.tempo) {
      this.confidence *= 0.97
      if (this.confidence < 0.01) this.confidence = 0
      this.target = null
    }
  }

  /** The bar from the model's downbeats: 3 or 4 beats, and the clock's bar starts on its downbeat. */
  private modelBar(e: BeatEvent): void {
    const b = this.modelBeats
    if (b.length >= 12) {
      // Each beat's loudness and bass accent, from the frames around it (as the built-in tracker's bars).
      const x = this.accent
      const N = x.length
      const accent = new Map<number, number>()
      for (const beat of b) {
        const centre = N - 1 - (this.frames - beat.frame)
        if (centre - 2 < 0 || centre + 2 > N - 1) continue
        let a = 0
        for (let i = centre - 2; i <= centre + 2; i++) a += x[i]
        accent.set(beat.index, a)
      }
      const ratio = (m: number, o: number, value: (beat: (typeof b)[number]) => number | undefined) => {
        let on = 0
        let nOn = 0
        let off = 0
        let nOff = 0
        for (const beat of b) {
          const v = value(beat)
          if (v === undefined) continue
          if ((((beat.index - o) % m) + m) % m === 0) {
            on += v
            nOn++
          } else {
            off += v
            nOff++
          }
        }
        return nOn >= 3 && nOff ? on / nOn / Math.max(off / nOff, 0.02) : 0
      }
      const options: { key: string; model: number; accent: number }[] = []
      for (const m of [4, 3])
        for (let o = 0; o < m; o++)
          options.push({
            key: `${m}:${o}`,
            model: ratio(m, o, (beat) => beat.downStrength),
            accent: ratio(m, o, (beat) => accent.get(beat.index)),
          })
      const bestModel = Math.max(...options.map((c) => c.model))
      // The model decides when it is clear; among its close choices (kicks on 1 and 3 look alike to it) the more
      // accented one wins. When it isn't clear (bare clicks, sparse music), the accents decide on their own.
      let choice = ''
      if (bestModel >= 1.5) {
        const close = options.filter((c) => c.model >= 0.85 * bestModel)
        choice = close.reduce((p, q) => (q.accent > p.accent ? q : p)).key
      } else {
        const best = options.reduce((p, q) => (q.accent > p.accent ? q : p))
        if (best.accent >= BAR_CONTRAST) choice = best.key
      }
      if (choice) {
        if (choice === this.barChoice) this.barVotes = 0
        else if (++this.barVotes >= 2) {
          this.barVotes = 0
          this.barChoice = choice
        }
      }
    }
    const [m, o] = this.barChoice.split(':').map(Number)
    this.beatsPerBar = m
    const newest = b[b.length - 1]
    if (b.length >= 12 && (((newest.index - o) % m) + m) % m === 0) {
      // This beat starts a bar: the clock beat nearest to it starts the clock's bars.
      const x = this.beatPhase - (e.ago * this.tempo) / 60
      const nearest = this.beatCount + Math.round(x)
      this.barStart = ((nearest % m) + m) % m
    }
  }

  private updateTempo(): void {
    const x = this.odf
    const N = x.length
    if (N < 3 * FPS) return
    // Remove the local mean so steady noise doesn't count, keep the peaks.
    const y = new Float64Array(N)
    for (let i = 0; i < N; i++) {
      let s = 0
      let c = 0
      for (let j = Math.max(0, i - 8); j <= Math.min(N - 1, i + 8); j++) {
        s += x[j]
        c++
      }
      y[i] = Math.max(0, x[i] - s / c)
    }
    let energy = 0
    for (let i = 0; i < N; i++) energy += y[i] * y[i]
    if (energy < 1e-6) {
      this.rawConfidence = 0
      this.confidence *= 0.8
      return
    }
    const maxLag = Math.ceil((4 * 60 * FPS) / MIN_BPM) + 2
    const acf = new Float64Array(maxLag + 1)
    for (let l = 1; l <= maxLag && l < N; l++) {
      let s = 0
      for (let i = l; i < N; i++) s += y[i] * y[i - l]
      acf[l] = s / (N - l) / (energy / N)
    }
    const at = (l: number) => {
      const i = Math.floor(l)
      if (i + 1 > maxLag || i + 1 >= N) return 0
      return acf[i] + (acf[i + 1] - acf[i]) * (l - i)
    }
    // Peak-picked lookups: the best of the lags around each multiple, so a fraction of a frame doesn't matter.
    const near = (l: number) => Math.max(at(l - 1), at(l), at(l + 1))
    let best = 0
    let bestBpm = 120
    let sum = 0
    let count = 0
    for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += BPM_STEP) {
      const lag = (60 * FPS) / bpm
      let s = 0
      for (let k = 1; k <= 4; k++) s += near(k * lag) / k
      const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / PRIOR_OCTAVES) ** 2)
      const score = s * prior
      sum += score
      count++
      if (score > best) {
        best = score
        bestBpm = bpm
      }
    }
    // Refine: find each multiple's autocorrelation peak to a fraction of a frame (a parabola through the top three
    // lags) and average the beat lengths they imply, weighted towards the longer, more precise ones.
    const lag0 = (60 * FPS) / bestBpm
    let lagSum = 0
    let wSum = 0
    for (let k = 1; k <= 4; k++) {
      const c = Math.round(k * lag0)
      let i = c
      for (let j = c - 2; j <= c + 2; j++) if (j > 0 && j < maxLag && acf[j] > acf[i]) i = j
      if (i <= 0 || i >= maxLag || acf[i] <= 0) continue
      const a = acf[i - 1]
      const b = acf[i]
      const d = acf[i + 1]
      const den = a - 2 * b + d
      const peak = den < 0 ? i + (0.5 * (a - d)) / den : i
      if (Math.abs(peak / k - lag0) > 0.06 * lag0) continue
      lagSum += k * (peak / k)
      wSum += k
    }
    const fine = wSum ? (60 * FPS) / (lagSum / wSum) : bestBpm
    const mean = sum / count
    this.rawConfidence = Math.max(0, Math.min(1, (best / Math.max(mean, 1e-9) - 1.2) / 1.8))
    this.confidence += 0.3 * (this.rawConfidence - this.confidence)
    // Take a nearby tempo gently, a far one only after it has won for a while.
    if (Math.abs(fine / this.tempo - 1) <= 0.04 && this.confidence > 0.1) {
      this.tempo += 0.3 * (fine - this.tempo)
      this.candidateWins = 0
    } else if (Math.abs(fine / this.candidate - 1) <= 0.04) {
      if (++this.candidateWins >= SWITCH_FRAMES) {
        this.tempo = fine
        this.candidateWins = 0
      }
    } else {
      this.candidate = fine
      this.candidateWins = 1
    }
  }

  /** Where the onsets say the beat is now: the offset that best lines a pulse train at the tempo up with them. */
  private updatePhase(): void {
    const x = this.odf
    const N = x.length
    const P = (60 * FPS) / this.tempo
    if (N < 2 * P) return
    let bestPhi = 0
    let best = -1
    const steps = Math.ceil(P * 2)
    for (let s = 0; s < steps; s++) {
      const phi = (s * P) / steps // frames since the last beat, measured back from the newest frame
      let score = 0
      let w = 1
      for (let k = 0; ; k++) {
        const pos = N - 1 - phi - k * P
        if (pos < 1) break
        const i = Math.round(pos)
        score += w * Math.max(x[i], 0.5 * (x[i - 1] + (x[i + 1] ?? 0)))
        w *= 0.85
      }
      if (score > best) {
        best = score
        bestPhi = phi
      }
    }
    this.target = ((bestPhi + LATENCY_FRAMES) / P) % 1
  }

  /** On each new beat: decide the bar length and where bars start from the accents of the last beats. */
  private updateBar(): void {
    // A beat's accent: how much it hit within two frames of when it fell (the newest beat isn't heard yet).
    const x = this.accent
    const N = x.length
    const acc = new Map<number, number>()
    for (const b of this.beatFrames) {
      const centre = N - 1 - (this.frames - b.frame) + LATENCY_FRAMES
      if (centre + 2 > N - 1 || centre - 2 < 0) continue
      let m = 0
      for (let i = centre - 2; i <= centre + 2; i++) m += x[i] // summed: a hit can straddle two frames
      acc.set(b.count, m)
    }
    if (acc.size < 12 || this.confidence < 0.3) return
    let choice = ''
    let bestRatio = 0
    for (const m of [4, 3]) {
      for (let o = 0; o < m; o++) {
        let on = 0
        let nOn = 0
        let off = 0
        let nOff = 0
        for (const [c, a] of acc) {
          if ((((c - o) % m) + m) % m === 0) {
            on += a
            nOn++
          } else {
            off += a
            nOff++
          }
        }
        if (nOn < 3 || !nOff) continue
        const ratio = on / nOn / Math.max(off / nOff, 1e-9)
        if (ratio > bestRatio) {
          bestRatio = ratio
          choice = `${m}:${o}`
        }
      }
    }
    if (bestRatio < BAR_CONTRAST || !choice) return
    if (choice === this.barChoice) {
      this.barVotes = 0
      return
    }
    // A change needs to win twice in a row.
    if (++this.barVotes < 2) return
    this.barVotes = 0
    this.barChoice = choice
    const [m, o] = choice.split(':').map(Number)
    this.beatsPerBar = m
    this.barStart = o
  }
}
