// Firmware 4's speed and palette override, kept per pattern as two reserved control values, the way the device keeps
// them: it sends "__speed" (0.2..5, default 1) and "__palette" (null off, -1 cycle through the palettes, n >= 0 that
// palette's id) with its ordinary setControls message. Here they sit in state.controls[pattern] next to the
// pattern's own controls, as one-number argument lists (__palette absent = off), so syncing controls with a
// Pixelblaze can copy them like any other control. No page here, so it can be tested on its own.

import { SPEED_MAX, SPEED_MIN } from '../engine/emulator.ts'

export const SPEED_KEY = '__speed'
export const PALETTE_KEY = '__palette'

type Controls = Record<string, number[]>

/** The device page's logarithmic slider: position 0..1 -> speed 5^(2s-1) (0.2x .. 5x, 1x in the middle). */
export const speedFromSlider = (s: number): number => Math.pow(5, 2 * Math.max(0, Math.min(1, s)) - 1)
export const sliderFromSpeed = (v: number): number => (Math.log(clampSpeed(v)) / Math.log(5) + 1) / 2
export const clampSpeed = (v: number): number => (Number.isFinite(v) ? Math.max(SPEED_MIN, Math.min(SPEED_MAX, v)) : 1)

/** The speed and palette override saved for a pattern (defaults: 1x, off). */
export function fw4Extras(controls: Controls | undefined): { speed: number; palette: number | null } {
  const s = controls?.[SPEED_KEY]?.[0]
  const p = controls?.[PALETTE_KEY]?.[0]
  return {
    speed: typeof s === 'number' ? clampSpeed(s) : 1,
    palette: typeof p === 'number' && Number.isInteger(p) && p >= -1 ? p : null,
  }
}

/** Put them on an emulator (in firmware 3 mode the emulator ignores them). */
export function applyFw4Extras(
  emu: { speed: number; paletteOverride: number | null },
  controls: Controls | undefined
): void {
  const x = fw4Extras(controls)
  emu.speed = x.speed
  emu.paletteOverride = x.palette
}

/** Set one in a pattern's controls: speed 1 and palette null are the defaults and leave no entry. */
export function setFw4Extra(
  controls: Controls,
  key: typeof SPEED_KEY | typeof PALETTE_KEY,
  value: number | null
): void {
  if (key === SPEED_KEY) {
    const v = value === null ? 1 : clampSpeed(value)
    if (Math.abs(v - 1) < 1e-9) delete controls[key]
    else controls[key] = [Math.round(v * 10000) / 10000]
  } else if (value === null) delete controls[key]
  else controls[key] = [value]
}

/** Is this a reserved firmware 4 entry rather than one of the pattern's own controls? */
export const isFw4Extra = (name: string): boolean => name === SPEED_KEY || name === PALETTE_KEY
