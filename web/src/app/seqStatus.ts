// The green "what's playing" statement at the top of the Patterns, Playlist, Edit and Mapper tabs: what the picked
// target (the emulator or a Pixelblaze) is doing, in full: playing or paused, which pattern, where it came from
// (Saved Patterns, the playlist, the editor, saved or not), what comes next and when. render.ts (the emulator) and
// devicePlaylist.ts (the Pixelblaze) each give what they know; every element marked data-seq-status shows the same
// statement, drawn again every second so the time left counts down.

import { el } from './dom.ts'
import { type SequencerNow, sequencerStatus } from './sequencerText.ts'
import { onTargetChange, target } from './target.ts'

type Source = () => SequencerNow | null
const sources: { emulator: Source | null; pixelblaze: Source | null } = { emulator: null, pixelblaze: null }
let timer = 0

/** The Pixelblaze editor's pattern: its name, the program id its code last ran under on the Pixelblaze (unsaved
 * code runs under an id of its own), and whether it has unsaved changes. pbEditor.ts sets this. */
export interface PixelblazeEditorInfo {
  name: string
  runId: string | null
  unsaved: boolean
}
let pbEditor: () => PixelblazeEditorInfo | null = () => null
export function setPixelblazeEditorInfo(fn: () => PixelblazeEditorInfo | null): void {
  pbEditor = fn
}
export function pixelblazeEditorInfo(): PixelblazeEditorInfo | null {
  return pbEditor()
}

/** Say what the emulator's or the Pixelblaze's sequencer is doing (called again whenever it may have changed). */
export function setStatusSource(which: 'emulator' | 'pixelblaze', fn: Source): void {
  sources[which] = fn
  refreshStatus()
}

let shown = ''

export function refreshStatus(): void {
  const boxes = document.querySelectorAll<HTMLElement>('[data-seq-status]')
  if (!boxes.length) return
  const now = sources[target()]?.() ?? null
  if (!now) {
    if (shown !== '') for (const box of boxes) box.replaceChildren()
    for (const box of boxes) box.className = 'pt-status'
    shown = ''
    return
  }
  const st = sequencerStatus(now)
  const sig = `${st.state}|${st.playing}|${st.sequencer}`
  if (sig === shown) return
  shown = sig
  for (const box of boxes) {
    box.className = `pt-status ${st.state}`
    box.replaceChildren(
      el('div', { cls: 'l1', textContent: st.playing }),
      el('div', { cls: 'l2', textContent: st.sequencer })
    )
  }
  if (!timer) timer = window.setInterval(refreshStatus, 1000)
}

export function setupSeqStatus(): void {
  // (no live region: it counts down every second)
  onTargetChange(refreshStatus)
  refreshStatus()
}
