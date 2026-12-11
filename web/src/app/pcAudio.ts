// Desktop app: sound-reactive patterns hear what the PC is playing. Python records the default
// speaker's output and analyses it like the Pixelblaze sensor board; the values arrive here about
// 40 times a second and are given to the emulator like a connected sensor board. A small bar under
// each preview shows what it hears, with an on/off switch and a sensitivity slider.

import { api, isDesktop, message } from './bridge.ts'
import { el } from './dom.ts'
import { emu } from './runtime.ts'
import { setBeatError, soundValuesPanel } from './soundValues.ts'
import type { SoundSensors } from '../engine/emulator.ts'

const ON_KEY = 'pbmapper:pcAudio'
const GAIN_KEY = 'pbmapper:pcAudioGain'
const SOUND_VARS = ['frequencyData', 'energyAverage', 'maxFrequency', 'maxFrequencyMagnitude']
const SILENT: SoundSensors = {
  frequencyData: new Array(32).fill(0),
  energyAverage: 0,
  maxFrequencyMagnitude: 0,
  maxFrequency: 0,
}

let on = false
let latest: SoundSensors = SILENT
let latestAt = 0
let device = ''
let problem = ''
let gain = 1
let peak = 0.02 // display auto-scale, follows the loudest recent band
const bars: { canvas: HTMLCanvasElement; label: HTMLElement; toggle: HTMLButtonElement; slider: HTMLInputElement }[] =
  []

function load(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage blocked */
  }
}

/** The sound values the emulator should use this frame (null: no sensor board, as when switched off). */
function current(): SoundSensors | null {
  if (!on) return null
  return performance.now() - latestAt < 250 ? latest : SILENT // loopback sends nothing during silence
}

async function setListening(next: boolean): Promise<void> {
  on = next
  store(ON_KEY, next ? '1' : '0')
  problem = ''
  try {
    const st = next ? await api().audio_start(gain) : await api().audio_stop()
    device = st.device
    problem = st.error
  } catch (e) {
    problem = message(e)
  }
  refreshLabels()
  if (next) {
    // The device name and any problem are known once recording has started; the beat model takes a few seconds
    // longer to load.
    for (const ms of [1500, 6000])
      window.setTimeout(() => {
        void api()
          .audio_status()
          .then((st) => {
            device = st.device
            problem = st.error
            setBeatError(st.beatError ?? '')
          })
      }, ms)
  }
}

function usesSound(): boolean {
  return SOUND_VARS.some((v) => emu.exportedVars.includes(v))
}

function refreshLabels(): void {
  for (const b of bars) {
    b.toggle.textContent = on ? '🔊 Listening' : '🔇 Off'
    b.toggle.classList.toggle('success', on)
    b.toggle.title = on ? 'Stop listening to the PC’s audio' : 'Let sound-reactive patterns hear the PC’s audio'
  }
}

/** Every animation frame: hand the emulator its sound, and redraw the visible bars. */
export function audioTick(): void {
  if (!bars.length) return
  emu.sound = current()
  const s = current() ?? SILENT
  const loudest = Math.max(...s.frequencyData)
  peak = Math.max(0.002, loudest, peak * 0.995)
  const patternHears = usesSound()
  for (const b of bars) {
    if (!b.canvas.offsetParent) continue // hidden tab
    const c = b.canvas
    const w = (c.width = c.clientWidth * devicePixelRatio)
    const h = (c.height = c.clientHeight * devicePixelRatio)
    const g = c.getContext('2d')!
    g.fillStyle = '#000'
    g.fillRect(0, 0, w, h)
    const level = Math.min(1, (s.energyAverage * 4) / Math.max(0.01, peak * 2))
    const bw = (w - 10) / 32
    s.frequencyData.forEach((v, i) => {
      const bh = Math.min(1, v / peak) * (h - 2)
      g.fillStyle = `hsl(${(i / 32) * 300}, 90%, ${on ? 55 : 25}%)`
      g.fillRect(i * bw + 1, h - bh, Math.max(1, bw - 1), bh)
    })
    g.fillStyle = on ? '#ddd' : '#555' // overall level on the right
    g.fillRect(w - 7, h - level * h, 6, level * h)
    const where = device ? ` from ${device}` : ''
    b.label.textContent = problem
      ? problem
      : !on
        ? 'PC audio off: sound-reactive patterns use their own defaults, as with no sensor board.'
        : // Two lines: where the sound comes from, then whether this pattern uses it (readings: Sound values).
          `${patternHears ? 'This pattern hears' : 'Listening to'} the PC’s audio${where}` +
          (patternHears ? '' : '\n(this pattern doesn’t use sound)')
    b.label.className = 'small ' + (problem ? 'err' : 'muted')
    b.label.style.whiteSpace = 'pre-line'
  }
}

/** Put an audio bar into each element with data-audio-bar (under the previews). */
export function setupPcAudio(): void {
  if (!isDesktop()) return
  gain = Number(load(GAIN_KEY, '1')) || 1
  window.pbAudio = {
    feed(frame: SoundSensors) {
      latest = frame
      latestAt = performance.now()
    },
  }
  for (const host of document.querySelectorAll<HTMLElement>('[data-audio-bar]')) {
    const canvas = el('canvas', { cls: 'audiocanvas' })
    canvas.setAttribute('aria-label', 'What the PC is playing, as the 32 sound bands patterns get')
    const toggle = el('button', { cls: 'btn xs', type: 'button' })
    toggle.addEventListener('click', () => void setListening(!on))
    const slider = el('input', { type: 'range', min: '0.1', max: '4', step: '0.05', value: String(gain) })
    slider.title = 'Sensitivity: how loud the music seems to patterns (like moving the sensor board closer)'
    slider.addEventListener('input', () => {
      gain = Number(slider.value)
      store(GAIN_KEY, String(gain))
      for (const b of bars) if (b.slider !== slider) b.slider.value = slider.value
      if (on) void api().audio_set_gain(gain)
    })
    const label = el('span', { cls: 'small muted' })
    host.append(
      canvas,
      el('div', { cls: 'audiorow' }, toggle, el('span', { cls: 'small muted', textContent: 'Sensitivity' }), slider),
      label,
      soundValuesPanel()
    )
    host.hidden = false
    bars.push({ canvas, label, toggle, slider })
  }
  refreshLabels()
  if (load(ON_KEY, '1') === '1') void setListening(true)
}
