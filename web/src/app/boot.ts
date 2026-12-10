// (Re)loading the page's state into the UI: at startup, and after Restore or Reset in Settings.

import { loadIntoEditor, newEditorBuffer } from './editTab.ts'
import { showMode } from './emuFirmware.ts'
import { mapLiveText, refreshMapGutter, setMapStatus } from './mapperTab.ts'
import { renderAll } from './render.ts'
import { activate, applyMapFromState, rt, views } from './runtime.ts'
import { loadSettingsForm } from './settingsTab.ts'
import { patternById, save, state } from './state.ts'

export function boot(): void {
  loadSettingsForm()
  showMode() // the emulator's firmware mode (emuFirmware.ts)
  for (const v of Object.values(views)) v.setGamma(state.settings.gamma)
  const err = applyMapFromState()
  if (err) setMapStatus(false, `Saved map couldn't be loaded: ${err}`)
  else setMapStatus(true, mapLiveText(), state.mapText.trim() ? 'live' : 'muted')
  refreshMapGutter()
  const first = patternById(state.activeId) ?? state.patterns[0]
  if (first) {
    activate(first.id, { keepEditor: true })
    loadIntoEditor(first)
  } else {
    rt.liveName = ''
    newEditorBuffer()
  }
  save()
  renderAll()
}
