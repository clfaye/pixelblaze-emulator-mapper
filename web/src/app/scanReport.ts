// Map from videos: the report after a map is built, in the same words and colours as the Coverage view and the
// weak-spot pictures. No page here, so it can be tested on its own.
//
//   green   found by two or more clips: located where their sight lines meet (solid)
//   blue    found by one clip only: placed on that clip's sight line, where the wire passes between found neighbours
//   yellow  filled in: not found in any clip, spaced evenly between found neighbours
//   red     never seen: not found and no found neighbours to fill it in between

/** Status values from the solver (solver/result.py Placement). */
export const FOUND = 1
export const FILLED_IN = 2
export const NEVER_SEEN = 3

/** The colour (RGB, 0..1) each kind of LED has in the Coverage view. */
export const COVERAGE = {
  found: [0.1, 0.85, 0.2],
  oneClip: [0.15, 0.45, 1],
  filledIn: [1, 0.85, 0],
  neverSeen: [1, 0.1, 0.1],
} as const

/** The kind of an LED: 0 found by two or more clips, 1 found by one clip only, 2 filled in, 3 never seen. */
export function kindOf(status: number, views: number): 0 | 1 | 2 | 3 {
  if (status === FOUND) return views >= 2 ? 0 : 1
  return status === FILLED_IN ? 2 : 3
}

/** Runs of consecutive LED numbers: [[first, last], ...]. */
export function runs(ids: number[]): [number, number][] {
  const out: [number, number][] = []
  for (const i of ids) {
    const last = out[out.length - 1]
    if (last && i === last[1] + 1) last[1] = i
    else out.push([i, i])
  }
  return out
}

const range = ([a, b]: [number, number]) => (a === b ? `LED ${a}` : `LEDs ${a}–${b}`)

/** "LEDs 120–125, 300–310 and 400", at most ``max`` runs ("and 3 more places"). */
export function listRuns(rs: [number, number][], max = 6): string {
  const one = rs.length === 1 && rs[0]![0] === rs[0]![1]
  const parts = rs.slice(0, max).map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`))
  const more = rs.length - max
  const body =
    more > 0
      ? `${parts.join(', ')} and ${more} more place${more === 1 ? '' : 's'}`
      : parts.length <= 1
        ? parts.join('')
        : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  return `${one ? 'LED' : 'LEDs'} ${body}`
}

/** Where never-seen LEDs are and how each run was placed. */
function describeNeverSeen(rs: [number, number][], firstFound: number, lastFound: number): string[] {
  return rs.map(([a, b]) => {
    const which = range([a, b])
    if (b < firstFound)
      return `${which}: at the start of the strip, before the first found LED; placed at LED ${firstFound}'s position.`
    if (a > lastFound)
      return `${which}: at the end of the strip, after the last found LED; placed at LED ${lastFound}'s position.`
    return `${which}: in the middle, a gap too long (or too wide) to fill in; placed on a straight line between LEDs ${a - 1} and ${b + 1}, so likely off.`
  })
}

export interface ReportInput {
  mode: '2d' | '3d'
  clips: number
  status: number[]
  views: number[]
  lastSeen: number // the highest LED any clip found
  rmsPx: number
}

/** The report's lines (HTML), each kind with its colour swatch. */
export function buildReport(r: ReportInput): string[] {
  const n = r.lastSeen + 1 // LEDs after the last one any clip saw are most likely not there (said separately)
  const ids: number[][] = [[], [], [], []]
  for (let i = 0; i < n; i++) ids[kindOf(r.status[i] ?? NEVER_SEEN, r.views[i] ?? 0)]!.push(i)
  const found = ids[0]!.length + ids[1]!.length
  const pct = (k: number) => `${Math.round((100 * k) / Math.max(1, n))}%`
  const swatch = (c: readonly number[]) =>
    `<span class="swatch" style="background: rgb(${c.map((v) => Math.round(v * 255)).join(', ')})"></span>`
  const allFound = [...ids[0]!, ...ids[1]!].sort((a, b) => a - b)
  const lines = [
    `<b>${r.mode === '3d' ? '3D' : '2D'} map built</b> from ${r.clips} clip${r.clips === 1 ? '' : 's'}. ` +
      `<b>Found ${found} of ${n} LEDs</b> (${pct(found)}):`,
    `${swatch(COVERAGE.found)} <b>${ids[0]!.length}</b> found by two or more clips: located where their sight lines meet. Solid.`,
  ]
  if (ids[1]!.length)
    lines.push(
      `${swatch(COVERAGE.oneClip)} <b>${ids[1]!.length}</b> found by one clip only: placed on that clip's sight line, where the wire passes between found neighbours. Less certain (weak).`
    )
  if (ids[2]!.length)
    lines.push(
      `${swatch(COVERAGE.filledIn)} <b>${ids[2]!.length}</b> filled in: not found in any clip, spaced evenly between found neighbours (weak): ${listRuns(runs(ids[2]!))}.`
    )
  if (ids[3]!.length) {
    const rs = runs(ids[3]!)
    lines.push(
      `${swatch(COVERAGE.neverSeen)} <b>${ids[3]!.length}</b> never seen, with no found neighbours to fill ${ids[3]!.length === 1 ? 'it' : 'them'} in between (weak):`,
      ...describeNeverSeen(rs, allFound[0] ?? 0, allFound[allFound.length - 1] ?? 0)
        .slice(0, 6)
        .map((t) => `&nbsp;&nbsp;· ${t}`),
      ...(rs.length > 6 ? [`&nbsp;&nbsp;· and ${rs.length - 6} more places.`] : [])
    )
  }
  if (r.mode === '3d')
    lines.push(
      `Fit error ${r.rmsPx.toFixed(2)} px: how far, on average, the found LEDs land from where the clips saw them (a few pixels is good; tens of pixels means something went wrong).`
    )
  if (ids[1]!.length + ids[2]!.length + ids[3]!.length)
    lines.push(
      'To firm up the weak (blue, yellow and red) LEDs, film another clip from where they face: <b>Weak spots</b> below shows where they are, on the clip that sees them best.'
    )
  return lines
}
