// The emulator's simulated hardware (emuHardware.ts), kept in this page and shared by the Input emulator tab (which
// sets the board, the sensor board, the six-axis sensor and what pins read) and the Controls tab (whose inputs sit on
// pins, as on firmware 4: pressing a button there or here drives its pin). apply() hands it all to the emulator.

import { cleanHardwareState, type HardwareState, hardwareFor } from './emuHardware.ts'
import { emu } from './runtime.ts'

const STORE = 'pbemu:hardware:v1'

function load(): HardwareState {
  try {
    return cleanHardwareState(JSON.parse(localStorage.getItem(STORE) ?? 'null'))
  } catch {
    return cleanHardwareState(null)
  }
}

/** The settings (changed in place by the tabs; persistHardware() keeps them). */
export const hw: HardwareState = load()

/** What the Controls tab's inputs do to their pins now (a pressed button, an analog or touch level). */
const fromInputs = new Map<number, { digital?: number; analog?: number; touch?: number }>()
let shake: number[] | null = null
const listeners = new Set<() => void>()

export function persistHardware(): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(hw))
  } catch {
    /* storage blocked */
  }
}

/** Hand the readings to the emulator: the settings, a shake in progress, and the inputs' pins on top. */
export function applyHardware(save = true): void {
  const h = hardwareFor(hw, shake ? { shake } : undefined)
  for (const [pin, v] of fromInputs) h.pins.set(pin, { ...(h.pins.get(pin) ?? {}), ...v })
  emu.hardware = h
  if (save) persistHardware()
  for (const fn of listeners) fn()
}

/** The board the emulator is (which pins it has). */
export const boardModel = () => hw.model

export function setShake(s: number[] | null): void {
  shake = s
  applyHardware(false)
}

/** Set what the inputs do to their pins (the Controls tab, whenever an input changes). */
export function setInputPins(pins: Map<number, { digital?: number; analog?: number; touch?: number }>): void {
  fromInputs.clear()
  for (const [k, v] of pins) fromInputs.set(k, v)
  applyHardware(false)
}

/** Told after the hardware changes (the board, a pin, an input level). */
export function onHardwareChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
