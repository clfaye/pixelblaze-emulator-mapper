// The Edit tab's autosave history (editHistory.ts), the parts without a page: how long ago, which draft to offer
// back, and how many to keep. Firmware 4's editor keeps drafts as you type and offers the last unsaved one back
// ("Restore unsaved pattern '…' from 10 days ago?").

export interface Draft {
  id: string
  name: string
  source: string
  patternId: string | null // the library pattern it was an edit of (null: a new pattern)
  at: number // when it was last written (ms since 1970)
  saved: boolean // the pattern was saved after this draft: nothing to restore
  dismissed?: boolean // the user said no to restoring it
}

export const MAX_DRAFTS = 10 // as firmware 4: "the last 10 auto-saves"
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const plural = (n: number, unit: string) => (n === 1 ? `${unit === 'hour' ? 'an' : 'a'} ${unit}` : `${n} ${unit}s`)

/** "just now", "5 minutes ago", "an hour ago", "10 days ago", "3 months ago", "2 years ago". */
export function agoText(at: number, now: number): string {
  const d = Math.max(0, now - at)
  if (d < MINUTE) return 'just now'
  if (d < HOUR) return `${plural(Math.floor(d / MINUTE), 'minute')} ago`
  if (d < DAY) return `${plural(Math.floor(d / HOUR), 'hour')} ago`
  if (d < 60 * DAY) return `${plural(Math.floor(d / DAY), 'day')} ago`
  if (d < 365 * DAY) return `${plural(Math.floor(d / (30 * DAY)), 'month')} ago`
  return `${plural(Math.floor(d / (365 * DAY)), 'year')} ago`
}

/**
 * The draft to offer back: the newest one not saved, not dismissed and not the one being edited now, with code that
 * is neither what the editor has nor what its pattern has saved (nothing would be gained).
 */
export function restoreCandidate(
  drafts: Draft[],
  editorSource: string,
  currentId: string | null,
  savedSource: (patternId: string) => string | undefined
): Draft | null {
  for (const d of [...drafts].sort((a, b) => b.at - a.at)) {
    if (d.saved || d.dismissed || d.id === currentId || !d.source.trim()) continue
    if (d.source === editorSource) continue
    if (d.patternId && savedSource(d.patternId) === d.source) continue
    return d
  }
  return null
}

/** Newest first, at most ``max``. */
export function pruneDrafts(drafts: Draft[], max = MAX_DRAFTS): Draft[] {
  return [...drafts].sort((a, b) => b.at - a.at).slice(0, max)
}

/** What "+ New Pattern" puts in the editor: firmware 4's own example program, character for character (its page's
 * New Pattern loads it, not saved, with the Name box empty). */
export const NEW_PATTERN_SOURCE = `export function beforeRender(delta) {
  t1 = time(.1)
}

export function render(index) {
  h = t1 + index/pixelCount
  s = 1
  v = 1
  hsv(h, s, v)
}`

/** New Pattern's untouched example: firmware 4 neither autosaves it nor counts it as an unsaved edit. */
export const isStarterSource = (source: string): boolean => source === NEW_PATTERN_SOURCE
