// Sound bench, step 2: feed sensor frames (from tools/sound_frames.py) through the emulator's sound analysis and
// score tempo(), beatConfidence(), agc(), beat() and phasorBar() against known answers.
//
//   node scripts/soundBench.ts FRAMES_FOLDER TRUTH.json [--json OUT.json]
//   node scripts/soundBench.ts --events EVENTS_FOLDER TRUTH.json   (another tracker's beat and downbeat times)
//
// FRAMES_FOLDER holds <name>.json frame files; TRUTH.json maps name -> { bpm, perBar, beats: [seconds] }.
// EVENTS_FOLDER holds <name>.json files of { beats: [s], downbeats: [s] }; tempo is read from the beat gaps and the
// bar from the beats between downbeats (there is no confidence or agc to score).

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SoundSensors } from '../src/engine/emulator.ts'
import { SoundAnalysis } from '../src/engine/soundAnalysis.ts'

interface Frame extends SoundSensors {
  t: number
}
interface Truth {
  bpm: number | null
  perBar: number | null
  beats: number[]
}

export interface Run {
  times: number[]
  tempo: number[]
  confidence: number[]
  agc: number[]
  beats: number[] // when beat() wrapped
  bars: number[] // when phasorBar() wrapped
  perBar: number[]
}

/** Play the frames through a fresh analysis, as the emulator would at the frames' own rate. */
export function run(frames: Frame[]): Run {
  const a = new SoundAnalysis()
  const r: Run = { times: [], tempo: [], confidence: [], agc: [], beats: [], bars: [], perBar: [] }
  let prevT = 0
  let prevBar = 0
  for (const f of frames) {
    const dt = f.t - prevT
    prevT = f.t
    const before = a.beatCount
    a.update(f, f.t, dt)
    a.advanceBeat(dt)
    if (a.beatCount !== before) r.beats.push(f.t)
    const bar = a.barPhase()
    if (bar < prevBar) r.bars.push(f.t)
    prevBar = bar
    r.times.push(f.t)
    r.tempo.push(a.tempo)
    r.confidence.push(a.confidence)
    r.agc.push(a.agc)
    r.perBar.push(a.beatsPerBar)
  }
  return r
}

const median = (xs: number[]): number => {
  if (!xs.length) return NaN
  const s = [...xs].sort((p, q) => p - q)
  return s[Math.floor(s.length / 2)]
}

/** Share of true beats with a tracked beat within ±70 ms (and of tracked beats near a true one), after `from` s. */
function fMeasure(est: number[], ref: number[], from: number): number {
  const e = est.filter((t) => t >= from)
  const g = ref.filter((t) => t >= from)
  if (!e.length || !g.length) return 0
  const used = new Set<number>()
  let hits = 0
  for (const t of g) {
    let best = -1
    for (let i = 0; i < e.length; i++)
      if (!used.has(i) && Math.abs(e[i] - t) <= 0.07 && (best < 0 || Math.abs(e[i] - t) < Math.abs(e[best] - t)))
        best = i
    if (best >= 0) {
      used.add(best)
      hits++
    }
  }
  const p = hits / e.length
  const rc = hits / g.length
  return p + rc ? (2 * p * rc) / (p + rc) : 0
}

/** Another tracker's beats and downbeats as a Run: tempo from the median of the last 8 beat gaps at each beat. */
export function runFromEvents(beats: number[], downbeats: number[]): Run {
  const r: Run = { times: [], tempo: [], confidence: [], agc: [], beats, bars: downbeats, perBar: [] }
  for (let i = 1; i < beats.length; i++) {
    const gaps: number[] = []
    for (let j = Math.max(1, i - 7); j <= i; j++) gaps.push(beats[j] - beats[j - 1])
    r.times.push(beats[i])
    r.tempo.push(60 / median(gaps))
    r.confidence.push(NaN)
    r.agc.push(NaN)
  }
  const late = downbeats.filter((t) => t > (beats[beats.length - 1] ?? 0) / 2)
  const counts = late.slice(1).map((t, k) => beats.filter((b) => b >= late[k] - 0.035 && b < t - 0.035).length)
  r.perBar.push(counts.length ? median(counts) : NaN)
  return r
}

export interface Score {
  name: string
  trueBpm: number | null
  tempo: number // median over the last half
  tempoOk: string // 'ok' | 'half' | 'double' | 'off' | '-'
  settleS: number | null // first time from which tempo stays within 4% (or its half/double) for good
  confidence: number // median over the last half
  beatF: number // F-measure of beats after 10 s
  perBar: number // what phasorBar settled on
  downbeatF: number // F-measure of bar starts against true downbeats, after 10 s
  agc: number // median over the last half
  agcEnergy: number // median of agc * energyAverage over the last half (should be steady across loud and quiet)
}

export function score(name: string, frames: Frame[], truth: Truth, r: Run): Score {
  const half = Math.floor(r.times.length / 2)
  const tempo = median(r.tempo.slice(half))
  let tempoOk = '-'
  let settleS: number | null = null
  if (truth.bpm) {
    const rel = tempo / truth.bpm
    tempoOk =
      Math.abs(rel - 1) <= 0.04
        ? 'ok'
        : Math.abs(rel - 0.5) <= 0.02
          ? 'half'
          : Math.abs(rel - 2) <= 0.08
            ? 'double'
            : 'off'
    const good = (b: number) => [1, 0.5, 2].some((k) => Math.abs(b / (truth.bpm! * k) - 1) <= 0.04)
    for (let i = r.tempo.length - 1; i >= 0 && good(r.tempo[i]); i--) settleS = r.times[i]
  }
  const downbeats = truth.perBar ? truth.beats.filter((_, i) => i % truth.perBar! === 0) : []
  return {
    name,
    trueBpm: truth.bpm,
    tempo,
    tempoOk,
    settleS,
    confidence: median(r.confidence.slice(half)),
    beatF: fMeasure(r.beats, truth.beats, 10),
    perBar: r.perBar[r.perBar.length - 1] ?? 4,
    downbeatF: fMeasure(r.bars, downbeats, 10),
    agc: median(r.agc.slice(half)),
    agcEnergy: frames.length ? median(frames.slice(half).map((f, i) => f.energyAverage * r.agc[half + i])) : NaN,
  }
}

function main(): void {
  const events = process.argv[2] === '--events'
  const [folder, truthPath] = process.argv.slice(events ? 3 : 2)
  const out = process.argv.indexOf('--json')
  const truth = JSON.parse(readFileSync(truthPath, 'utf8')) as Record<string, Truth>
  const scores: Score[] = []
  for (const file of readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const name = file.replace(/\.json$/, '')
    if (!truth[name]) continue
    const data = JSON.parse(readFileSync(join(folder, file), 'utf8')) as {
      frames: Frame[]
      beats: number[]
      downbeats: number[]
    }
    if (events) scores.push(score(name, [], truth[name], runFromEvents(data.beats, data.downbeats)))
    else scores.push(score(name, data.frames, truth[name], run(data.frames)))
  }
  const f = (x: number | null, d = 2) => (x === null || Number.isNaN(x) ? '-' : x.toFixed(d))
  console.log('file                 true   tempo  verdict settle  conf  beatF bar  downF   agc  agc*E')
  for (const s of scores)
    console.log(
      `${s.name.padEnd(20)} ${f(s.trueBpm, 0).padStart(4)} ${f(s.tempo, 1).padStart(7)} ${s.tempoOk.padStart(7)} ${f(s.settleS, 1).padStart(6)} ${f(s.confidence).padStart(5)} ${f(s.beatF).padStart(6)} ${String(s.perBar).padStart(3)} ${f(s.downbeatF).padStart(6)} ${f(s.agc, 1).padStart(5)} ${f(s.agcEnergy, 3).padStart(6)}`
    )
  if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(scores, null, 1))
}

if (process.argv[1]?.endsWith('soundBench.ts')) main()
