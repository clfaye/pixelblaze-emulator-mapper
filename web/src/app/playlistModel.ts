// The Playlist tab's timeline, without a page (so it can be tested on its own): clips laid end to end, each as
// long as it plays; where the playhead falls; moving, resizing and snapping to markers; the song's waveform peaks;
// and the playlist file firmware 4's page imports and exports (version 1: items, markers, the song's waveform).

/** One playlist entry: a pattern and how long it plays, in milliseconds. */
export interface Clip {
  id: string
  ms: number
}

/** The song's waveform: the lowest and highest sample in each of a fixed number of slices. */
export interface Peaks {
  min: Float32Array
  max: Float32Array
  durationMs: number
}

/** Shortest entry: firmware 4's page takes 100 ms; the app's Pixelblaze link takes 1 s and up. */
export const MIN_MS = 100
export const MIN_DEVICE_MS = 1000
export const MAX_MS = 86_400_000 // 24 hours
/** Firmware 4 keeps at most 64 entries in its playlist. */
export const FW4_MAX_ENTRIES = 64
/** Slices in the waveform, as firmware 4's page keeps them. */
export const PEAK_SLICES = 8000
/** Zoom, in pixels per millisecond (firmware 4's range and default: 50 pixels a second). */
export const ZOOM_MIN = 0.005
export const ZOOM_MAX = 0.2
export const ZOOM_DEFAULT = 0.05

/** Where each clip starts, in milliseconds from the start of the playlist. */
export function starts(clips: readonly Clip[]): number[] {
  const out: number[] = []
  let t = 0
  for (const c of clips) {
    out.push(t)
    t += c.ms
  }
  return out
}

export const totalMs = (clips: readonly Clip[]): number => clips.reduce((t, c) => t + c.ms, 0)

/** The clip playing at time ``ms`` and how far into it, or null past the end (or with no clips). */
export function clipAt(clips: readonly Clip[], ms: number): { index: number; offsetMs: number } | null {
  let t = 0
  for (let i = 0; i < clips.length; i++) {
    if (ms >= t && ms < t + clips[i]!.ms) return { index: i, offsetMs: ms - t }
    t += clips[i]!.ms
  }
  return null
}

/** As clipAt, but the playlist repeats: a time past the end wraps round (the sequencer goes back to entry 1). */
export function clipAtLooped(clips: readonly Clip[], ms: number): { index: number; offsetMs: number } | null {
  const total = totalMs(clips)
  if (!(total > 0)) return null
  return clipAt(clips, ((ms % total) + total) % total)
}

/** Where a pattern dropped at time ``ms`` goes: before the first clip whose middle is past that time. */
export function insertIndexAt(clips: readonly Clip[], ms: number): number {
  const s = starts(clips)
  for (let i = 0; i < clips.length; i++) if (ms < s[i]! + clips[i]!.ms / 2) return i
  return clips.length
}

/** Move a clip from one place to another (returns a new list). */
export function moveClip(clips: readonly Clip[], from: number, to: number): Clip[] {
  const next = clips.slice()
  const [c] = next.splice(from, 1)
  if (c) next.splice(Math.max(0, Math.min(next.length, to)), 0, c)
  return next
}

/** While clip ``index`` is dragged with the pointer at time ``ms``, firmware 4 swaps it with a neighbour once the
 * pointer passes that neighbour's middle. Returns the clip's new place. */
export function dragTarget(clips: readonly Clip[], index: number, ms: number): number {
  const s = starts(clips)
  if (index > 0 && ms < s[index - 1]! + clips[index - 1]!.ms / 2) return index - 1
  if (index < clips.length - 1 && ms > s[index + 1]! + clips[index + 1]!.ms / 2) return index + 1
  return index
}

/** The nearest snap point (a marker, the end of the song, the playhead) within ``within`` ms of ``ms``, or ms. */
export function snap(ms: number, points: readonly number[], within: number): number {
  let best = ms
  let bestD = within
  for (const p of points) {
    const d = Math.abs(p - ms)
    if (d <= bestD) {
      best = p
      bestD = d
    }
  }
  return best
}

/** Clip ``index`` dragged at its right edge so that it ends at ``endMs`` (snapped), at least ``minMs`` long. */
export function resizeTo(
  clips: readonly Clip[],
  index: number,
  endMs: number,
  snapPoints: readonly number[],
  snapWithin: number,
  minMs = MIN_MS
): Clip[] {
  const start = starts(clips)[index] ?? 0
  const end = snap(endMs, snapPoints, snapWithin)
  const ms = Math.round(Math.max(minMs, Math.min(MAX_MS, end - start)))
  return clips.map((c, i) => (i === index ? { ...c, ms } : c))
}

/** Alt-drag of the edge between clip ``index`` and the next: one grows as the other shrinks, the rest stay put. */
export function rollTo(
  clips: readonly Clip[],
  index: number,
  endMs: number,
  snapPoints: readonly number[],
  snapWithin: number,
  minMs = MIN_MS
): Clip[] {
  const a = clips[index]
  const b = clips[index + 1]
  if (!a || !b) return clips.slice()
  const start = starts(clips)[index]!
  const both = a.ms + b.ms
  if (both < 2 * minMs) return clips.slice()
  const end = snap(endMs, snapPoints, snapWithin)
  const ms = Math.round(Math.max(minMs, Math.min(both - minMs, end - start)))
  return clips.map((c, i) => (i === index ? { ...c, ms } : i === index + 1 ? { ...c, ms: both - ms } : c))
}

/** Make each clip in ``selected`` end on the next marker after its start (time the changes to the music). */
export function fitToMarkers(
  clips: readonly Clip[],
  selected: ReadonlySet<number>,
  markers: readonly number[]
): Clip[] {
  let out = clips.slice()
  for (const i of [...selected].sort((a, b) => a - b)) {
    const start = starts(out)[i]
    if (start === undefined) continue
    const next = markers.find((m) => m >= start + MIN_MS)
    if (next !== undefined) out = out.map((c, k) => (k === i ? { ...c, ms: Math.round(next - start) } : c))
  }
  return out
}

/** The song's waveform from its first channel: the lowest and highest sample in each slice. */
export function computePeaks(samples: Float32Array, durationMs: number, slices = PEAK_SLICES): Peaks {
  const min = new Float32Array(slices)
  const max = new Float32Array(slices)
  const per = samples.length / slices
  for (let s = 0; s < slices; s++) {
    const a = Math.floor(s * per)
    const b = Math.max(a + 1, Math.floor((s + 1) * per))
    let lo = Infinity
    let hi = -Infinity
    for (let i = a; i < b && i < samples.length; i++) {
      const v = samples[i]!
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    min[s] = lo === Infinity ? 0 : lo
    max[s] = hi === -Infinity ? 0 : hi
  }
  return { min, max, durationMs }
}

/** "1:05" (minutes and seconds), as firmware 4's page shows the playhead and the song's length. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** "90s", "2.5s": a clip's length as firmware 4 writes it on the clip. */
export const clipSeconds = (ms: number): string => `${Math.round(ms / 100) / 10}s`

// The playlist file.

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

function floatsFrom64(text: string): Float32Array {
  const bin = atob(text)
  const bytes = new Uint8Array(bin.length - (bin.length % 4))
  for (let i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Float32Array(bytes.buffer)
}

const floats64 = (a: Float32Array): string => toBase64(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))

export interface PlaylistFile {
  name: string
  /** Each entry with its pattern's name when known (this app adds names, so a file moves between Pixelblazes and
   * the emulator, whose pattern ids differ). */
  items: (Clip & { name?: string })[]
  markers: number[]
  audio: { fileName: string; peaks: Peaks } | null
}

/** The playlist file as firmware 4's page writes it (version 1), plus the playlist's name and pattern names. */
export function exportPlaylist(f: PlaylistFile): string {
  return JSON.stringify(
    {
      version: 1,
      ...(f.name && { name: f.name }),
      items: f.items.map((c) => ({ id: c.id, ms: c.ms, ...(c.name !== undefined && { name: c.name }) })),
      ...(f.audio && {
        audio: {
          fileName: f.audio.fileName,
          durationMs: f.audio.peaks.durationMs,
          peaksMin: floats64(f.audio.peaks.min),
          peaksMax: floats64(f.audio.peaks.max),
        },
      }),
      ...(f.markers.length > 0 && { markers: [...f.markers] }),
    },
    null,
    2
  )
}

/** Read a playlist file (this app's or firmware 4's). Throws an Error saying what is wrong with it. */
export function importPlaylist(text: string): PlaylistFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('This isn’t a playlist file (it isn’t JSON).')
  }
  if (!raw || typeof raw !== 'object') throw new Error('This isn’t a playlist file.')
  const o = raw as Record<string, unknown>
  const version = typeof o.version === 'number' ? o.version : 0
  if (version > 1) throw new Error(`This playlist file is version ${version}; this app reads version 1.`)
  if (!Array.isArray(o.items)) throw new Error('This playlist file has no list of entries.')
  const items = o.items.map((e: unknown, k: number) => {
    const it = e as Record<string, unknown> | null
    if (!it || typeof it.id !== 'string' || typeof it.ms !== 'number' || !Number.isFinite(it.ms))
      throw new Error(`Entry ${k + 1} of the playlist file has no pattern or no time.`)
    return {
      id: it.id,
      ms: Math.round(Math.max(MIN_MS, Math.min(MAX_MS, it.ms))),
      ...(typeof it.name === 'string' && { name: it.name }),
    }
  })
  const markers = Array.isArray(o.markers)
    ? o.markers.filter((m): m is number => typeof m === 'number' && m >= 0).sort((a, b) => a - b)
    : []
  let audio: PlaylistFile['audio'] = null
  const a = o.audio as Record<string, unknown> | undefined
  if (a && typeof a === 'object' && typeof a.peaksMin === 'string' && typeof a.peaksMax === 'string') {
    try {
      audio = {
        fileName: typeof a.fileName === 'string' ? a.fileName : 'song',
        peaks: {
          min: floatsFrom64(a.peaksMin),
          max: floatsFrom64(a.peaksMax),
          durationMs: typeof a.durationMs === 'number' ? a.durationMs : 0,
        },
      }
    } catch {
      audio = null // a damaged waveform: keep the entries and markers
    }
  }
  return { name: typeof o.name === 'string' ? o.name.slice(0, 99) : '', items, markers, audio }
}

/** A file name for an export: "<name>_2026-12-09.json" (firmware 4 adds the date). */
export function exportFileName(name: string, now = new Date()): string {
  const base =
    name
      .trim()
      .replace(/[^\w.-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'playlist'
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return `${base}_${d}.json`
}
