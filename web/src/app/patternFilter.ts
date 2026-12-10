// The Patterns tab's search ("Search by name or code", as on firmware 4's page) and playlist reordering, without a
// page, so they can be tested on their own.

/** Does a pattern match the search text? Case is ignored; a blank search matches everything. The code is searched
 * when it is known (a Pixelblaze pattern not downloaded yet is matched by name only). */
export function matchesSearch(name: string, source: string | undefined, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return name.toLowerCase().includes(q) || (source !== undefined && source.toLowerCase().includes(q))
}

/** A copy of ``list`` with the item at ``from`` moved to ``to`` (both clamped to the list). */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice()
  if (from < 0 || from >= next.length) return next
  const [it] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(next.length, to)), 0, it!)
  return next
}

/** While dragging a playlist row: the place it would drop at, from the pointer's height and the rows' middles. */
export function dropIndex(pointerY: number, middles: readonly number[], from: number): number {
  let to = 0
  for (let k = 0; k < middles.length; k++) if (k !== from && pointerY > middles[k]!) to++
  return to
}

/** Firmware 4's playlist holds at most this many entries. */
export const PLAYLIST_MAX = 64

/** The device's way of picking a stored preview's column for an LED (100 columns, any number of LEDs). */
export const previewColumn = (index: number, pixels: number, width: number): number =>
  Math.min(width - 1, Math.floor(((index + 0.5) * width) / Math.max(1, pixels)))
