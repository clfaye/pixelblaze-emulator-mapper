// Firmware 4's built-in palettes (setPaletteFrom, paletteCount and the palette override), and the colour at a point
// of a palette.
//
// Ids, names and colour stops as read from a real Pixelblaze on firmware 4.0 (its web page's built-in palette list).
// Each is position, r, g, b quadruples (all 0..1), the same layout as setPalette's array. User palettes on the
// device get ids 1000 and up; the emulator has none.

export interface NamedPalette {
  id: number
  name: string
  stops: number[]
}

// prettier-ignore
export const BUILTIN_PALETTES: NamedPalette[] = [
  { id: 0, name: 'Fire', stops: [0, 0, 0, 0, 0.2, 1, 0, 0, 0.8, 1, 1, 0, 1, 1, 1, 1] },
  { id: 1, name: 'Ocean', stops: [0, 0.008, 0.251, 0.349, 0.25, 0.008, 0.369, 0.451, 0.5, 0.059, 0.549, 0.549, 0.75, 0.306, 0.624, 0.749, 1, 0.702, 0.878, 0.949] },
  { id: 2, name: 'Forest', stops: [0, 0.184, 0.145, 0.039, 0.09, 0.184, 0.145, 0.039, 0.12, 0.063, 0.149, 0.004, 0.43, 0.129, 0.251, 0.004, 0.8, 0.38, 0.549, 0.012, 1, 0.824, 0.851, 0.094] },
  { id: 3, name: 'Sunset', stops: [0, 0.122, 0.039, 0.161, 0.25, 0.404, 0.369, 0.62, 0.5, 0.651, 0.2, 0.365, 0.75, 0.949, 0.561, 0.086, 1, 0.949, 0.733, 0.086] },
  { id: 4, name: 'Glow in the Dark', stops: [0, 0, 0, 0, 0.125, 0.02, 0.067, 0.949, 0.25, 0, 0, 0, 0.375, 0.886, 0.141, 0.525, 0.5, 0, 0, 0, 0.625, 0.016, 0.851, 0.31, 0.75, 0, 0, 0, 0.875, 0.949, 0.314, 0.314, 1, 0, 0, 0] },
  { id: 5, name: 'Galaxy', stops: [0, 0.047, 0.106, 0.192, 0.143, 0.247, 0.035, 0.251, 0.286, 0.208, 0.153, 0.549, 0.429, 0.345, 0.286, 0.749, 0.571, 0.173, 0.365, 0.749, 0.714, 0.063, 0.341, 0.451, 0.857, 0.102, 0.639, 0.851, 1, 0.078, 0.71, 0.851] },
  { id: 6, name: 'Milky Way', stops: [0, 0.051, 0.051, 0.051, 0.143, 0.012, 0.114, 0.251, 0.286, 0.027, 0.2, 0.349, 0.429, 0.114, 0.224, 0.451, 0.571, 0.247, 0.435, 0.549, 0.714, 0.357, 0.455, 0.651, 0.857, 0.663, 0.655, 0.851, 1, 0.89, 0.847, 0.949] },
  { id: 7, name: 'Black Hole', stops: [0, 0, 0, 0, 0.22, 0, 0, 0, 0.4, 0.251, 0.263, 0.271, 0.57, 0.549, 0.271, 0.169, 0.88, 0.851, 0.6, 0.545, 1, 0.949, 0.839, 0.741] },
  { id: 8, name: 'Tulips', stops: [0, 0.184, 0.278, 0.067, 0.3, 0.404, 0.518, 0.004, 0.5, 0.608, 0.004, 0.227, 0.75, 0.651, 0.012, 0.012, 0.9, 0.945, 0.631, 0.098, 1, 0.961, 0.631, 0.098] },
  { id: 9, name: 'Neon', stops: [0, 0, 0, 0, 0.14, 0.902, 0.263, 0.133, 0.167, 0.976, 0.827, 0.608, 0.19, 0.902, 0.263, 0.133, 0.333, 0, 0, 0, 0.48, 0, 0.412, 0.91, 0.5, 0.424, 0.839, 0.984, 0.52, 0, 0.412, 0.91, 0.667, 0, 0, 0, 0.81, 0.373, 0.184, 0.71, 0.833, 0.824, 0.675, 0.949, 0.86, 0.373, 0.184, 0.71, 1, 0, 0, 0] },
  { id: 10, name: 'Rainbow', stops: [0, 1, 0, 0, 0.15, 1, 0.533, 0, 0.3, 1, 0.918, 0, 0.45, 0, 1, 0.251, 0.66, 0, 0.298, 1, 0.9, 0.682, 0, 1, 1, 1, 0, 0] },
]

/** The device's palette-cycling settings (Settings: paletteTimer seconds 0.5..600, paletteBlendMs 0..5000) at their
 * defaults, used when the palette override is -1 (cycle through the enabled palettes). */
export const PALETTE_TIMER_S = 10
export const PALETTE_BLEND_MS = 0

/**
 * The palettes the emulator has, like a device's palette list: ``all`` (built-ins, then the user's with ids 1000 and
 * up) for the override by id, ``enabled`` for cycling, setPaletteFrom and paletteCount, and the cycling times.
 * Shared by every emulator in the page (palettes are a device setting, not a pattern's); set with setPaletteSet.
 */
export interface PaletteSet {
  all: NamedPalette[]
  enabled: NamedPalette[]
  timerS: number
  blendMs: number
}

export const paletteSet: PaletteSet = {
  all: BUILTIN_PALETTES,
  enabled: BUILTIN_PALETTES,
  timerS: PALETTE_TIMER_S,
  blendMs: PALETTE_BLEND_MS,
}

/** Change the emulator's palettes (omitted parts stay). With none enabled, cycling and setPaletteFrom paint black,
 * as nothing is there to pick. The device clamps the times to 0.5..600 s and 0..5000 ms; so does this. */
export function setPaletteSet(next: Partial<PaletteSet>): void {
  Object.assign(paletteSet, next)
  const t = Number(paletteSet.timerS)
  paletteSet.timerS = Number.isFinite(t) ? Math.max(0.5, Math.min(600, t)) : PALETTE_TIMER_S
  const b = Number(paletteSet.blendMs)
  paletteSet.blendMs = Number.isFinite(b) ? Math.max(0, Math.min(5000, b)) : PALETTE_BLEND_MS
}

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

const tmp = [0, 0, 0]
/**
 * The palette override's colour at v. ``override``: null off (returns null), -1 cycling through the enabled
 * palettes (one every timerS seconds of ``ms``, blending into the next over the last blendMs), n a palette id.
 */
export function overrideColor(
  override: number | null,
  ms: number,
  v: number,
  out: number[],
  set: PaletteSet = paletteSet
): number[] | null {
  if (override === null) return null
  if (override >= 0) {
    const p = set.all.find((x) => x.id === override)
    return p ? paletteAt(p.stops, v, out) : null
  }
  const list = set.enabled
  const n = list.length
  if (!n) {
    out[0] = out[1] = out[2] = 0
    return out
  }
  const period = set.timerS * 1000
  const blendMs = Math.min(set.blendMs, period)
  const step = Math.floor(ms / period)
  const i = ((step % n) + n) % n
  paletteAt(list[i].stops, v, out)
  const into = ms - step * period - (period - blendMs)
  if (blendMs > 0 && into > 0 && n > 1) {
    const t = into / blendMs
    paletteAt(list[(i + 1) % n].stops, v, tmp)
    for (let c = 0; c < 3; c++) out[c] += (tmp[c] - out[c]) * t
  }
  return out
}
