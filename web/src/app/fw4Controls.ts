// Firmware 4's two controls every pattern can have, as its own web page keeps them: a speed for time() and the
// phasors, and a palette override for paint() and hsv(). They are kept per pattern with its other control values,
// under reserved names, and sent with the same setControls message. No page here, so it can be tested on its own.

/** Speed, 0.2x to 5x, 1 normal. */
export const SPEED = '__speed'
/** Palette override: null off, -1 cycle through the enabled palettes, n >= 0 that palette's id. */
export const PALETTE = '__palette'

export const SPEED_MIN = 0.2
export const SPEED_MAX = 5

/** The built-in palettes of firmware 4.0, by id (user palettes made on the device get ids from 1000). */
export const BUILTIN_PALETTES: [number, string][] = [
  [0, 'Fire'],
  [1, 'Ocean'],
  [2, 'Forest'],
  [3, 'Sunset'],
  [4, 'Glow in the Dark'],
  [5, 'Galaxy'],
  [6, 'Milky Way'],
  [7, 'Black Hole'],
  [8, 'Tulips'],
  [9, 'Neon'],
  [10, 'Rainbow'],
]

/** The speed slider is logarithmic, as on the device's page: position 0..1 is 0.2x..5x, the middle 1x. */
export const speedFromSlider = (s: number): number => Math.pow(SPEED_MAX, 2 * Math.min(1, Math.max(0, s)) - 1)
export const sliderFromSpeed = (v: number): number =>
  (Math.log(Math.min(SPEED_MAX, Math.max(SPEED_MIN, v))) / Math.log(SPEED_MAX) + 1) / 2

/** "1.00x", "0.20x". */
export const speedText = (v: number): string => `${v.toFixed(2)}x`

/** The menu value for a palette setting ('off', 'cycle' or the id as text), and back. */
export function paletteChoice(v: unknown): string {
  if (v === -1) return 'cycle'
  if (typeof v === 'number' && v >= 0) return String(v)
  return 'off'
}
export function paletteValue(choice: string): number | null {
  if (choice === 'cycle') return -1
  if (choice === 'off') return null
  return Number(choice)
}

/** Our own control names (the pattern's sliders and so on) leave these two out. */
export const isReserved = (name: string): boolean => name === SPEED || name === PALETTE
