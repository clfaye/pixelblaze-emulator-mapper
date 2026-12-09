// Comparing the emulator's and a Pixelblaze's pattern settings for Send to Pixelblaze / Send to emulator
// (playlistSync.ts). No page or device here, so it can be tested on its own.
//
// The emulator keeps each control as a list of numbers (a slider [0.5], a colour picker [h, s, v]); a Pixelblaze
// keeps a slider as a plain number and a picker as a list, and rounds to 4 decimals (seen on firmware 3.70).

import type { DeviceControls } from './bridge.ts'
import { PALETTE_KEY, SPEED_KEY } from './fw4Controls.ts'

/** Two control values count as the same when they differ less than the device's rounding. */
export const SAME = 0.0005

/** The controls a pattern's code exports (sliderSpeed, hsvPickerColor, ...). */
export function controlNames(source: string): Set<string> {
  const names = new Set<string>()
  for (const m of source.matchAll(
    /export\s+function\s+((?:slider|hsvPicker|rgbPicker|toggle|trigger|inputNumber)\w*)/g
  ))
    names.add(m[1]!)
  return names
}

/** The emulator's saved controls for a pattern in the device's shape, limited to controls its code still has. */
export function toDevice(saved: Record<string, number[]> | undefined, source: string, fw4 = false): DeviceControls {
  const names = controlNames(source)
  // Firmware 4 keeps each pattern's speed and palette override with its controls, under reserved names.
  if (fw4) for (const n of [SPEED_KEY, PALETTE_KEY]) names.add(n)
  const out: DeviceControls = {}
  for (const [name, args] of Object.entries(saved ?? {})) {
    if (!names.has(name) || !Array.isArray(args) || !args.length) continue
    out[name] = args.length === 1 ? args[0]! : args.slice()
  }
  return out
}

/** A device's control values in the emulator's shape. */
export function fromDevice(values: DeviceControls): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const [name, v] of Object.entries(values)) {
    if (typeof v === 'number') out[name] = [v]
    else if (Array.isArray(v) && v.every((x) => typeof x === 'number')) out[name] = v.slice()
  }
  return out
}

const same = (a: number | number[] | undefined, b: number | number[] | undefined): boolean => {
  const x = typeof a === 'number' ? [a] : a
  const y = typeof b === 'number' ? [b] : b
  if (!x || !y || x.length !== y.length) return false
  return x.every((v, i) => Math.abs(v - y[i]!) < SAME)
}

/** The controls the device must be given so it matches ``want`` (the ones it lacks or has differently). The
 * device's other controls stay as they are. Empty when it already matches. */
export function controlsToWrite(want: DeviceControls, have: DeviceControls): string[] {
  return Object.keys(want).filter((name) => !same(want[name], have[name]))
}

/** Do the emulator's saved controls (``saved``) differ from the device's (``have``), for controls the code has? */
export function libraryControlsDiffer(
  saved: Record<string, number[]> | undefined,
  have: DeviceControls,
  source: string
): boolean {
  const names = controlNames(source)
  const mine = toDevice(saved, source)
  for (const name of names) if (!same(mine[name], have[name]) && (name in mine || name in have)) return true
  return false
}

/** Playlist entries for the device from the emulator's seconds (1 second to 24 hours each). */
export const toDeviceMs = (seconds: number): number => Math.round(Math.min(86400, Math.max(1, seconds)) * 1000)
