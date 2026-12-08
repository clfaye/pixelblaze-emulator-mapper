// Edit tab: the yellow notice above the emulator editor when the emulator preview isn't playing the editor's code,
// as the Pixelblaze editor has one (pbControls.ts). Typing plays the code (editTab.ts), and while it plays the
// emulator's sequencer waits; the notice covers the times it doesn't: the editor's code has an error (the last
// version that compiled keeps playing), or a pattern was picked or the sequencer moved on after a save.

import { $, el } from './dom.ts'
import { editorError, runEditor } from './editTab.ts'
import { rt } from './runtime.ts'
import { patternById, state } from './state.ts'
import { editorNotice } from './editorNotice.ts'

let shown = ''

/** About four times a second (frame.ts), on the Edit tab. */
export function updateEditorNotice(): void {
  const box = $('emuEditNotice')
  const editing = patternById(rt.editingId)
  const active = patternById(state.activeId)
  const text =
    rt.currentTab !== 'edit'
      ? ''
      : editorNotice({
          editorLive: rt.editorLive,
          error: editorError,
          editingId: rt.editingId,
          editingName: $<HTMLInputElement>('patternName').value.trim() || editing?.name || '',
          dirty: rt.editDirty,
          activeId: state.activeId,
          activeName: active?.name ?? '',
          sequencing: state.seqMode !== 'off' && rt.running,
        })
  if (text === shown) return
  shown = text
  box.textContent = ''
  box.hidden = !text
  if (!text) return
  box.append(text + ' ')
  if (editorError) return // nothing to play until it compiles; the line under the editor says what's wrong
  const play = el('button', { cls: 'btn xs', type: 'button', textContent: 'Play the editor’s code' })
  play.title = 'Play what the editor has; the emulator’s sequencer waits while it plays'
  play.addEventListener('click', () => runEditor())
  box.append(play)
}
