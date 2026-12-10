// Redrawing the parts of the page that depend on what's playing.

import { sequencerLine } from './sequencerText.ts'
import { $, el } from './dom.ts'
import { controlKey, rebuildAllControls } from './controls.ts'
import { code } from './editTab.ts'
import { kindsOf, renderPatternList, renderPlaylist, renderSeq, sequencerRunning } from './patternsTab.ts'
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
export function renderMapShow(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#mapShow button')) {
    const on = b.dataset.show === rt.mapShow
    b.classList.toggle('active', on)
    b.setAttribute('aria-checked', String(on))
  }
  $('mapShowHelp').textContent = MAP_SHOW_HELP[rt.mapShow]
  $('mapShowName').textContent = rt.mapShow === 'pattern' ? rt.liveName || 'Nothing playing' : ''
  $('mapControlsBox').hidden = rt.mapShow !== 'pattern'
}
for (const b of document.querySelectorAll<HTMLButtonElement>('#mapShow button')) {
  b.addEventListener('click', () => {
    rt.mapShow = b.dataset.show as typeof rt.mapShow
    try {
      localStorage.setItem('pbemu:mapShow', rt.mapShow)
    } catch {
      /* ignore */
    }
    renderMapShow()
  })
}

let lastControlsSig = ''
export function renderAll(): void {
  $('nowName').textContent = (rt.running ? '▶ ' : '⏸ ') + (rt.liveName || 'Nothing playing')
  // The playing pattern's 1D / 2D / 3D / Sound tags at the left end of the row, as on the Pixelblaze's row above.
  const source = rt.editorLive ? code.value : (patternById(state.activeId)?.source ?? '')
  const tags = $('emuNowTags')
  tags.textContent = ''
  for (const k of source ? kindsOf(source) : []) tags.append(el('span', { cls: 'tag kind k' + k, textContent: k }))
  renderMapShow()
  const mode = state.seqMode === 'off' ? 0 : state.seqMode === 'shuffle' ? 1 : 2
  // The playlist position follows what plays (after a restart, or a pattern picked from the library), so the
  // highlighted row, this line and Next agree.
  if (!rt.editorLive && state.playlist[rt.playlistPos]?.id !== state.activeId) {
    const at = state.playlist.findIndex((x) => x.id === state.activeId)
    if (at >= 0) rt.playlistPos = at
  }
  const pos = state.playlist[rt.playlistPos]?.id === state.activeId ? rt.playlistPos : -1
  const seqText = sequencerLine({
    mode,
    running: sequencerRunning(),
    playing: rt.editorLive ? '' : rt.liveName,
    entry: rt.editorLive ? -1 : pos >= 0 ? pos : state.playlist.findIndex((x) => x.id === state.activeId),
    entries: state.playlist.length,
    shuffleSeconds: state.shuffleSeconds,
    held: rt.editorLive ? 'the emulator editor’s code plays until you pick a pattern' : undefined,
  })
  $('seqInfo').textContent = seqText
  renderSeq()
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
