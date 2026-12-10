// The pure parts of sharing a pattern to the online library (see patternShare.ts): what is sent and what is
// answered. No DOM here, so node tests can load it.

export const SHARE_ORIGIN = 'https://patterns.electromage.com'
const API = 'pixelblaze-pattern-api'

/** The library's share page, as firmware 4 opens it (?embed: without the site's own header). */
export const SHARE_URL = `${SHARE_ORIGIN}/share?embed`
/** The same page for the person's own browser (no pattern data in it). */
export const SHARE_PAGE = `${SHARE_ORIGIN}/share`

export interface SharePattern {
  name: string
  id: string
  sources: { main: string }
  /** The stored strip preview, base64 JPEG (no data: prefix); '' when there is none. */
  preview: string
  /** Control values as the device keeps them: one number, or a list (colour pickers). */
  controls: Record<string, number | number[]>
}

/** The pattern as firmware 4 sends it (see the top of this file). */
export function sharePayload(p: {
  name: string
  id: string
  source: string
  preview?: string
  controls?: Record<string, number | number[]>
}): SharePattern {
  const preview = p.preview?.startsWith('data:image/jpeg;base64,') ? (p.preview.split(',', 2)[1] ?? '') : ''
  const controls: Record<string, number | number[]> = {}
  for (const [k, v] of Object.entries(p.controls ?? {}))
    controls[k] = Array.isArray(v) && v.length === 1 ? v[0]! : Array.isArray(v) ? [...v] : v
  return { name: p.name, id: p.id, sources: { main: p.source }, preview, controls }
}

/** The library's message meaning "got it". */
export const isShareAck = (origin: string, data: unknown): boolean =>
  origin === SHARE_ORIGIN &&
  !!data &&
  typeof data === 'object' &&
  (data as { source?: unknown }).source === API &&
  (data as { type?: unknown }).type === 'SHARE_ACK'

/** The message that hands the pattern over. */
export const shareMessage = (pattern: SharePattern) => ({ source: API, type: 'SHARE_PATTERN', pattern })
