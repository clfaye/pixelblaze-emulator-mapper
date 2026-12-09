// Firmware 4's built-in palettes (setPaletteFrom, paletteCount and the palette override), and the colour at a point
// of a palette.
//
// The device names these 11 palettes, but its reference doesn't give their colours: these gradients are made up
// to fit the names, as stand-ins until the device's real ones are read (see the measurements in the firmware 4
// notes). Each is position, r, g, b quadruples (all 0..1), the same layout as setPalette's array.

export interface NamedPalette {
  name: string
  stops: number[]
}

export const BUILTIN_PALETTES: NamedPalette[] = [
  { name: 'Fire', stops: [0, 0, 0, 0, 0.25, 0.5, 0, 0, 0.5, 1, 0.25, 0, 0.75, 1, 0.7, 0, 1, 1, 1, 0.6] },
  {
    name: 'Ocean',
    stops: [0, 0, 0, 0.15, 0.3, 0, 0.15, 0.5, 0.6, 0, 0.55, 0.8, 0.85, 0.2, 0.85, 0.9, 1, 0.8, 1, 1],
  },
  {
    name: 'Forest',
    stops: [0, 0.02, 0.1, 0, 0.35, 0.05, 0.35, 0.05, 0.6, 0.3, 0.55, 0.1, 0.8, 0.55, 0.45, 0.1, 1, 0.8, 0.9, 0.3],
  },
  {
    name: 'Sunset',
    stops: [0, 0.15, 0, 0.3, 0.3, 0.6, 0, 0.45, 0.55, 1, 0.2, 0.2, 0.8, 1, 0.55, 0, 1, 1, 0.85, 0.3],
  },
  { name: 'Glow in the Dark', stops: [0, 0, 0, 0, 0.5, 0.1, 0.5, 0.1, 0.8, 0.4, 1, 0.3, 1, 0.8, 1, 0.6] },
  {
    name: 'Galaxy',
    stops: [0, 0, 0, 0.1, 0.3, 0.25, 0, 0.5, 0.55, 0.6, 0.1, 0.7, 0.8, 0.2, 0.3, 0.9, 1, 0.9, 0.85, 1],
  },
  { name: 'Milky Way', stops: [0, 0.02, 0.02, 0.08, 0.4, 0.3, 0.3, 0.5, 0.7, 0.75, 0.7, 0.8, 1, 1, 0.95, 0.85] },
  {
    name: 'Black Hole',
    stops: [0, 0, 0, 0, 0.6, 0.05, 0, 0.1, 0.8, 0.8, 0.3, 0, 0.92, 1, 0.75, 0.3, 1, 1, 1, 1],
  },
  { name: 'Tulips', stops: [0, 1, 0, 0.2, 0.25, 1, 0.4, 0.6, 0.5, 1, 0.85, 0, 0.75, 0.6, 0, 0.6, 1, 1, 0, 0.2] },
  { name: 'Neon', stops: [0, 1, 0, 0.6, 0.33, 0, 1, 1, 0.66, 0.6, 1, 0, 1, 1, 0, 0.6] },
  {
    name: 'Rainbow',
    stops: [0, 1, 0, 0, 1 / 6, 1, 1, 0, 2 / 6, 0, 1, 0, 3 / 6, 0, 1, 1, 4 / 6, 0, 0, 1, 5 / 6, 1, 0, 1, 1, 1, 0, 0],
  },
]

/**
 * The colour at position v (0..1, already wrapped) of a palette given as position, r, g, b quadruples: linear
 * between the stops around v, the first stop's colour before it and the last one's after. Same rule as the
 * emulator's paint() in firmware 3 mode.
 */
export function paletteAt(p: number[], v: number, out: number[]): number[] {
  if (p.length < 4) {
    out[0] = out[1] = out[2] = 0
    return out
  }
  let k = 0
  while (k + 4 < p.length && p[k + 4] <= v) k += 4
  const next = k + 4 < p.length ? k + 4 : k
  const span = p[next] - p[k]
  const t = next === k || span <= 0 ? 0 : Math.max(0, Math.min(1, (v - p[k]) / span))
  out[0] = p[k + 1] + (p[next + 1] - p[k + 1]) * t
  out[1] = p[k + 2] + (p[next + 2] - p[k + 2]) * t
  out[2] = p[k + 3] + (p[next + 3] - p[k + 3]) * t
  return out
}
