// Mapper tab: open and save map files (a JSON array of points, or a map function), in the
// browser and the desktop app alike. Like typing in the editor, an opened map goes live at once
// and is kept when you click Save.

import { $, download } from './dom.ts'
import { applyMapLive, mapText, refreshMapGutter } from './mapperTab.ts'
import { rt } from './runtime.ts'

export function mapXferSay(text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $('mapXferMsg')
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

/** Put map source into the editor and apply it (not saved until Save). */
export function loadMapText(text: string): void {
  mapText.value = text
  rt.mapDirty = true
  refreshMapGutter()
  applyMapLive()
}

export function setupMapFiles(): void {
  $('mapOpen').addEventListener('click', () => $<HTMLInputElement>('mapFile').click())
  $<HTMLInputElement>('mapFile').addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0]
    ;(e.target as HTMLInputElement).value = ''
    if (!f) return
    loadMapText(await f.text())
    mapXferSay(`Opened ${f.name}. Click Save to keep it as this app's map.`, 'ok')
  })
  $('mapSaveFile').addEventListener('click', async () => {
    const text = mapText.value.trim()
    if (!text) {
      mapXferSay('The map is empty.', 'err')
      return
    }
    const isFunction = text.startsWith('function')
    const where = await download(isFunction ? 'pixelmap.js' : 'pixelmap.json', text, 'application/json')
    if (where) mapXferSay(`Saved ${where}`, 'ok')
  })
}
