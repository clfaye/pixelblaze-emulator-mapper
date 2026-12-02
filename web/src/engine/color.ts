// Color conversion shared by the runtime and the UI.

/** HSV (all 0..1, hue wraps) -> RGB 0..1, the standard hexcone model Pixelblaze uses. */
export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  h = h - Math.floor(h)
  s = s < 0 ? 0 : s > 1 ? 1 : s
  v = v < 0 ? 0 : v > 1 ? 1 : v
  const h6 = h * 6
  const i = Math.floor(h6) % 6
  const f = h6 - Math.floor(h6)
  const p = v * (1 - s),
    q = v * (1 - s * f),
    t = v * (1 - s * (1 - f))
  switch (i) {
    case 0:
      return [v, t, p]
    case 1:
      return [q, v, p]
    case 2:
      return [p, v, t]
    case 3:
      return [p, q, v]
    case 4:
      return [t, p, v]
    default:
      return [v, p, q]
  }
}
