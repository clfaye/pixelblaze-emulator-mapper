// Redrawing the parts of the page that depend on what's playing.

import type { SequencerNow } from './sequencerText.ts'
import { refreshStatus, setStatusSource } from './seqStatus.ts'
import { $, el } from './dom.ts'
import { controlKey, rebuildAllControls } from './controls.ts'
import {
  pickedBy,
  renderPatternList,
  renderPreviewPanel,
  renderPlaylist,
  renderSeq,
  sequencerRunning,
} from './patternsTab.ts'
import { emu, rt } from './runtime.ts'
import { patternById, state } from './state.ts'

// Mapper preview: the device-style test rainbow, or the pattern that's playing, on this map.
try {
  if (localStorage.getItem('pbemu:mapShow') === 'pattern') rt.mapShow = 'pattern'
} catch {
  /* ignore */
}
export const MAP_SHOW_HELP = {
  rainbow:
    'Rainbow: a test pattern like the Pixelblaze Mapper shows. One rainbow runs along the strip from pixel 0, with a bright pulse travelling in wiring order, so you can check the map and the order of the pixels.',
  pattern:
    'Pattern: the pattern that is playing right now, drawn on this map, so you can see how it will look on your layout. Use the controls below to adjust it.',
}
// Firmware 4's "Current Pattern / Rainbow" switch under the Mapper preview: on is Rainbow.
export function renderMapShow(): void {
  $<HTMLInputElement>('mapShowRainbow').checked = rt.mapShow === 'rainbow'
  $('mapShowHelp').textContent = MAP_SHOW_HELP[rt.mapShow]
  $('mapShowName').textContent = rt.mapShow === 'pattern' ? rt.liveName || 'Nothing playing' : ''
  $('mapControlsBox').hidden = rt.mapShow !== 'pattern'
}
$<HTMLInputElement>('mapShowRainbow').addEventListener('change', (e) => {
  rt.mapShow = (e.target as HTMLInputElement).checked ? 'rainbow' : 'pattern'
  try {
    localStorage.setItem('pbemu:mapShow', rt.mapShow)
  } catch {
    /* ignore */
  }
  renderMapShow()
})

let lastControlsSig = ''
export function renderAll(): void {
  $('nowName').textContent = (rt.running ? '▶ ' : '⏸ ') + (rt.liveName || 'Nothing playing')
  // The render mode in use (1D / 2D / 3D), as firmware 4's header shows the Pixelblaze's: which render function
  // the emulator calls on this map.
  const mode = emu.renderFn === 'render3D' ? '3D' : emu.renderFn === 'render2D' ? '2D' : emu.renderFn ? '1D' : ''
  const tags = $('emuNowTags')
  if (tags.textContent !== mode) {
    tags.textContent = ''
    if (mode) tags.append(el('span', { cls: 'tag kind k' + mode, textContent: mode }))
  }
  renderMapShow()
  refreshStatus() // the statement above Patterns Sequencer (emulatorStatus below)
  renderSeq()
  renderPreviewPanel() // the Playing now headings (Patterns and Input emulator), whichever tab is open
  if (rt.currentTab === 'patterns') {
    renderPatternList()
    renderPlaylist()
  }
  const sig = `${controlKey()}|${emu.controls.map((c) => c.name).join(',')}|${emu.exportedFuncs.length}`
  if (sig !== lastControlsSig) {
    lastControlsSig = sig
    rebuildAllControls()
  }
}

/** What the emulator's sequencer is doing, for the statement above Patterns Sequencer (seqStatus.ts). As on firmware
 * 4, the playlist stays on its entry while a pattern picked from Saved Patterns (or the editor) plays, and Play
 * goes back to the entry. */
function emulatorStatus(): SequencerNow {
  const mode = state.seqMode === 'off' ? 0 : state.seqMode === 'shuffle' ? 1 : 2
  const atEntry = state.playlist[rt.playlistPos]
  const pos = !rt.editorLive && atEntry?.id === state.activeId ? rt.playlistPos : -1
  const running = sequencerRunning()
  const elapsed = performance.now() - rt.seqStartedAt
  const next = state.playlist.length ? state.playlist[(rt.playlistPos + 1) % state.playlist.length] : undefined
  const leftMs =
    !running || rt.editorLive
      ? undefined
      : mode === 2 && atEntry
        ? atEntry.seconds * 1000 - elapsed
        : mode === 1
          ? state.shuffleSeconds * 1000 - elapsed
          : undefined
  return {
    who: 'The emulator',
    mode,
    running,
    playing: rt.editorLive ? '' : rt.liveName,
    entry: mode === 2 ? pos : rt.editorLive ? -1 : state.playlist.findIndex((x) => x.id === state.activeId),
    entries: state.playlist.length,
    shuffleSeconds: state.shuffleSeconds,
    held: rt.editorLive ? 'the emulator editor’s code plays; the sequencer waits until you pick a pattern' : undefined,
    at: atEntry ? rt.playlistPos : -1,
    atName: atEntry ? (patternById(atEntry.id)?.name ?? '') : '',
    picked: pickedBy() ?? undefined,
    editorName: rt.editorLive ? rt.liveName.replace(/^Editor: /, '') : undefined,
    unsaved: rt.editorLive || pickedBy() === 'editor' ? rt.editDirty : undefined,
    nextName: next ? (patternById(next.id)?.name ?? '') : undefined,
    leftMs: leftMs !== undefined ? Math.max(0, leftMs) : undefined,
  }
}
setStatusSource('emulator', emulatorStatus)
