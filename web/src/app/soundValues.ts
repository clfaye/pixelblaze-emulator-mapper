// "Sound values" under each PC sound bar: only what a pattern on a Pixelblaze could read right now, from firmware 4's
// sound functions and the sensor board. (A note says so if the beat model couldn't load.) Drawn about 8 times a
// second while open.

import { el } from './dom.ts'
import { emu } from './runtime.ts'

const panels: { box: HTMLDetailsElement; cells: Map<string, HTMLElement>; beat: HTMLElement; bar: HTMLElement }[] = []
let timer = 0
let beatError = ''

const ROWS: [key: string, label: string, title: string][] = [
  ['tempo', 'tempo()', 'Beats per minute; 120 until a beat is found'],
  ['conf', 'beatConfidence()', '0 to 1: how sure the tracker is of the beat'],
  ['beat', 'beat()', 'Where the current beat is, 0 to 1 (also phasorBeat())'],
  ['bar', 'phasorBar()', 'Where the current bar is, 0 to 1; the bar is 3 or 4 beats'],
  ['agc', 'agc()', 'The multiplier that brings frequencyData and energyAverage to a steady level'],
  ['energy', 'energyAverage', 'Overall loudness, 0 to 1 of the board’s range'],
  ['maxf', 'maxFrequency', 'The loudest frequency, Hz'],
  ['maxm', 'maxFrequencyMagnitude', 'How loud the loudest frequency is'],
  ['flux', 'spectralFlux (sum)', 'How much the 32 bands rose since the last frame, times agc()'],
]

const fmt = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '-')

function meter(): HTMLElement {
  const m = el('span', { cls: 'sv-meter' })
  m.append(el('span', { cls: 'sv-fill' }))
  return m
}

function setMeter(m: HTMLElement, v: number): void {
  ;(m.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, v)) * 100}%`
}

function draw(): void {
  const open = panels.filter((p) => p.box.open && p.box.offsetParent)
  if (!open.length) return
  const s = emu.sound
  const a = emu.soundAnalysis
  const t = a.beats
  const fw4 = emu.runningMode === 'fw4'
  const flux = a.flux.reduce((x, y) => x + y, 0)
  const values: Record<string, string> = {
    tempo: fw4 ? `${fmt(t.tempo, 1)} BPM` : '-',
    conf: fw4 ? fmt(t.confidence, 2) : '-',
    beat: fw4 ? fmt(t.beatPhase, 2) : '-',
    bar: fw4 ? fmt(t.barPhase(), 2) : '-',
    agc: fw4 ? fmt(a.agc, 2) : '-',
    energy: s ? fmt(s.energyAverage, 4) : '-',
    maxf: s ? `${Math.round(s.maxFrequency)} Hz` : '-',
    maxm: s ? fmt(s.maxFrequencyMagnitude, 4) : '-',
    flux: fw4 ? fmt(flux, 3) : '-',
  }
  for (const p of open) {
    for (const [k, v] of Object.entries(values)) {
      const c = p.cells.get(k)
      if (c && c.textContent !== v) c.textContent = v
    }
    setMeter(p.beat, fw4 ? t.beatPhase : 0)
    setMeter(p.bar, fw4 ? t.barPhase() : 0)
    p.box.querySelector('.sv-note')!.toggleAttribute('hidden', fw4)
    const why = p.box.querySelector<HTMLElement>('.sv-model')!
    const text = beatError
      ? `The beat model couldn’t load, so a simpler tracker stands in: ${beatError.replace(/^Using the built-in beat tracker: /, '')}`
      : ''
    if (why.textContent !== text) why.textContent = text
    why.hidden = !text
  }
}

/** Why the beat model isn't in use, if it isn't (from the app's sound status). */
export function setBeatError(text: string): void {
  beatError = text
}

/** A "Sound values" panel under one sound bar. */
export function soundValuesPanel(): HTMLDetailsElement {
  const box = el('details', { cls: 'soundvalues' })
  box.open = true // open by default (the user's choice); closing it hides it until the app restarts
  box.append(el('summary', { cls: 'small', textContent: 'Sound values' }))
  const grid = el('div', { cls: 'sv-grid' })
  const cells = new Map<string, HTMLElement>()
  const beat = meter()
  const bar = meter()
  for (const [key, label, title] of ROWS) {
    const name = el('span', { cls: 'sv-name', textContent: label })
    name.title = title
    const value = el('span', { cls: 'sv-value' })
    cells.set(key, value)
    const extra = key === 'beat' ? beat : key === 'bar' ? bar : el('span')
    grid.append(name, value, extra)
  }
  box.append(
    grid,
    el('div', { cls: 'small err sv-model' }),
    el('div', {
      cls: 'small muted sv-note',
      textContent:
        'tempo(), beat(), phasorBar(), agc() and spectralFlux are firmware 4 functions: they run while the emulator is in firmware 4 mode.',
    }),
    el('div', {
      cls: 'small muted',
      textContent:
        'Close to a real Pixelblaze, not the same: its sensor board hears a microphone or line-in, and its own beat tracker is built into its firmware.',
    })
  )
  box.addEventListener('toggle', () => draw())
  panels.push({ box, cells, beat, bar })
  if (!timer) timer = window.setInterval(draw, 125)
  return box
}
