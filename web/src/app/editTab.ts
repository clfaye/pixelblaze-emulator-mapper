// Edit tab: the pattern editor, compiled on the fly like the device's.

import { readPatternFile } from './patternFiles.ts'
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

export function setStatus(ok: boolean, text: string, line = 0): void {
  const st = $('status')
  st.className = 'status' + (ok ? '' : ' err')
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
  $('saveBtn').textContent = p ? 'Save' : 'Save New'
  $('saveNewBtn').hidden = !p
}

export function loadIntoEditor(p: SavedPattern | undefined): void {
  rt.editingId = p?.id ?? null
  code.value = p?.source ?? ''
  $<HTMLInputElement>('patternName').value = p?.name ?? ''
  rt.editDirty = false
  editorError = null
  setStatus(true, p ? 'Looks ok, pattern is live!' : 'Enter code above. Everything you type is compiled on the fly.')
  updateEditTitle()
}

export function newEditorBuffer(): void {
  rt.editingId = null
  code.value = `export function beforeRender(delta) {
  t1 = time(0.1)
}

export function render(index) {
  h = t1 + index / pixelCount
  s = 1
  v = 1
  hsv(h, s, v)
}
`
  $<HTMLInputElement>('patternName').value = ''
  rt.editDirty = true
  updateEditTitle()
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
  setStatus(true, 'Looks ok, pattern is live!')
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
  const name = $<HTMLInputElement>('patternName').value.trim() || 'Untitled pattern'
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
  setStatus(true, `Saved "${name}".`)
  renderAll()
}
$('saveBtn').addEventListener('click', () => savePattern(false))
$('saveNewBtn').addEventListener('click', () => savePattern(true))
$('editNew').addEventListener('click', newEditorBuffer)
$('exportBtn').addEventListener('click', () =>
  download(`${safeFile($<HTMLInputElement>('patternName').value || 'pattern')}.js`, code.value, 'text/javascript')
)
$('openFile').addEventListener('click', () => $<HTMLInputElement>('fileInput').click())
$<HTMLInputElement>('fileInput').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!f) return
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
  runEditor()
})
