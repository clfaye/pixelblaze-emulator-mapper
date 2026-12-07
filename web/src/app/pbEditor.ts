// Edit tab, desktop app: the "Pixelblaze editor" next to the emulator's. It opens the pattern the Pixelblaze plays,
// following it while there are no unsaved edits (or one picked with Edit on the Patterns tab, which it stays on), plays your edits on the Pixelblaze as you type, like its own web
// editor (compiled with its own compiler, not saved), and Save keeps them there. Send to emulator / Send to
// Pixelblaze move the code between the two editors.

import { api, message } from './bridge.ts'
import { createCodeEditor } from './codeEditor.ts'
import { connection, deviceKey } from './connection.ts'
import { $ } from './dom.ts'
import {
  deviceList,
  devicePattern,
  deviceRowExtras,
  forgetDevicePattern,
  linked,
  reloadDevicePatterns,
} from './devicePatterns.ts'
import { code, loadIntoEditor } from './editTab.ts'
import { renderPatternList } from './patternsTab.ts'
import { activate, rt } from './runtime.ts'
import { type SavedPattern, patternById, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { queuePreview } from './thumbs.ts'

const editor = createCodeEditor($('pbCode'), { pixelblaze: true })
let pid: string | null = null // the device pattern in the editor
let preview = '' // its preview picture (kept when saving)
let dirty = false
let picked = false // opened on purpose (Edit, Send to Pixelblaze): stay on it instead of following what plays
let loading = false
// The code as opened or last saved: only a real difference from it counts as an edit. (The code editor reports a
// change a moment after its text is set, so a flag around setValue isn't enough.)
let loaded = ''
let runId: string | null = null // the id the Pixelblaze plays the last live run under
let runTimer = 0
let runs = Promise.resolve()

function status(ok: boolean, text: string): void {
  const st = $('pbStatus')
  st.className = 'status' + (ok ? '' : ' err')
  st.textContent = text
}

function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('pbEditMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

const nameOf = (id: string): string => deviceList().find((x) => x.id === id)?.name ?? 'pattern'

/** Open a device pattern in the Pixelblaze editor. */
export async function openOnDevice(id: string, force = false): Promise<void> {
  const dev = connection.device()
  if (!dev || loading || (dirty && !force)) return
  loading = true
  try {
    status(true, `Opening "${nameOf(id)}" from ${dev.name}…`)
    const full = await devicePattern(id) // the copy kept on this computer, or downloaded
    if (!full) throw new Error(`Couldn’t read "${nameOf(id)}" from ${dev.name}.`)
    pid = id
    preview = full.preview
    editor.setValue(full.source)
    loaded = editor.getValue() // as the editor holds it (it may tidy line endings): only real typing differs
    dirty = false
    $<HTMLInputElement>('pbEditName').value = full.name
    $('pbEditTitle').textContent = full.name
    status(true, `"${full.name}" from ${dev.name}. Edits play on the Pixelblaze as you type; Save keeps them there.`)
  } catch (e) {
    status(false, message(e))
  } finally {
    loading = false
  }
}

/** Follow what the Pixelblaze plays while the editor has no unsaved edits. */
function follow(): void {
  const dev = connection.device()
  if (!dev || !connection.usable() || rt.currentTab !== 'edit' || dirty || picked || loading) return
  const playing = dev.activeProgramId
  if (playing && playing !== pid && deviceList().some((x) => x.id === playing)) void openOnDevice(playing)
}

/** Play the editor's code on the Pixelblaze without saving it (one run at a time, the latest wins). */
function runLive(): void {
  runs = runs.then(async () => {
    const dev = connection.device()
    const source = editor.getValue()
    if (!dev || !dirty || source === loaded) return // nothing edited: never run anything on the Pixelblaze
    try {
      const bytecode = await connection.compile(source)
      if (editor.getValue() !== source) return // more typing came in: the next run plays that
      runId = await api().device_run(dev.address, bytecode, $<HTMLInputElement>('pbEditName').value || 'Edited pattern')
      status(true, `Playing your edit on ${dev.name} (not saved). Save keeps it.`)
    } catch (e) {
      status(false, message(e))
    }
  })
}

async function saveOnDevice(): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  const name = $<HTMLInputElement>('pbEditName').value.trim() || 'Untitled pattern'
  try {
    status(true, `Saving "${name}" on ${dev.name}…`)
    const bytecode = await connection.compile(editor.getValue())
    const id = await api().device_save_pattern(dev.address, name, editor.getValue(), bytecode, preview, pid)
    forgetDevicePattern(id)
    pid = id
    loaded = editor.getValue()
    dirty = false
    $('pbEditTitle').textContent = name
    await api().device_play(dev.address, id) // the saved version, not the last live run
    status(true, `Saved "${name}" on ${dev.name}.`)
    await reloadDevicePatterns()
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
  const name = $<HTMLInputElement>('pbEditName').value.trim() || 'Untitled pattern'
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
    picked = true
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
    await connection.refresh()
  } catch (e) {
    say(message(e), 'err')
  }
}

/** What the Pixelblaze editor has open, for the notice on the Pixelblaze preview. */
export function editorOpen(): { pid: string; name: string; runId: string | null; dirty: boolean } | null {
  if (!pid || !connection.usable()) return null
  return { pid, name: $<HTMLInputElement>('pbEditName').value || nameOf(pid), runId, dirty }
}

/** Play what the Pixelblaze editor has open: the unsaved edit if there is one, else the saved pattern. */
export function playEditorPattern(): void {
  if (!pid) return
  if (dirty) runLive()
  else void playOnDevice(pid)
}

/** The code open in the Pixelblaze editor (for the controls of a live edit, which isn't saved anywhere yet). */
export const editorSource = (): string => editor.getValue()

export function setupPbEditor(): void {
  editor.onChange(() => {
    if (editor.getValue() === loaded) return // not typed: the text was set, or typed back to what it was
    dirty = true
    clearTimeout(runTimer)
    runTimer = window.setTimeout(runLive, 800)
  })
  editor.onSave(() => void saveOnDevice())
  $('pbEditSave').addEventListener('click', () => void saveOnDevice())
  $('pbEditReload').addEventListener('click', () => {
    const id = connection.device()?.activeProgramId
    picked = false // follow what it plays again
    if (id && deviceList().some((x) => x.id === id)) void openOnDevice(id, true)
    else status(false, 'The Pixelblaze is playing something that isn’t among its saved patterns (an unsaved edit).')
  })
  $('pbEditSendEmu').addEventListener('click', () => sendToEmulator())
  $('editSendPb').addEventListener('click', () => void sendToDevice())
  deviceRowExtras.unshift((id, _name, add) =>
    add(
      'Edit',
      () => {
        picked = true
        showTab('edit')
        void (async () => {
          await openOnDevice(id, true)
          await playOnDevice(id) // like the emulator's Edit: what you edit is what plays
        })()
      },
      'Open it in the Pixelblaze editor (Edit tab)'
    )
  )
  const show = () => {
    const usable = connection.usable()
    $('pbEditBox').hidden = !usable
    $('pbEditOff').hidden = usable
    $<HTMLButtonElement>('editSendPb').hidden = !usable
    if (!usable) {
      pid = null
      dirty = false
      picked = false
    }
    follow()
  }
  connection.onChange(show)
  show()
  // Opening the Edit tab shows what the Pixelblaze plays (unless there are unsaved edits).
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button[data-tab="edit"]'))
    b.addEventListener('click', () => setTimeout(follow, 0))
}
