// Edit tab, desktop app: the "Pixelblaze editor" next to the emulator's, with the same toolbar (firmware 4's: Open
// file, + New Pattern, Switch pattern, Name, Preview, Save, Export, History). It holds only what you load into it:
// Edit on a Pixelblaze pattern (which also plays it there), Open what it plays, a file, + New Pattern (firmware 4's
// example, playing at once as on its page), or Send to Pixelblaze from the emulator editor; opening the Edit tab
// loads nothing by itself. Your edits play on the Pixelblaze as you type, like its own web editor (compiled with its
// own compiler, not saved), and Save keeps them there. What you type is autosaved as drafts kept per Pixelblaze
// (editHistory.ts), offered back like the emulator editor's. Send to emulator / Send to Pixelblaze move the code
// between the two editors.

import { api, message } from './bridge.ts'
import { createCodeEditor } from './codeEditor.ts'
import { connection, deviceKey } from './connection.ts'
import { $, download, safeFile } from './dom.ts'
import {
  deviceList,
  devicePattern,
  devicePreview,
  deviceRowExtras,
  forgetDevicePattern,
  linked,
  notePick,
  reloadDevicePatterns,
} from './devicePatterns.ts'
import { type EditHistory, createEditHistory } from './editHistory.ts'
import { askDiscard, needsName } from './editGuards.ts'
import { NEW_PATTERN_SOURCE } from './editHistoryText.ts'
import { code, loadIntoEditor } from './editTab.ts'
import { readPatternFile, toEpe } from './patternFiles.ts'
import { renderPatternList } from './patternsTab.ts'
import { activate, rt } from './runtime.ts'
import { type SavedPattern, patternById, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { onDevice, setTarget } from './target.ts'
import { queuePreview } from './thumbs.ts'
import { captureStrip } from './previewRetake.ts'
import { liveFrame } from './liveView.ts'
import { setPixelblazeEditorInfo } from './seqStatus.ts'

const editor = createCodeEditor($('pbCode'), { pixelblaze: true })
let pid: string | null = null // the device pattern in the editor (null: a new one, or nothing)
let preview = '' // its preview picture (kept when saving)
let dirty = false
let loading = false
// The code as opened or last saved: only a real difference from it counts as an edit. (The code editor reports a
// change a moment after its text is set, so a flag around setValue isn't enough.)
let loaded = ''
let runId: string | null = null // the id the Pixelblaze plays the last live run under
let runTimer = 0
let runs = Promise.resolve()
let history: EditHistory | null = null
// The saved code of the device patterns opened or saved here (a draft equal to it isn't offered back).
const savedSources = new Map<string, string>()
let sourcesFor = ''

function status(ok: boolean, text: string, tone: '' | 'muted' = ''): void {
  const st = $('pbStatus')
  st.className = 'status' + (ok ? (tone ? ' ' + tone : '') : ' err')
  st.textContent = text
}

function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('pbEditMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

const nameOf = (id: string): string => deviceList().find((x) => x.id === id)?.name ?? 'pattern'
const nameBox = () => $<HTMLInputElement>('pbEditName')

/** The title (the pattern's name, or New Pattern; "(unsaved)" after an edit) and the Save button's label. */
function updateTitle(): void {
  const saved = pid ? nameOf(pid) : ''
  $('pbEditTitle').textContent = `${pid ? nameBox().value.trim() || saved : 'New Pattern'}${dirty ? ' (unsaved)' : ''}`
  $('pbEditSave').textContent = pid ? 'Save Changes' : 'Save New'
}

/** Put code in the editor as a fresh editing session. */
function setEditor(source: string, opts: { id: string | null; name: string; preview: string; edited: boolean }): void {
  pid = opts.id
  preview = opts.preview
  editor.setValue(source)
  // As the editor holds it (it may tidy line endings): only real typing differs. An edited buffer (a file, a draft)
  // compares with nothing, so it counts as an edit at once.
  loaded = opts.edited ? '' : editor.getValue()
  dirty = opts.edited
  nameBox().value = opts.name
  updateTitle()
  history?.endSession()
}

/** Open a device pattern in the Pixelblaze editor. */
export async function openOnDevice(id: string, force = false): Promise<void> {
  const dev = connection.device()
  if (!dev || loading || (dirty && !force)) return
  loading = true
  try {
    status(true, `Opening "${nameOf(id)}" from ${dev.name}…`)
    const full = await devicePattern(id) // the copy kept on this computer, or downloaded
    if (!full) throw new Error(`Couldn’t read "${nameOf(id)}" from ${dev.name}.`)
    setEditor(full.source, { id, name: full.name, preview: full.preview, edited: false })
    savedSources.set(id, editor.getValue())
    status(true, `"${full.name}" from ${dev.name}. Edits play on the Pixelblaze as you type; Save keeps them there.`)
  } catch (e) {
    status(false, message(e))
  } finally {
    loading = false
  }
}

/** Play the editor's code on the Pixelblaze without saving it (one run at a time, the latest wins). ``force``: play
 * it although it wasn't typed in (+ New Pattern's example, as firmware 4 plays it at once). */
function runLive(force = false): void {
  runs = runs.then(async () => {
    const dev = connection.device()
    const source = editor.getValue()
    if (!dev || (!force && (!dirty || source === loaded))) return // nothing edited: never run anything on the Pixelblaze
    if (!source.trim()) {
      status(true, 'Enter a pattern below.', 'muted')
      return
    }
    try {
      const bytecode = await connection.compile(source)
      if (editor.getValue() !== source) return // more typing came in: the next run plays that
      runId = await api().device_run(dev.address, bytecode, nameBox().value || 'Edited pattern')
      status(
        true,
        force && !dirty
          ? `Looks ok, the pattern is live on ${dev.name}! (Not saved: name it and Save New.)`
          : `Playing your edit on ${dev.name} (not saved). Save keeps it.`
      )
    } catch (e) {
      status(false, message(e))
    }
  })
}

/** "+ New Pattern", as firmware 4's: its example program, playing on the Pixelblaze, not saved, the Name box empty. */
function newPattern(): void {
  if (!connection.device()) return
  clearTimeout(runTimer)
  setEditor(NEW_PATTERN_SOURCE, { id: null, name: '', preview: '', edited: false })
  runLive(true)
}

/** Open a pattern file in the Pixelblaze editor, unsaved, playing on the Pixelblaze. */
export async function openFile(f: File): Promise<void> {
  let file
  try {
    file = await readPatternFile(f)
  } catch (err) {
    status(false, (err as Error).message)
    return
  }
  setEditor(file.source, { id: null, name: file.name, preview: file.preview ?? '', edited: true })
  history?.remember()
  runLive()
}

/** Take the Pixelblaze editor's preview again (firmware 4: click the Preview picture), from its live LEDs. */
export async function retakePbPreview(): Promise<void> {
  if (!connection.device()) return
  status(true, 'Taking the preview again from its LEDs (5 seconds)…', 'muted')
  preview = await captureStrip(() => liveFrame()?.colors ?? null)
  status(true, pid ? 'New preview taken; Save Changes keeps it.' : 'New preview taken; Save New keeps it.')
}

/** As firmware 4's download button: an .epe (name, id, code, preview) named after the pattern. */
function exportPattern(): void {
  const name = nameBox().value.trim()
  void download(
    `${safeFile(name || 'pattern')}.epe`,
    toEpe({ name, id: pid ?? '', source: editor.getValue(), preview }),
    'application/json'
  )
}

async function saveOnDevice(): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  const name = nameBox().value.trim()
  if (!name) return status(false, 'Give the pattern a name first.') // as firmware 4: no saving without one
  try {
    status(true, `Saving "${name}" on ${dev.name}…`)
    const bytecode = await connection.compile(editor.getValue())
    const id = await api().device_save_pattern(dev.address, name, editor.getValue(), bytecode, preview, pid)
    forgetDevicePattern(id)
    pid = id
    loaded = editor.getValue()
    savedSources.set(id, loaded)
    dirty = false
    nameBox().value = name
    history?.saved()
    await api().device_play(dev.address, id) // the saved version, not the last live run
    status(true, `Saved "${name}" on ${dev.name}.`)
    await reloadDevicePatterns()
    updateTitle()
    await connection.refresh()
  } catch (e) {
    status(false, message(e))
  }
}

/** Pixelblaze editor → emulator: its code becomes a library pattern (its linked copy, else one of the same name,
 * else a new one), opened in the emulator editor. */
function sendToEmulator(): void {
  const dev = connection.device()
  if (!dev) return
  const name = nameBox().value.trim() || 'Untitled pattern'
  const source = editor.getValue()
  const key = deviceKey(dev)
  let p: SavedPattern | undefined = (pid ? linked(pid) : undefined) ?? state.patterns.find((x) => x.name === name)
  if (p) {
    p.name = name
    p.source = source
    p.previewKey = undefined
  } else {
    p = { id: uid(), name, source }
    if (preview) p.preview = preview
    state.patterns.push(p)
  }
  if (pid) p.devices = { ...(p.devices ?? {}), [key]: pid }
  queuePreview(p.id)
  save()
  loadIntoEditor(p)
  activate(p.id, { keepEditor: true })
  renderPatternList()
  say(`The emulator editor now has "${name}" (in your library).`, 'ok')
}

/** Emulator editor → Pixelblaze: save its code there (updating the linked copy), then open it here. */
async function sendToDevice(): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  const msg = $('editSendMsg')
  const lib = patternById(rt.editingId)
  const name = $<HTMLInputElement>('patternName').value.trim() || lib?.name || 'Untitled pattern'
  const key = deviceKey(dev)
  const linkedId = lib?.devices?.[key]
  const replace =
    linkedId && deviceList().some((x) => x.id === linkedId)
      ? linkedId
      : (deviceList().find((x) => x.name === name)?.id ?? null)
  try {
    msg.textContent = `Saving "${name}" on ${dev.name}…`
    msg.className = 'small muted'
    const source = code.value
    const bytecode = await connection.compile(source)
    const id = await api().device_save_pattern(dev.address, name, source, bytecode, lib?.preview ?? '', replace)
    forgetDevicePattern(id)
    if (lib) {
      lib.devices = { ...(lib.devices ?? {}), [key]: id }
      save()
    }
    await api().device_play(dev.address, id)
    await reloadDevicePatterns()
    await connection.refresh()
    msg.textContent = `${dev.name} now has "${name}" and plays it.`
    msg.className = 'small ok'
    dirty = false
    await openOnDevice(id, true)
  } catch (e) {
    msg.textContent = message(e)
    msg.className = 'small err'
  }
}

async function playOnDevice(id: string): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    await api().device_play(dev.address, id)
    runId = null
    await notePick(id, 'editor')
    await connection.refresh()
  } catch (e) {
    say(message(e), 'err')
  }
}

/** What the Pixelblaze editor has open, for the notice on the Pixelblaze preview. */
export function editorOpen(): { pid: string; name: string; runId: string | null; dirty: boolean } | null {
  if (!pid || !connection.usable()) return null
  return { pid, name: nameBox().value || nameOf(pid), runId, dirty }
}

/** Play what the Pixelblaze editor has open: the unsaved edit if there is one, else the saved pattern. */
export function playEditorPattern(): void {
  if (!pid) return
  if (dirty) runLive()
  else void playOnDevice(pid)
}

/** The code open in the Pixelblaze editor (for the controls of a live edit, which isn't saved anywhere yet). */
export const editorSource = (): string => editor.getValue()

/** The preview picture of the pattern in the Pixelblaze editor ('' for none), for the toolbar's Preview swatch. */
export const pbEditorPreview = (): string => preview || (pid ? devicePreview(pid) : '')

/** Re-measure the Pixelblaze editor (after its box changed size or was shown). */
export const resizePbEditor = (): void => editor.resize()

/** Open a Pixelblaze pattern in this editor and play it there, like the Patterns tab's Edit. */
export function editOnDevice(id: string): void {
  void (async () => {
    await openOnDevice(id, true)
    await playOnDevice(id) // like the emulator's Edit: what you edit is what plays
  })()
}

/** This Pixelblaze's drafts are kept under its own key; null while none is connected. */
function historyKey(): string | null {
  const dev = connection.device()
  return dev && connection.usable() ? `pbemu:editHistory:pb:${deviceKey(dev)}` : null
}

function setupHistory(): void {
  history = createEditHistory({
    storageKey: historyKey,
    ids: { bar: 'pbEditRestore', list: 'pbEditHistory', button: 'pbEditHistoryBtn' },
    showing: () => onDevice() && connection.usable(),
    source: () => editor.getValue(),
    name: () => nameBox().value.trim() || (pid ? nameOf(pid) : '') || 'New Pattern',
    patternId: () => pid,
    dirty: () => dirty,
    savedSource: (id) => savedSources.get(id),
    restore(d) {
      const id = d.patternId && deviceList().some((x) => x.id === d.patternId) ? d.patternId : null
      pid = id
      preview = id ? devicePreview(id) : ''
      editor.setValue(d.source)
      loaded = id ? (savedSources.get(id) ?? '') : ''
      dirty = true
      nameBox().value = d.name === 'New Pattern' ? '' : d.name
      updateTitle()
      runLive()
    },
  })
}

export function setupPbEditor(): void {
  // The "what's playing" statement names the editor's pattern when its code plays, and says if it isn't saved.
  setPixelblazeEditorInfo(() =>
    connection.usable() ? { name: nameBox().value || (pid ? nameOf(pid) : 'New pattern'), runId, unsaved: dirty } : null
  )
  editor.onChange(() => {
    if (editor.getValue() === loaded) return // not typed: the text was set, or typed back to what it was
    dirty = true
    updateTitle()
    history?.remember()
    clearTimeout(runTimer)
    runTimer = window.setTimeout(runLive, 800)
  })
  editor.onSave(() => void saveOnDevice())
  nameBox().addEventListener('input', () => {
    updateTitle()
    history?.remember()
  })
  $('pbEditSave').addEventListener('click', () => void saveOnDevice())
  $('pbEditNew').addEventListener('click', async () => {
    if (await askDiscard($('pbEditNew'), dirty, nameBox().value, 'A new pattern')) newPattern()
  })
  needsName(nameBox(), [$<HTMLButtonElement>('pbEditSave'), $<HTMLButtonElement>('pbExportBtn')])
  $('pbOpenFile').addEventListener('click', () => $<HTMLInputElement>('pbFileInput').click())
  $<HTMLInputElement>('pbFileInput').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const f = input.files?.[0]
    input.value = ''
    if (f) void openFile(f)
  })
  $('pbExportBtn').addEventListener('click', exportPattern)
  $('pbEditReload').addEventListener('click', () => {
    const id = connection.device()?.activeProgramId
    if (id && deviceList().some((x) => x.id === id)) void openOnDevice(id, true)
    else status(false, 'The Pixelblaze is playing something that isn’t among its saved patterns (an unsaved edit).')
  })
  $('pbEditSendEmu').addEventListener('click', () => sendToEmulator())
  $('editSendPb').addEventListener('click', () => void sendToDevice())
  deviceRowExtras.unshift((id, _name, add) =>
    add(
      'Edit',
      () => {
        setTarget('pixelblaze') // the Edit tab shows the Pixelblaze's editor
        showTab('edit')
        editOnDevice(id)
      },
      'Open it in the Pixelblaze editor (Edit tab)'
    )
  )
  setupHistory()
  const show = () => {
    const usable = connection.usable() // its own compiler, on firmware 2.x too
    $('pbEditBox').hidden = !usable
    $('pbEditOff').hidden = usable
    $<HTMLButtonElement>('editSendPb').hidden = !usable
    const key = historyKey()
    if (!usable) {
      pid = null
      dirty = false
    } else if (key && key !== sourcesFor) {
      // Another Pixelblaze: the editor starts empty, as firmware 4's page opens (the last one's drafts stay in its
      // own History).
      history?.endSession()
      sourcesFor = key
      savedSources.clear()
      clearTimeout(runTimer)
      history?.reload()
      setEditor('', { id: null, name: '', preview: '', edited: false })
      status(true, 'Enter a pattern below.', 'muted')
    }
    history?.reload()
  }
  connection.onChange(show)
  show()
}
