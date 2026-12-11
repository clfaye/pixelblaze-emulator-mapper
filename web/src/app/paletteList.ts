// Firmware 4's palette list, as its Palettes tab keeps it: the eleven built-in palettes (each can be switched off)
// and palettes the user makes (ids 1000 and up in the palette override). The same shape for the emulator (kept in
// the library with the cycle interval and blend) and for a Pixelblaze (device/palettes.py reads and writes it).
// Also the device page's gradient bar, its stop editor's rules and its SVG gradient import. No page here, so it can
// be tested on its own.

import { BUILTIN_PALETTES, type NamedPalette, type PaletteSet } from '../engine/palettes.ts'

export interface UserPalette {
  /** Its own id; the palette override calls it 1000 + id. */
  id: number
  name: string
  /** position, r, g, b quadruples, all 0..1, at most 16 stops. */
  stops: number[]
}

/** The device's palette list (and its file version, kept as read). */
export interface PaletteList {
  fileVersion?: number
  /** Built-in palette ids switched off. */
  disabled: number[]
  nextUserId: number
  user: UserPalette[]
}

/** The emulator's: the list plus the device's two cycling settings. */
export interface EmuPalettes extends PaletteList {
  /** Palette cycle interval, seconds (0.5..600). */
  timerS: number
  /** Palette blend duration, ms (0..5000). */
  blendMs: number
}

export interface PaletteEntry {
  /** The id the palette override uses: 0..10 for built-ins, 1000 + id for the user's. */
  paletteId: number
  name: string
  stops: number[]
  user: boolean
  enabled: boolean
}

export const USER_ID_BASE = 1000
export const MAX_STOPS = 16
export const MAX_NAME_BYTES = 31
export const TIMER_RANGE: [number, number] = [0.5, 600]
export const BLEND_RANGE: [number, number] = [0, 5000]

export const emptyList = (): PaletteList => ({ fileVersion: 1, disabled: [], nextUserId: 0, user: [] })
export const defaultEmuPalettes = (): EmuPalettes => ({ ...emptyList(), timerS: 10, blendMs: 0 })

/** Read an emulator palette list from a save (missing or broken parts get their defaults). */
export function cleanEmuPalettes(raw: unknown): EmuPalettes {
  const d = defaultEmuPalettes()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Partial<EmuPalettes>
  const num = (v: unknown, lo: number, hi: number, dflt: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt
  const user = Array.isArray(r.user)
    ? r.user.filter(
        (u): u is UserPalette =>
          !!u && Number.isInteger(u.id) && typeof u.name === 'string' && Array.isArray(u.stops) && u.stops.length >= 4
      )
    : []
  return {
    fileVersion: 1,
    disabled: Array.isArray(r.disabled) ? r.disabled.filter((i) => Number.isInteger(i)) : [],
    nextUserId: Math.max(Number.isInteger(r.nextUserId) ? (r.nextUserId as number) : 0, ...user.map((u) => u.id + 1)),
    user,
    timerS: num(r.timerS, ...TIMER_RANGE, d.timerS),
    blendMs: num(r.blendMs, ...BLEND_RANGE, d.blendMs),
  }
}

/** Every palette in the device's order: built-ins, then the user's (always enabled). */
export function paletteEntries(list: PaletteList): PaletteEntry[] {
  const off = new Set(list.disabled)
  return [
    ...BUILTIN_PALETTES.map((p) => ({
      paletteId: p.id,
      name: p.name,
      stops: p.stops,
      user: false,
      enabled: !off.has(p.id),
    })),
    ...list.user.map((u) => ({
      paletteId: USER_ID_BASE + u.id,
      name: u.name,
      stops: u.stops,
      user: true,
      enabled: true,
    })),
  ]
}

/** The palettes the header's Palette menu offers, and cycling goes through: [id, name]. */
export const enabledPalettes = (list: PaletteList): [number, string][] =>
  paletteEntries(list)
    .filter((e) => e.enabled)
    .map((e) => [e.paletteId, e.name])

/** The emulator engine's palette set for a list. */
export function toPaletteSet(cfg: EmuPalettes): PaletteSet {
  const all: NamedPalette[] = paletteEntries(cfg).map((e) => ({ id: e.paletteId, name: e.name, stops: e.stops }))
  const on = new Set(
    paletteEntries(cfg)
      .filter((e) => e.enabled)
      .map((e) => e.paletteId)
  )
  return { all, enabled: all.filter((p) => on.has(p.id)), timerS: cfg.timerS, blendMs: cfg.blendMs }
}

// ── Changes (each returns a new list, as the device's page sends a whole new list every time) ──

export function setBuiltinEnabled<T extends PaletteList>(list: T, id: number, on: boolean): T {
  const off = new Set(list.disabled)
  if (on) off.delete(id)
  else off.add(id)
  return { ...list, disabled: [...off].sort((a, b) => a - b) }
}

export function addUserPalette<T extends PaletteList>(list: T, name: string, stops: number[]): T {
  const id = list.nextUserId
  return { ...list, nextUserId: id + 1, user: [...list.user, { id, name, stops }] }
}

export function updateUserPalette<T extends PaletteList>(list: T, id: number, name: string, stops: number[]): T {
  return { ...list, user: list.user.map((u) => (u.id === id ? { id, name, stops } : u)) }
}

export function deleteUserPalette<T extends PaletteList>(list: T, id: number): T {
  return { ...list, user: list.user.filter((u) => u.id !== id) }
}

export function moveUserPalette<T extends PaletteList>(list: T, from: number, to: number): T {
  const user = [...list.user]
  if (from === to || from < 0 || to < 0 || from >= user.length || to >= user.length) return list
  user.splice(to, 0, user.splice(from, 1)[0])
  return { ...list, user }
}

// ── Colours ──

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const byte = (v: number) => Math.round(clamp01(v) * 255)

export const hexOf = (r: number, g: number, b: number): string =>
  '#' + [r, g, b].map((v) => byte(v).toString(16).padStart(2, '0')).join('')

/** '#rgb', '#rrggbb' (the # optional) as '#rrggbb', or null. */
export function normalHex(s: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim())
  if (!m) return null
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return '#' + h.toLowerCase()
}

export function rgbOfHex(hex: string): [number, number, number] {
  const n = parseInt((normalHex(hex) ?? '#000000').slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** The device page's gradient bar for a palette: its stops in order; black after the last one if it ends before 1. */
export function gradientCss(stops: number[]): string {
  const s: { pos: number; color: string }[] = []
  for (let i = 0; i + 4 <= stops.length; i += 4)
    s.push({ pos: clamp01(stops[i]), color: `rgb(${byte(stops[i + 1])} ${byte(stops[i + 2])} ${byte(stops[i + 3])})` })
  if (!s.length) return 'color-mix(in srgb, currentColor 12%, transparent)'
  if (s.length === 1) return s[0].color
  s.sort((a, b) => a.pos - b.pos)
  const parts = s.map((x) => `${x.color} ${(100 * x.pos).toFixed(2)}%`)
  const last = s[s.length - 1]
  if (last.pos < 1) parts.push(`rgb(0 0 0) ${(100 * last.pos).toFixed(2)}%`)
  return `linear-gradient(to right, ${parts.join(', ')})`
}

// ── The stop editor ──

export interface EditorStop {
  position: number
  hex: string
}

export function editorStops(stops: number[]): EditorStop[] {
  const out: EditorStop[] = []
  for (let i = 0; i + 4 <= stops.length; i += 4)
    out.push({ position: stops[i], hex: hexOf(stops[i + 1], stops[i + 2], stops[i + 3]) })
  return out
}

/** The editor's stops as a palette: sorted, positions clamped; a single stop is a solid colour (at position 1). */
export function stopsOf(rows: EditorStop[]): number[] {
  if (rows.length === 1) return [1, ...rgbOfHex(rows[0].hex)]
  return [...rows].sort((a, b) => a.position - b.position).flatMap((r) => [clamp01(r.position), ...rgbOfHex(r.hex)])
}

/** What stops the editor from saving, in the device page's words (empty: it can save). */
export function editorProblems(name: string, rows: EditorStop[]): string[] {
  const out: string[] = []
  if (!name.trim()) out.push('Enter a palette name')
  if (!rows.length) out.push('Add one or more stops')
  return out
}

/** A name cut to the 31 bytes of UTF-8 the device keeps, not splitting a character. */
export function fitName(name: string): string {
  let out = ''
  let bytes = 0
  for (const ch of name) {
    const n = new TextEncoder().encode(ch).length
    if (bytes + n > MAX_NAME_BYTES) break
    out += ch
    bytes += n
  }
  return out
}

// ── SVG gradient import (cpt-city and similar), the device page's rules ──

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2]
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*'([^']*)'/g)) out[m[1]] ??= m[2]
  return out
}
function styleValue(a: Record<string, string>, key: string): string | null {
  const m = a.style ? new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`).exec(a.style) : null
  return m ? m[1].trim() : null
}
function colourOf(s: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s)
  if (hex) return rgbOfHex(s)
  const rgb = /^rgb\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i.exec(s)
  return rgb ? [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255] : null
}

/**
 * A palette from an SVG file's first gradient: its stops' offset (0..1 or a percentage) and stop-color (#rgb,
 * #rrggbb or rgb(...)), from attributes or a style. stop-opacity is ignored, as on the device. More than 16 stops are
 * resampled to 16 evenly spaced ones. The name is the gradient's data-name, else the file name. Throws an Error
 * saying what's wrong.
 */
export function parseSvgGradient(text: string, fileName: string): { name: string; stops: number[] } {
  const g = /<(?:linearGradient|radialGradient)\b([^>]*)>/i.exec(text)
  if (!g) throw new Error('No gradient found in this SVG.')
  const dataName = attrs(g[1])['data-name']
  const found: { pos: number; rgb: [number, number, number] }[] = []
  for (const m of text.matchAll(/<stop\b([^>]*?)\/?>/gi)) {
    const a = attrs(m[1])
    const off = (a.offset ?? styleValue(a, 'offset'))?.trim()
    const n = off ? parseFloat(off) : NaN
    const pos = Number.isNaN(n) ? null : clamp01(off!.endsWith('%') ? n / 100 : n)
    const col = (a['stop-color'] ?? styleValue(a, 'stop-color'))?.trim()
    const rgb = col ? colourOf(col) : null
    if (pos !== null && rgb) found.push({ pos, rgb })
  }
  if (!found.length) throw new Error('No usable color stops found in this gradient.')
  found.sort((a, b) => a.pos - b.pos)
  let stops: number[]
  if (found.length > MAX_STOPS) {
    const first = found[0].pos
    const last = found[found.length - 1].pos
    stops = []
    for (let i = 0; i < MAX_STOPS; i++) {
      const at = first + ((last - first) * i) / (MAX_STOPS - 1)
      stops.push(at, ...colourAt(found, at))
    }
  } else stops = found.flatMap((s) => [s.pos, ...s.rgb])
  const name = dataName
    ? dataName.replace(/_/g, ' ').trim()
    : fileName
        .replace(/\.[^./]+$/, '')
        .replace(/[_-]+/g, ' ')
        .trim()
  return { name: fitName(name), stops }
}

function colourAt(s: { pos: number; rgb: [number, number, number] }[], at: number): number[] {
  if (at <= s[0].pos) return s[0].rgb
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1]
    const b = s[i]
    if (at > b.pos) continue
    const t = b.pos === a.pos ? 0 : (at - a.pos) / (b.pos - a.pos)
    return [0, 1, 2].map((c) => a.rgb[c] + (b.rgb[c] - a.rgb[c]) * t)
  }
  return s[s.length - 1].rgb
}

/** Is this file one to import (by type or name)? */
export const looksLikeSvg = (type: string, name: string): boolean => type.includes('svg') || /\.svg$/i.test(name)
export const NOT_SVG = 'That doesn’t look like an SVG gradient file — cpt-city’s own thumbnails are PNGs.'

/** Does the code colour through paint() or hsv() (the only colours a palette override changes)? */
export function usesPalette(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  return /\b(paint|hsv)\s*\(/.test(code)
}
