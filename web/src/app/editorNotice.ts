// The emulator editor's notice text (emuEditNotice.ts): when the emulator preview isn't playing the editor's code,
// and why. No page here, so it can be tested on its own.

export interface EditorPlaying {
  editorLive: boolean // the editor's code is what plays
  error: { line: number } | null // the editor's code doesn't compile
  editingId: string | null // the saved pattern open in the editor (null for a new one)
  editingName: string
  dirty: boolean // the editor has changes not saved yet
  activeId: string | null // the saved pattern that plays when the editor's code doesn't
  activeName: string
  sequencing: boolean // the emulator's sequencer is moving through patterns
}

/** The notice's text ('' for none). */
export function editorNotice(s: EditorPlaying): string {
  const at = s.error?.line ? ` on line ${s.error.line}` : ''
  if (s.editorLive) return s.error ? `Playing the last version that compiled: the editor's code has an error${at}.` : ''
  if (!s.activeId) return ''
  if (s.activeId === s.editingId) {
    if (s.error) return `Playing the saved "${s.activeName}": the editor's changes have an error${at}.`
    return s.dirty ? `Playing the saved "${s.activeName}", not your changes in the editor.` : ''
  }
  const open = s.editingName ? `"${s.editingName}"` : 'the new pattern'
  return `Playing "${s.activeName}", not ${open} open in the emulator editor${s.sequencing ? ' (its sequencer moved on)' : ''}.`
}
