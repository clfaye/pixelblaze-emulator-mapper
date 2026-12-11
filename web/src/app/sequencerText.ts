// The line under each sequencer's Restart / Previous / Pause / Next (Patterns tab): what it's doing, in the same
// words for the emulator and the Pixelblaze. No page here, so it can be tested on its own.

/** "1 h 5 min", "2 min 30 s", "45 s". */
export function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h) return m ? `${h} h ${m} min` : `${h} h`
  if (m) return r ? `${m} min ${r} s` : `${m} min`
  return `${r} s`
}

export const SEQ_MODES = ['Off', 'Shuffle All', 'Playlist'] as const

export interface SequencerNow {
  mode: 0 | 1 | 2 // off, shuffle all, playlist
  running: boolean
  playing: string // the playing pattern's name ('' when unknown)
  entry: number // playlist: the playing entry (0-based; -1 when what plays isn't the entry the playlist is on)
  entries: number // playlist: how many entries
  shuffleSeconds: number
  held?: string // why the sequencer waits (e.g. the editor's code plays), if it does
  /** Playlist: the entry the playlist is on and its pattern's name, when something else plays. */
  at?: number
  atName?: string
  /** Why something other than the playlist's entry plays: picked from Saved Patterns, or open in the editor. */
  picked?: 'saved' | 'editor'
  /** The editor's pattern, when the editor's code plays, and whether that code has unsaved changes. */
  editorName?: string
  unsaved?: boolean
  /** Who: "The emulator" or the Pixelblaze's name. */
  who?: string
  /** What comes on next (playlist: the next entry's pattern), and in how long (ms; when known). */
  nextName?: string
  leftMs?: number
}

export type SequencerState = 'playing' | 'paused' | 'off' | 'held'

/** "1:19", "0:09", "1:05:00". */
export function clockText(ms: number): string {
  const t = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = String(t % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** The statement above Patterns Sequencer, in two short lines: what plays, then what the sequencer does. The same
 * words for the emulator and a Pixelblaze (the menu at the top left says which). Firmware 4's rules: picking a saved
 * pattern or opening one in the editor pauses the sequencer and leaves the playlist on its entry. */
export function sequencerStatus(s: SequencerNow): { state: SequencerState; playing: string; sequencer: string } {
  const name = s.playing ? `"${s.playing}"` : 'its pattern'
  const notSaved = s.unsaved ? ', not saved' : ''
  const from =
    s.picked === 'saved' ? ' (from Saved Patterns)' : s.picked === 'editor' ? ` (from the editor${notSaved})` : ''
  const playing = s.held
    ? s.editorName
      ? `Playing "${s.editorName}" from the editor${s.unsaved ? ' (not saved)' : ''}`
      : 'Playing the editor’s code'
    : `Playing ${name}${from}`
  const next = s.leftMs !== undefined && s.leftMs >= 0 ? clockText(s.leftMs) : ''
  const entry = (k: number) => `entry ${k + 1} of ${s.entries}`
  if (s.mode === 0) return { state: 'off', playing, sequencer: 'Sequencer off' }
  if (s.held) return { state: 'held', playing, sequencer: 'Sequencer waiting until you pick a pattern' }
  if (!s.running) {
    if (s.mode === 1) return { state: 'paused', playing, sequencer: 'Shuffle All paused' }
    if (s.entry >= 0) return { state: 'paused', playing, sequencer: `Playlist paused at ${entry(s.entry)}` }
    const at = s.at !== undefined && s.at >= 0 ? s.at : -1
    return {
      state: 'paused',
      playing,
      sequencer: at >= 0 ? `Playlist paused at ${entry(at)}${s.atName ? `, "${s.atName}"` : ''}` : 'Playlist paused',
    }
  }
  if (s.mode === 1)
    return {
      state: 'playing',
      playing,
      sequencer: `Shuffle All, ${duration(s.shuffleSeconds * 1000)} each${next ? ` · next in ${next}` : ''}`,
    }
  if (s.entry < 0)
    return { state: 'playing', playing, sequencer: `Playlist (${s.entries} entries) · this pattern isn't in it` }
  const after = s.nextName ? ` · next "${s.nextName}"${next ? ` in ${next}` : ''}` : next ? ` · next in ${next}` : ''
  return { state: 'playing', playing, sequencer: `Playlist ${entry(s.entry)}${after}` }
}
