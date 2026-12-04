// How fast to download the Pixelblaze's pattern previews. They come one at a time from its small web
// server (a 5-15 KB JPEG takes about 0.3 s on a good link, roughly 30 KB/s), over the same WiFi as the
// live view and everything else. So after each download the app leaves the link idle for a while:
// a little on a good link, as long as the download took while the live view is streaming, and twice
// that when the downloads look slow, so a weak link has room for the rest.

export const SLOW_KBPS = 10 // slower than this (KB/s) the WiFi link is struggling
export const SLOW_MS = 1500 // ...as is any single download taking longer than this
export const MAX_GAP_MS = 10000

export interface Pace {
  gapMs: number // wait this long before the next download
  slow: boolean // the link looks slow: tell the user
  kbps: number // apparent speed of the last download
}

/**
 * The pause after a download of ``bytes`` that took ``tookMs`` (bytes 0: it failed).
 * ``liveOn``: the live view is streaming; ``liveSlow``: it had to slow down too.
 */
export function previewPace(bytes: number, tookMs: number, liveOn: boolean, liveSlow: boolean): Pace {
  const took = Math.max(tookMs, 1)
  const kbps = bytes / 1024 / (took / 1000)
  const slow = liveSlow || took > SLOW_MS || kbps < SLOW_KBPS
  let ratio = liveOn ? 1 : 0.25
  if (slow) ratio *= 2
  const gapMs = Math.min(MAX_GAP_MS, Math.max(slow ? 1000 : 0, took * ratio))
  return { gapMs, slow, kbps }
}

export const RETRY_DELAYS_MS = [10000, 30000, 60000] // waits before trying failed previews again
