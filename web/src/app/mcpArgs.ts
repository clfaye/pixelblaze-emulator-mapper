// The AI connector's firmware 4 arguments, read the way the header's Speed and Palette take them (fw4Controls.ts):
// speed 0.2x..5x, palette off, cycle, or one of the target's enabled palettes (by id or name). No page here, so it
// can be tested on its own (the tools are in mcpTools.ts).

import { SPEED_MAX, SPEED_MIN } from '../engine/emulator.ts'

/** A speed argument: 0.2 to 5 (1 is normal); anything else is an error saying so. */
export function speedArg(v: unknown): number {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  if (typeof n !== 'number' || !Number.isFinite(n) || n < SPEED_MIN || n > SPEED_MAX)
    throw new Error(`speed is ${SPEED_MIN} to ${SPEED_MAX} (1 is normal speed).`)
  return n
}

/**
 * A palette argument: "off" (the pattern's own colours, null), "cycle" (-1), or one of ``enabled`` ([id, name], the
 * Palette menu's list) by id (number or text) or by name (any case). Anything else is an error listing the choices.
 */
export function paletteArg(v: unknown, enabled: readonly (readonly [number, string])[]): number | null {
  const choices = () =>
    `off, cycle${enabled.length ? ', ' + enabled.map(([id, name]) => `${id} (${name})`).join(', ') : ''}`
  if (v === null) return null
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase()
    if (t === 'off' || t === 'none') return null
    if (t === 'cycle') return -1
    const byName = enabled.find(([, name]) => name.toLowerCase() === t)
    if (byName) return byName[0]
    if (/^-?\d+$/.test(t)) return paletteArg(Number(t), enabled)
  } else if (typeof v === 'number') {
    if (v === -1) return -1
    if (enabled.some(([id]) => id === v)) return v
  }
  throw new Error(`No such palette (or it is switched off): ${JSON.stringify(v)}. Choose ${choices()}.`)
}

/** How a palette setting reads: "off", "cycle" or the palette's name and id. */
export function paletteText(v: number | null, all: readonly (readonly [number, string])[]): string {
  if (v === null) return 'off (the pattern’s own colours)'
  if (v === -1) return 'cycle (through the enabled palettes)'
  const hit = all.find(([id]) => id === v)
  return hit ? `${hit[1]} (${v})` : `palette ${v}`
}
