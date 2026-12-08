// The Output Expander table's checks (deviceExtras.ts shows the table). No page here, so it can be tested on its own.

import type { ExpanderChannel } from './bridge.ts'

/** "Pixel 40 of 96 isn't on any output", or ''. */
export function expanderGap(chs: ExpanderChannel[]): string {
  const total = chs.reduce((t, c) => t + c.pixels, 0)
  for (let i = 0; i < total; i++)
    if (!chs.some((c) => c.start <= i && i < c.start + c.pixels))
      return `Pixel ${i} of ${total} isn't on any output: give each output a first pixel so they follow on without gaps or overlaps (Auto does that).`
  return ''
}

/** Each output's first pixel, following on from the one before (the Pixelblaze page's Auto). */
export function autoStarts(chs: ExpanderChannel[]): ExpanderChannel[] {
  let at = 0
  return chs
    .slice()
    .sort((a, b) => a.channel - b.channel)
    .map((c) => {
      const out = { ...c, start: at }
      at += c.pixels
      return out
    })
}
