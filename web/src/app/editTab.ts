// Edit tab: the pattern editor, compiled on the fly like the device's.

import { askDiscard, needsName } from './editGuards.ts'
import { NEW_PATTERN_SOURCE } from './editHistoryText.ts'
import { readPatternFile, toEpe } from './patternFiles.ts'
import { createCodeEditor } from './codeEditor.ts'
import { $, download, safeFile } from './dom.ts'
import { renderAll } from './render.ts'
import { rt, runSource } from './runtime.ts'
import { type SavedPattern, patternById, save, state, uid } from './state.ts'
import { queuePreview } from './thumbs.ts'

// The pattern editor is Ace, configured like the device's (see codeEditor.ts).
export const codeEditor = createCodeEditor($('code'), { pixelblaze: true })
export const code = {
  get value(): string {
    return codeEditor.getValue()
  },
  set value(v: string) {
    codeEditor.setValue(v)
  },
}
let errorLine = 0
/** The editor's code doesn't compile (the last version that did keeps playing), or null. */
export let editorError: { msg: string; line: number } | null = null

export function refreshGutter(): void {
  codeEditor.resize()
}

/** Things other modules do when the editor's pattern is loaded, replaced or saved (editHistory.ts). */
export const editorEvents = {
  loaded: [] as (() => void)[], // a pattern, a new one or a file was put in the editor
  saved: [] as (() => void)[],
}
const emit = (list: (() => void)[]) => list.forEach((fn) => fn())

/** The status band over the editor (firmware 4's: blue while live, red for an error, green once saved). */
export function setStatus(ok: boolean, text: string, line = 0, tone: '' | 'muted' | 'saved' = ''): void {
  const st = $('status')
  st.className = 'status' + (ok ? (tone ? ' ' + tone : '') : ' err')
  st.textContent = text
  st.title = line ? 'Click to jump to the line' : ''
  errorLine = line
  codeEditor.setError(ok ? 0 : line, ok ? null : text)
}
$('status').addEventListener('click', () => {
  if (errorLine) codeEditor.gotoLine(errorLine)
})

export function updateEditTitle(): void {
  const p = patternById(rt.editingId)
  $('editTitle').textContent = p
    ? `${p.name}${rt.editDirty ? ' (unsaved)' : ''}`
    : `New Pattern${rt.editDirty ? ' (unsaved)' : ''}`
  $('saveBtn').textContent = p ? 'Save Changes' : 'Save New'
  $('saveNewBtn').hidden = !p
}

export function loadIntoEditor(p: SavedPattern | undefined): void {
  rt.editingId = p?.id ?? null
  code.value = p?.source ?? ''
  $<HTMLInputElement>('patternName').value = p?.name ?? ''
  rt.editDirty = false
  editorError = null
  if (p) setStatus(true, 'Looks ok, the pattern is live!')
  else setStatus(true, 'Enter a pattern below.', 0, 'muted')
  updateEditTitle()
  emit(editorEvents.loaded)
}

/** "+ New Pattern", as firmware 4's: its example program in the editor (playing, not saved, not counted as an
 * edit), the Name box empty. */
export function newEditorBuffer(): void {
  rt.editingId = null
  code.value = NEW_PATTERN_SOURCE
  $<HTMLInputElement>('patternName').value = ''
  rt.editDirty = false
  updateEditTitle()
  emit(editorEvents.loaded)
  runEditor()
}

/** Compile the editor buffer; when valid it becomes the live pattern (like the device editor). */
export function runEditor(): void {
  const err = runSource(code.value, 'editor')
  if (err) {
    editorError = { msg: err.msg, line: err.line }
    setStatus(false, err.msg, err.line)
    return
  }
  editorError = null
  rt.editorLive = true
  rt.liveName = `Editor: ${$<HTMLInputElement>('patternName').value || 'new pattern'}`
  if (code.value.trim()) setStatus(true, 'Looks ok, the pattern is live!')
  else setStatus(true, 'Enter a pattern below.', 0, 'muted')
  renderAll()
}

let compileTimer = 0
codeEditor.onChange(() => {
  rt.editDirty = true
  updateEditTitle()
  clearTimeout(compileTimer)
  compileTimer = window.setTimeout(runEditor, 250)
})
codeEditor.onSave(() => savePattern(false))
$('patternName').addEventListener('input', () => {
  rt.editDirty = true
  updateEditTitle()
})

export function savePattern(asNew: boolean): void {
  const name = $<HTMLInputElement>('patternName').value.trim()
  if (!name) return setStatus(false, 'Give the pattern a name first.') // as firmware 4: no saving without one
  $<HTMLInputElement>('patternName').value = name
  let p = asNew ? undefined : patternById(rt.editingId)
  if (p) {
    p.name = name
    p.source = code.value
  } else {
    p = { id: uid(), name, source: code.value }
    state.patterns.unshift(p)
  }
  // Like the device, saving keeps the control settings the editor was playing with.
  if (rt.editorLive && state.controls.editor)
    state.controls[p.id] = { ...(state.controls[p.id] ?? {}), ...state.controls.editor }
  queuePreview(p.id)
  rt.editingId = p.id
  rt.editDirty = false
  if (rt.editorLive || state.activeId === p.id) {
    state.activeId = p.id
    rt.editorLive = false
    rt.liveName = p.name
  }
  save()
  updateEditTitle()
  setStatus(true, `Saved "${name}".`, 0, 'saved')
  emit(editorEvents.saved)
  renderAll()
}
$('saveBtn').addEventListener('click', () => savePattern(false))
$('saveNewBtn').addEventListener('click', () => savePattern(true))
$('editNew').addEventListener('click', async () => {
  const name = $<HTMLInputElement>('patternName').value
  if (await askDiscard($('editNew'), rt.editDirty, name, 'A new pattern')) newEditorBuffer()
})
needsName($<HTMLInputElement>('patternName'), [
  $<HTMLButtonElement>('saveBtn'),
  $<HTMLButtonElement>('saveNewBtn'),
  $<HTMLButtonElement>('exportBtn'),
])
$('exportBtn').addEventListener('click', () => {
  // As firmware 4's download button: an .epe (name, id, code, preview) named after the pattern.
  const name = $<HTMLInputElement>('patternName').value.trim()
  const p = patternById(rt.editingId)
  void download(
    `${safeFile(name || 'pattern')}.epe`,
    toEpe({ name, id: p?.id ?? '', source: code.value, preview: p?.preview }),
    'application/json'
  )
})
$('openFile').addEventListener('click', () => $<HTMLInputElement>('fileInput').click())
$<HTMLInputElement>('fileInput').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (f) void openPatternFile(f)
})

/** Open a pattern file (.epe, .pbp, .js, .txt) in the emulator's editor, unsaved, and play it. */
export async function openPatternFile(f: File): Promise<void> {
  let file
  try {
    file = await readPatternFile(f)
  } catch (err) {
    setStatus(false, (err as Error).message)
    return
  }
  rt.editingId = null
  code.value = file.source
  $<HTMLInputElement>('patternName').value = file.name
  rt.editDirty = true
  updateEditTitle()
  emit(editorEvents.loaded)
  runEditor()
}
