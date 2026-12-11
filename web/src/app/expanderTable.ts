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

/** Outputs with more pixels than the Output Expander's documentation gives per output (800 RGB or 600 RGBW on
 * WS2812-type LEDs, 600 on APA102): they may not keep up. One line, or ''. */
export function expanderOverLimit(chs: ExpanderChannel[]): string {
  const over = chs.filter((c) => {
    const limit = c.type === 1 ? (c.colorOrder.includes('W') ? 600 : 800) : c.type === 3 ? 600 : Infinity
    return c.pixels > limit
  })
  if (!over.length) return ''
  const which = over.map((c) => `board ${c.channel >> 3} output ${(c.channel & 7) + 1} (${c.pixels})`).join(', ')
  return `More pixels than the expander's documentation gives per output (800 RGB, 600 RGBW, 600 APA102): ${which}. They may not keep up; spread them over more outputs.`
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
