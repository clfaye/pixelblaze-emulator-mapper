// What the emulator does when an input binding, a remote key, an OSC message or a DMX channel asks for something:
// firmware 4's actions, named by their OSC addresses (its OSC page): power, brightness, speed, the sequencer and
// playlist, palettes, and the playing pattern's controls (the Nth slider, number, toggle, trigger or colour, counted
// per kind in the order the pattern exports them, from 0). runAction() returns '' or why nothing happened.

import { hsvToRgb } from '../engine/color.ts'
import { $ } from './dom.ts'
import { controlKey, rgbToHsv, syncControlInputs } from './controls.ts'
import { emuMode, setEmuFw4 } from './emuFirmware.ts'
import { fw4Extras } from './fw4Controls.ts'
import { paletteMenu } from './palettesTab.ts'
import { jumpTo, sequencerRunning, setSequencerPaused, step } from './patternsTab.ts'
import { emu, rt } from './runtime.ts'
import { save, state } from './state.ts'

/** One action an input can be bound to: its address and a short description. */
export interface ActionInfo {
  method: string
  label: string
}

/** The actions for each way of driving one: a press (no value), a level 0..1, or detents of a rotary. */
export function actionsFor(kind: 'press' | 'level' | 'steps'): ActionInfo[] {
  const ctl = (k: string, n: number, what: string) => `${k}/${n}/${what}`
  const each = (k: string, label: string, what: string, describe: string) =>
    [0, 1, 2, 3].map((n) => ({ method: ctl(k, n, what), label: `${label} ${n + 1}: ${describe}` }))
  if (kind === 'press')
    return [
      { method: 'power/toggle', label: 'Power: toggle' },
      { method: 'power/on_visible', label: 'Power: on (visible)' },
      { method: 'power/off', label: 'Power: off' },
      { method: 'seq/next', label: 'Sequencer: next' },
      { method: 'seq/prev', label: 'Sequencer: previous' },
      { method: 'seq/run/toggle', label: 'Sequencer: play / pause' },
      { method: 'palette/next', label: 'Palette: next' },
      { method: 'palette/cycle', label: 'Palette: cycle all' },
      { method: 'palette/off', label: 'Palette: pattern’s own' },
      ...each('toggle', 'Toggle', 'toggle', 'flip'),
      ...each('trigger', 'Trigger', 'fire', 'fire').map((a) => ({ ...a, method: a.method.replace('/fire', '') })),
    ]
  if (kind === 'level')
    return [
      { method: 'brightness/set', label: 'Brightness' },
      { method: 'speed/set', label: 'Speed (middle 1×)' },
      { method: 'power/set', label: 'Power: on at half or more' },
      { method: 'palette/set', label: 'Palette: picks across the list' },
      { method: 'seq/pos', label: 'Playlist: picks across the entries' },
      ...each('slider', 'Slider', 'set', 'set'),
      ...each('toggle', 'Toggle', 'set', 'on at half or more'),
    ]
  return [
    { method: 'brightness/step', label: 'Brightness: step' },
    { method: 'speed/step', label: 'Speed: step' },
    { method: 'seq/step', label: 'Sequencer: step' },
    { method: 'palette/step', label: 'Palette: step' },
    ...each('slider', 'Slider', 'step', 'step'),
    ...each('number', 'Number', 'step', 'step by 1'),
  ]
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

function setBrightness(v: number): void {
  const b = $<HTMLInputElement>('brightness')
  b.value = String(clamp01(v))
  b.dispatchEvent(new Event('input'))
}

/** Speed as firmware 4's OSC gives it: 0..1 where 0.5 is 1×, 0 is 0.2× and 1 is 5×. */
export const speedFromLevel = (v: number) => 0.2 * Math.pow(25, clamp01(v))
export const levelFromSpeed = (s: number) => Math.log(Math.max(0.2, Math.min(5, s)) / 0.2) / Math.log(25)

/** The palette override choices in firmware 4's order: own colours, cycle, then each enabled palette. */
function paletteChoices(): (number | null)[] {
  return [null, -1, ...paletteMenu('emulator').map(([id]) => id)]
}

/** The playing pattern's controls of one kind, in export order. */
function controlsOf(kind: string): { name: string; kind: string }[] {
  const kinds: Record<string, string[]> = {
    slider: ['slider'],
    number: ['inputNumber'],
    toggle: ['toggle'],
    trigger: ['trigger'],
    color: ['hsvPicker', 'rgbPicker'],
  }
  return emu.controls.filter((c) => kinds[kind]?.includes(c.kind))
}

function setControl(name: string, values: number[]): void {
  emu.callControl(name, ...values)
  ;(state.controls[controlKey()] ??= {})[name] = values
  save()
  syncControlInputs(name, values)
}

const current = (name: string): number[] => {
  const v = state.controls[controlKey()]?.[name]
  return Array.isArray(v) ? v.map(Number) : []
}

/**
 * Do one action. ``args`` are the values that came with it (an OSC message's numbers, a level 0..1, detents); ``ints``
 * says which are whole numbers (an OSC int; a float given to an int method picks proportionally, as firmware 4 does).
 */
export function runAction(method: string, args: number[] = [], ints: boolean[] = []): string {
  const a = args[0]
  const has = a !== undefined && Number.isFinite(a)
  const fired = !has || a !== 0 // a method without a value: fires with none, or a first value that isn't 0
  const fw4 = emuMode() === 'fw4'
  const parts = method.replace(/^\/+/, '').split('/')
  const [what, second, third] = parts
  switch (what) {
    case 'power': {
      if (second === 'on' && fired) rt.power = true
      else if (second === 'off' && fired) rt.power = false
      else if (second === 'toggle' && fired) rt.power = !rt.power
      else if (second === 'set' && has) rt.power = a >= 0.5
      else if (second === 'on_visible' && fired) {
        rt.power = true
        if (state.brightness === 0) setBrightness(0.1)
      } else return `Unknown power action ${method}.`
      return ''
    }
    case 'brightness':
      if (!has) return `${method} needs a value.`
      if (second === 'set') setBrightness(a)
      else if (second === 'step') setBrightness(state.brightness + a)
      else return `Unknown brightness action ${method}.`
      return ''
    case 'speed': {
      if (!fw4) return 'Speed is a firmware 4 feature: switch the emulator to Firmware 4.'
      if (!has) return `${method} needs a value.`
      const now = levelFromSpeed(fw4Extras(state.controls[controlKey()]).speed)
      const level = second === 'set' ? a : second === 'step' ? now + a : NaN
      if (Number.isNaN(level)) return `Unknown speed action ${method}.`
      // Close to the middle is exactly 1×.
      const speed = Math.abs(clamp01(level) - 0.5) < 0.004 ? 1 : speedFromLevel(level)
      setEmuFw4('speed', speed)
      return ''
    }
    case 'seq': {
      if (second === 'next' && fired) step(1)
      else if (second === 'prev' && fired) step(-1)
      else if (second === 'step' && has) {
        const n = Math.trunc(a)
        for (let i = 0; i < Math.abs(n); i++) step(n > 0 ? 1 : -1)
      } else if (second === 'pos' && has) {
        const len = state.playlist.length
        if (!len) return 'The playlist is empty.'
        const k = ints[0] === false && a <= 1 ? Math.min(len - 1, Math.floor(a * len)) : Math.trunc(a)
        jumpTo(Math.max(0, Math.min(len - 1, k)))
      } else if (second === 'mode' && has) {
        const mode = ['off', 'shuffle', 'playlist'][Math.trunc(a)]
        if (!mode) return 'The sequencer mode is 0 (off), 1 (shuffle) or 2 (playlist).'
        document.querySelector<HTMLButtonElement>(`#seqMode button[data-mode="${mode}"]`)?.click()
      } else if (second === 'run' && third === 'set' && has) setSequencerPaused(a < 0.5)
      else if (second === 'run' && third === 'toggle' && fired) setSequencerPaused(sequencerRunning())
      else return `Unknown sequencer action ${method}.`
      return ''
    }
    case 'palette': {
      if (!fw4) return 'Palettes are a firmware 4 feature: switch the emulator to Firmware 4.'
      const list = paletteChoices()
      const now = fw4Extras(state.controls[controlKey()]).palette
      const at = Math.max(0, list.indexOf(now))
      let pick: number | null | undefined
      if (second === 'off' && fired) pick = null
      else if (second === 'cycle' && fired) pick = -1
      else if (second === 'next' && fired) pick = list[(at + 1) % list.length]
      else if (second === 'step' && has) pick = list[(((at + Math.trunc(a)) % list.length) + list.length) % list.length]
      else if (second === 'set' && has) {
        const enabled = list.slice(2)
        if (!enabled.length) return 'No palettes are enabled.'
        const k =
          ints[0] === false && a <= 1 ? Math.min(enabled.length - 1, Math.floor(a * enabled.length)) : Math.trunc(a)
        pick = enabled[Math.max(0, Math.min(enabled.length - 1, k))]
      } else return `Unknown palette action ${method}.`
      if (pick !== undefined) setEmuFw4('palette', pick)
      return ''
    }
    case 'slider':
    case 'number':
    case 'toggle':
    case 'trigger':
    case 'color': {
      const n = Number(second)
      const c = controlsOf(what)[n]
      if (!c) return `The playing pattern has no ${what} ${n + 1}.` // firmware 4 ignores it too
      const op = what === 'trigger' ? 'fire' : third
      if (what === 'slider' && op === 'set' && has) setControl(c.name, [clamp01(a)])
      else if (what === 'slider' && op === 'step' && has) setControl(c.name, [clamp01((current(c.name)[0] ?? 0) + a)])
      else if (what === 'number' && op === 'set' && has) setControl(c.name, [a])
      else if (what === 'number' && op === 'step' && has) setControl(c.name, [(current(c.name)[0] ?? 0) + a])
      else if (what === 'toggle' && op === 'set' && has) setControl(c.name, [a >= 0.5 ? 1 : 0])
      else if (what === 'toggle' && op === 'toggle' && fired) setControl(c.name, [(current(c.name)[0] ?? 0) ? 0 : 1])
      else if (what === 'trigger' && fired) emu.callControl(c.name)
      else if (what === 'trigger')
        return '' // a 0 (a button's release): ignored, as firmware 4 does
      else if (what === 'color' && (op === 'rgb' || op === 'hsv') && args.length >= 3) {
        const v = args.slice(0, 3).map(clamp01) as [number, number, number]
        const wantsHsv = c.kind === 'hsvPicker'
        const out = op === 'hsv' ? (wantsHsv ? v : hsvToRgb(...v)) : wantsHsv ? rgbToHsv(...v) : v
        setControl(c.name, [...out])
      } else return `Unknown ${what} action ${method}.`
      return ''
    }
  }
  return `Unknown action ${method}.`
}
