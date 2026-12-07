// Redrawing the parts of the page that depend on what's playing.

import { $, el } from './dom.ts'
import { controlKey, rebuildAllControls } from './controls.ts'
import { code } from './editTab.ts'
import { kindsOf, renderPatternList, renderPlaylist, renderSeq } from './patternsTab.ts'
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
  const seqText =
    state.seqMode === 'off'
      ? 'Sequencer off: the selected pattern keeps playing.'
      : state.seqMode === 'shuffle'
        ? 'Shuffling all saved patterns.'
        : `Playing the playlist (${state.playlist.length} patterns).`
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
