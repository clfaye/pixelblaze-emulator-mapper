// Pixel layouts for the emulator: presets, and parsing of user maps (JSON or a mapper function).

export type LayoutKind = 'strip' | 'matrix' | 'ring' | 'cube' | 'spiral' | 'custom'

export interface Layout {
  kind: LayoutKind
  pixelCount: number
  /** null means a plain strip with no map (render() only). */
  map: number[][] | null
  /** How to draw it: '1d' strip rows, '2d' flat, '3d' orbit view. */
  view: '1d' | '2d' | '3d'
}

export function presetLayout(kind: Exclude<LayoutKind, 'custom'>, pixelCount: number): Layout {
  const n = Math.max(1, Math.floor(pixelCount))
  if (kind === 'strip') return { kind, pixelCount: n, map: null, view: '1d' }
  if (kind === 'matrix') {
    // Serpentine (zigzag) wiring, as most LED matrices are wired.
    const w = Math.max(1, Math.round(Math.sqrt(n * 2)))
    const map: number[][] = []
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / w)
      const col = i % w
      map.push([row % 2 ? w - 1 - col : col, row])
    }
    return { kind, pixelCount: n, map, view: '2d' }
  }
  if (kind === 'ring') {
    const map: number[][] = []
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      map.push([Math.cos(a), Math.sin(a)])
    }
    return { kind, pixelCount: n, map, view: '2d' }
  }
  if (kind === 'cube') {
    const s = Math.max(1, Math.round(Math.cbrt(n)))
    const map: number[][] = []
    for (let i = 0; i < n; i++) {
      const x = i % s
      const y = Math.floor(i / s) % s
      const z = Math.floor(i / (s * s))
      map.push([y % 2 ? s - 1 - x : x, y, z])
    }
    return { kind, pixelCount: n, map, view: '3d' }
  }
  // spiral: a strip wound around a cone (like a tree)
  const map: number[][] = []
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1)
    const a = t * Math.PI * 2 * 9
    const r = 1 - t * 0.9
    map.push([r * Math.cos(a), t * 2.2, r * Math.sin(a)])
  }
  return { kind, pixelCount: n, map, view: '3d' }
}

/**
 * Parse a user map: a JSON array of [x, y] or [x, y, z], or a Pixelblaze mapper function such
 * as `function (pixelCount) { var map = []; ... return map }` (plain JavaScript, like the
 * Pixelblaze Mapper tab). Returns the map, or throws an Error with a readable message.
 */
export function parseMap(text: string, pixelCount: number): number[][] {
  const t = text.trim()
  if (!t) throw new Error('The map is empty')
  let value: unknown
  if (t.startsWith('[')) {
    try {
      value = JSON.parse(t)
    } catch (e) {
      throw new Error(`Map JSON is invalid: ${(e as Error).message}`)
    }
  } else {
    let fn: unknown
    try {
      // Not strict, like the device's page: its own examples assign undeclared names (`width = 8`, `for (i = 0; …`).
      fn = new Function(`return (${t});`)()
    } catch (e) {
      throw new Error(`Mapper function has a syntax error: ${(e as Error).message}`)
    }
    if (typeof fn !== 'function') throw new Error('Expected a JSON array or a function (pixelCount) { ... }')
    try {
      value = (fn as (n: number) => unknown)(pixelCount)
    } catch (e) {
      throw new Error(`Mapper function failed: ${(e as Error).message}`)
    }
  }
  if (!Array.isArray(value) || value.length === 0) throw new Error('The map must be a non-empty array of points')
  const out: number[][] = []
  for (let i = 0; i < value.length; i++) {
    const p = value[i]
    if (
      !Array.isArray(p) ||
      p.length < 2 ||
      p.length > 3 ||
      p.some((v) => typeof v !== 'number' || !Number.isFinite(v))
    ) {
      throw new Error(`Point ${i} must be [x, y] or [x, y, z] numbers`)
    }
    out.push(p.slice())
  }
  return out
}

export function layoutFromMap(map: number[][]): Layout {
  const is3d = map.some((p) => p.length >= 3) && spread(map, 2) > 1e-9
  return { kind: 'custom', pixelCount: map.length, map, view: is3d ? '3d' : '2d' }
}

function spread(map: number[][], d: number): number {
  let lo = Infinity,
    hi = -Infinity
  for (const p of map) {
    const v = p[d] ?? 0
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi - lo
}
