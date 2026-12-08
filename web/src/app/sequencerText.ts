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
  entry: number // playlist: the playing entry (0-based; -1 when the playing pattern isn't in it)
  entries: number // playlist: how many entries
  shuffleSeconds: number
  held?: string // why the sequencer waits (e.g. the editor's code plays), if it does
}

export function sequencerLine(s: SequencerNow): string {
  const playing = s.playing ? `"${s.playing}"` : 'its pattern'
  if (s.mode === 0) return `Sequencer off: it stays on ${playing}.`
  if (s.held) return `${SEQ_MODES[s.mode]}, held: ${s.held}.`
  if (!s.running) return `${SEQ_MODES[s.mode]}, paused on ${playing}.`
  if (s.mode === 1) return `Shuffling all its patterns, ${duration(s.shuffleSeconds * 1000)} each: now ${playing}.`
  return s.entry >= 0
    ? `Playing its playlist: entry ${s.entry + 1} of ${s.entries}, ${playing}.`
    : `Playing its playlist (${s.entries} entries): now ${playing}, which isn't in it.`
}
