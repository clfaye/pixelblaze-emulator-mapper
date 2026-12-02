// Desktop app: the library (patterns, playlist, map, settings) lives in a file in the app's data
// folder, written by Python, instead of only in the window's web storage, which is limited to a
// few MB. At startup the file wins; the first time, the library from web storage is moved into it.

import { api, message } from './bridge.ts'
import { boot } from './boot.ts'
import { renderAll } from './render.ts'
import { seedStockPatterns } from './seedPatterns.ts'
import { parseState, replaceState, save, saveTarget } from './state.ts'

let ready: Promise<void> = Promise.resolve()
/** Resolves once the library file has been read (or moved over). */
export const libraryReady = (): Promise<void> => ready

export function setupLibraryFile(): void {
  ready = (async () => {
    const text = await api().library_load()
    const fromFile = parseState(text)
    if (fromFile) {
      replaceState(fromFile)
      boot()
      seedStockPatterns() // no-op unless this file predates the stock set
    }
    saveTarget.file = (json) => api().library_save(json)
    if (!fromFile) save() // first run with the file: move the current library into it
    renderAll()
  })().catch((e: unknown) => {
    const m = document.getElementById('importMsg')
    if (m) {
      m.textContent = `Couldn't open the library file, using this window's copy: ${message(e)}`
      m.className = 'small err'
    }
  })
}
