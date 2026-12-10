// The Mapper's Layout and Coordinates views (firmware 4): pasted, tab-separated tables that become a map, worked out
// the way the device's page does. Layout: a grid of LED indices, each placed at its column and row. Coordinates: one
// row per LED, "index, x, y" (this app also takes a fourth number, z, for a 3D map). Missing indices stop the map
// from being applied; duplicates are allowed (the last one wins). No page here, so it can be tested on its own.

export interface TableMap {
  points: (number[] | undefined)[] // by LED index
  count: number // rows or cells read
  maxIndex: number
  duplicates: number[]
  gaps: number[] // indices below the largest with no point
}

export type Tone = 'muted' | 'success' | 'warning' | 'error'

function collect(entries: { index: number; point: number[] }[]): TableMap {
  const seen = new Set<number>()
  const duplicates: number[] = []
  let maxIndex = -1
  for (const { index } of entries) {
    if (seen.has(index)) duplicates.push(index)
    seen.add(index)
    if (index > maxIndex) maxIndex = index
  }
  const points: (number[] | undefined)[] = new Array(maxIndex + 1)
  for (const { index, point } of entries) points[index] = point
  const gaps: number[] = []
  for (let i = 0; i <= maxIndex; i++) if (points[i] === undefined) gaps.push(i)
  return { points, count: entries.length, maxIndex, duplicates, gaps }
}

/** A grid of LED indices: x is the column, y the row (counting down from the top line, as the device does). */
export function parseLayout(text: string): TableMap {
  const entries: { index: number; point: number[] }[] = []
  text.split('\n').forEach((line, y) => {
    line.split('\t').forEach((cell, x) => {
      const index = parseInt(cell, 10)
      if (!Number.isNaN(index) && index >= 0) entries.push({ index, point: [x, y] })
    })
  })
  return collect(entries)
}

/** Rows of index, x, y (and optionally z); other rows (a header, notes) are skipped. */
export function parseCoordinates(text: string): TableMap {
  const entries: { index: number; point: number[] }[] = []
  for (const line of text.split('\n')) {
    const cells = line.split('\t')
    const index = parseInt(cells[0] ?? '', 10)
    const x = parseFloat(cells[1] ?? '')
    const y = parseFloat(cells[2] ?? '')
    const z = parseFloat(cells[3] ?? '')
    if (Number.isNaN(index) || index < 0 || Number.isNaN(x) || Number.isNaN(y)) continue
    entries.push({ index, point: Number.isNaN(z) ? [x, y] : [x, y, z] })
  }
  // A map is all 2D or all 3D: when some rows have z, the others sit at z = 0.
  if (entries.some((e) => e.point.length === 3)) for (const e of entries) if (e.point.length === 2) e.point.push(0)
  return collect(entries)
}

/** The map's points, or null when there is nothing or an index is missing. */
export function tableMapPoints(t: TableMap): number[][] | null {
  return t.count > 0 && t.gaps.length === 0 ? t.points.filter((p): p is number[] => p !== undefined) : null
}

function list(n: number[]): string {
  return n.length <= 20 ? n.join(', ') : `${n.slice(0, 20).join(', ')}, and ${n.length - 20} more`
}

/** The status line over the table, in the device's words. */
export function tableStatus(t: TableMap): { tone: Tone; text: string } {
  if (t.count === 0) return { tone: 'muted', text: 'Paste tab-separated data below, or load the example.' }
  const notes: string[] = []
  if (t.gaps.length) notes.push(`Missing ${t.gaps.length > 1 ? 'indices' : 'index'}: ${list(t.gaps)}.`)
  if (t.duplicates.length)
    notes.push(
      `Duplicate ${t.duplicates.length > 1 ? 'indices' : 'index'}: ${list(t.duplicates)} (last one pasted wins).`
    )
  const n = (t.maxIndex + 1).toLocaleString()
  if (t.gaps.length) return { tone: 'error', text: 'Map not applied. ' + notes.join(' ') }
  if (t.duplicates.length) return { tone: 'warning', text: `${n} pixels mapped and live. ` + notes.join(' ') }
  return { tone: 'success', text: `${n} pixels mapped and live.` }
}

// The device's examples: a 110-LED sign, as a grid and as a table.
export const LAYOUT_EXAMPLE = [
  '\t0\t1\t2\t3\t4\t5\t6\t\t7\t8\t9\t10\t11\t12\t13\t',
  '30\t29\t28\t27\t26\t25\t24\t23\t22\t21\t20\t19\t18\t17\t16\t15\t14',
  '31\t32\t33\t34\t35\t36\t37\t38\t39\t40\t41\t42\t43\t44\t45\t46\t47',
  '64\t63\t62\t61\t60\t59\t58\t57\t56\t55\t54\t53\t52\t51\t50\t49\t48',
  '65\t66\t67\t68\t69\t70\t71\t72\t73\t74\t75\t76\t77\t78\t79\t80\t81',
  '97\t96\t95\t94\t93\t92\t91\t90\t\t89\t88\t87\t86\t85\t84\t83\t82',
  '\t98\t99\t100\t101\t102\t103\t\t\t\t104\t105\t106\t107\t108\t109',
].join('\n')

/** The same sign as index, x, y rows (with a header row, which is skipped). */
export function coordinatesExample(): string {
  const rows = ['i\tx\ty']
  const grid = parseLayout(LAYOUT_EXAMPLE)
  grid.points.forEach((p, i) => {
    if (p) rows.push(`${i}\t${p[0]}\t${p[1]}`)
  })
  return rows.join('\n')
}
