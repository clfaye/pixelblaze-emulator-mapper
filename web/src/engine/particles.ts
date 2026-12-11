// Firmware 4's particles: "a fixed-size table of positions and radii that the pattern owns and writes every
// frame, plus a native spatial grid rebuilt from that data". Values are plain numbers (firmware 4 mode only).
//
// Not documented, chosen here: at most MAX_INSTANCES instances of at most MAX_COUNT particles (more gives -1);
// the grid's cell size is the largest radius at the last build, so a query only looks at the 3^dims cells around
// the point; a particle that moved more than a cell since the build can be missed (the device says queries use the
// grid from the last build).

export const MAX_INSTANCES = 16
export const MAX_COUNT = 10000

type Num = unknown
type Callback = (...args: number[]) => unknown

interface Instance {
  dims: number
  x: Num[]
  y: Num[]
  z: Num[]
  r: Num[]
  /** Radii at the last build (the device uses the grid's radius from then). */
  builtR: Float64Array
  cell: number
  grid: Map<number, number[]> | null
}

const n = (v: Num): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const key = (ix: number, iy: number, iz: number): number =>
  (Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) | 0

export class Particles {
  private list: Instance[] = []

  reset(): void {
    this.list = []
  }

  create(maxCount: number, dims: number): number {
    const count = Math.trunc(maxCount)
    const d = Math.trunc(dims)
    if (!(count >= 1 && count <= MAX_COUNT) || d < 1 || d > 3 || this.list.length >= MAX_INSTANCES) return -1
    const zeros = () => new Array<Num>(count).fill(0)
    this.list.push({
      dims: d,
      x: zeros(),
      y: d >= 2 ? zeros() : [],
      z: d >= 3 ? zeros() : [],
      r: zeros(),
      builtR: new Float64Array(count),
      cell: 0,
      grid: null,
    })
    return this.list.length - 1
  }

  get(p: number): Instance | null {
    return this.list[Math.trunc(p)] ?? null
  }

  /** The instance's own array (0 when the handle or axis isn't there). */
  array(p: number, which: 'x' | 'y' | 'z' | 'r'): Num[] | 0 {
    const it = this.get(p)
    if (!it) return 0
    if ((which === 'y' && it.dims < 2) || (which === 'z' && it.dims < 3)) return 0
    return it[which]
  }

  build(p: number): void {
    const it = this.get(p)
    if (!it) return
    let maxR = 0
    for (let i = 0; i < it.r.length; i++) {
      const r = n(it.r[i])
      it.builtR[i] = r > 0 ? r : 0
      if (r > maxR) maxR = r
    }
    it.cell = maxR
    if (maxR <= 0) {
      it.grid = null
      return
    }
    const grid = new Map<number, number[]>()
    for (let i = 0; i < it.r.length; i++) {
      if (it.builtR[i] <= 0) continue
      const k = key(
        Math.floor(n(it.x[i]) / maxR),
        it.dims >= 2 ? Math.floor(n(it.y[i]) / maxR) : 0,
        it.dims >= 3 ? Math.floor(n(it.z[i]) / maxR) : 0
      )
      const cell = grid.get(k)
      if (cell) cell.push(i)
      else grid.set(k, [i])
    }
    it.grid = grid
  }

  /** Visit every particle whose radius covers the point: (index, distance, radius, dx, dy, dz). */
  private each(
    p: number,
    coords: number[],
    fn: (i: number, d: number, r: number, dx: number, dy: number, dz: number) => boolean | void
  ): void {
    const it = this.get(p)
    if (!it || !it.grid) return
    const c = [0, 1, 2].map((k) => (k < coords.length && typeof coords[k] === 'number' ? coords[k] : 0.5))
    const cell = it.cell
    const base = c.map((v) => Math.floor(v / cell))
    const span = [1, it.dims >= 2 ? 1 : 0, it.dims >= 3 ? 1 : 0]
    const seen = new Set<number>()
    for (let a = -span[0]; a <= span[0]; a++)
      for (let b = -span[1]; b <= span[1]; b++)
        for (let e = -span[2]; e <= span[2]; e++) {
          const list = it.grid.get(key(base[0] + a, it.dims >= 2 ? base[1] + b : 0, it.dims >= 3 ? base[2] + e : 0))
          if (!list) continue
          for (const i of list) {
            if (seen.has(i)) continue // two cells can share a hash key
            seen.add(i)
            const r = it.builtR[i]
            const dx = n(it.x[i]) - c[0]
            const dy = it.dims >= 2 ? n(it.y[i]) - c[1] : 0
            const dz = it.dims >= 3 ? n(it.z[i]) - c[2] : 0
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
            if (d < r && fn(i, d, r, dx, dy, dz) === true) return
          }
        }
  }

  query(p: number, cb: Callback, coords: number[]): number {
    let best = -Infinity
    this.each(p, coords, (i, d, r, dx, dy, dz) => {
      const v = cb(i, d, r, dx, dy, dz)
      const x = typeof v === 'number' ? v : 0
      if (x > best) best = x
    })
    return best === -Infinity ? 0 : best
  }

  /** The nearest covering particle's falloff, as the documentation describes it (0 when none covers the point). */
  proximity(p: number, coords: number[]): number {
    let nearest = Infinity
    let falloff = 0
    this.each(p, coords, (_i, d, r) => {
      if (d < nearest) {
        nearest = d
        falloff = 1 - (d * d) / (r * r)
      }
    })
    return falloff
  }

  density(p: number, limit: number, coords: number[]): number {
    let sum = 0
    this.each(p, coords, (_i, d, r) => {
      sum += 1 - (d * d) / (r * r)
      return sum >= limit
    })
    return Math.min(sum, limit)
  }
}
