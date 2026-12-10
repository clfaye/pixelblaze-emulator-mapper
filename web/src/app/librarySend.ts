// Sending library patterns to the connected Pixelblaze: the plain logic behind the Patterns tab's send icon, its
// "Select" mode and the "on Pixelblaze" tag (devicePatterns.ts draws them). No page here, so it can be tested alone.

/** A pattern's code with the differences that don't matter taken out: line endings and spaces at line ends. */
export function normalizeSource(source: string): string {
  return source
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trimEnd()
}

/** Is the code the same, apart from line endings and trailing spaces? */
export const sameSource = (a: string, b: string): boolean => normalizeSource(a) === normalizeSource(b)

/**
 * How a library pattern stands on the connected Pixelblaze: not there, there with the same code, there with
 * different code, or there but its code isn't known here yet (still downloading, or it failed).
 */
export type DeviceCopy = 'none' | 'unknown' | 'same' | 'different'

export function deviceCopy(librarySource: string, onDevice: boolean, deviceSource: string | undefined): DeviceCopy {
  if (!onDevice) return 'none'
  if (deviceSource === undefined) return 'unknown'
  return sameSource(librarySource, deviceSource) ? 'same' : 'different'
}

/** Tick (or untick) every pattern shown now, keeping the others as they are. */
export function selectShown(selected: ReadonlySet<string>, shown: readonly string[], on: boolean): Set<string> {
  const next = new Set(selected)
  for (const id of shown) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** Tick or untick one pattern. */
export function toggleSelected(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Shift-click: tick every pattern from the last one clicked to this one, in the order shown. */
export function selectRange(
  selected: ReadonlySet<string>,
  shown: readonly string[],
  from: string | null,
  to: string
): Set<string> {
  const a = from === null ? -1 : shown.indexOf(from)
  const b = shown.indexOf(to)
  if (a < 0 || b < 0) return toggleSelected(selected, to)
  const [lo, hi] = a < b ? [a, b] : [b, a]
  return selectShown(selected, shown.slice(lo, hi + 1), true)
}

/** Drop ticks of patterns that are gone from the library. */
export function keepExisting(selected: ReadonlySet<string>, ids: readonly string[]): Set<string> {
  const have = new Set(ids)
  return new Set([...selected].filter((id) => have.has(id)))
}

/** The patterns to send, in the library's order. */
export function inOrder<T extends { id: string }>(patterns: readonly T[], selected: ReadonlySet<string>): T[] {
  return patterns.filter((p) => selected.has(p.id))
}

/** "3 selected (2 shown)" and the like, for the Select bar. */
export function selectedLine(selected: number, selectedShown: number): string {
  if (!selected) return 'Tick the patterns to send.'
  const hidden = selected - selectedShown
  return `${selected} selected` + (hidden > 0 ? ` (${hidden} hidden by the search or filter)` : '')
}

/** The progress line while sending several: "Sending 3 of 12: Fire…". */
export const sendingLine = (k: number, total: number, name: string): string => `Sending ${k} of ${total}: ${name}…`

export interface SendResult {
  name: string
  /** Why it wasn't saved; absent when it was. */
  error?: string
}

/**
 * The line after sending several: how many were saved, and which weren't and why. ``total`` is how many were to be
 * sent; fewer results than that means it was stopped.
 */
export function sendSummary(results: readonly SendResult[], total: number, device: string): string {
  const failed = results.filter((r) => r.error !== undefined)
  const ok = results.length - failed.length
  const stopped = results.length < total
  const head = stopped ? `Stopped after ${results.length} of ${total}. ` : ''
  if (!results.length) return stopped ? 'Stopped: nothing was sent.' : 'Nothing was sent.'
  const saved =
    !failed.length && !stopped
      ? total === 1
        ? `Saved "${results[0]!.name}" on ${device}.`
        : total === 2
          ? `Saved both on ${device}.`
          : `Saved all ${total} on ${device}.`
      : `Saved ${ok} of ${results.length} on ${device}.`
  const why = failed.map((r) => `${r.name} (${r.error})`).join('; ')
  return head + saved + (failed.length ? ` Not saved: ${why}.` : '')
}
