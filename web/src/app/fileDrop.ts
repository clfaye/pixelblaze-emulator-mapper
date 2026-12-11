// Firmware 4: drop a file anywhere on the page to open it. A pattern (.epe, .pbp, .js, .txt) opens in the editor of
// whatever the menu at the top left has picked (the emulator, or the Pixelblaze, where it plays at once); a backup
// archive (.pbb) opens Settings > Backup ready to restore onto a firmware 4 Pixelblaze. Drops a tab handles itself
// (an SVG gradient on Palettes, a pattern onto the Playlist timeline, videos on Map from videos) are left to it.

import { api, isDesktop, message } from './bridge.ts'
import { connection } from './connection.ts'
import { showArchiveRestore } from './deviceSettings.ts'
import { el } from './dom.ts'
import { openPatternFile } from './editTab.ts'
import { following } from './followerMode.ts'
import { openFile } from './pbEditor.ts'
import { rt } from './runtime.ts'
import { showTab } from './tabs.ts'
import { onDevice } from './target.ts'
import { toast } from './toast.ts'

const PATTERN = /\.(epe|pbp|js|txt)$/i
const OWN_DROPS = new Set(['palettes', 'videos']) // tabs whose whole page takes drops of their own

async function open(f: File): Promise<void> {
  if (/\.pbb$/i.test(f.name)) {
    const dev = connection.device()
    if (!isDesktop() || !onDevice() || !dev || dev.level !== 'v4')
      return toast('A backup archive (.pbb) restores onto a firmware 4 Pixelblaze: pick one in the menu first.', 'err')
    try {
      const sum = await api().device_archive_load(f.name, await f.text())
      showTab('settings')
      showArchiveRestore(dev, sum)
      document.getElementById('devBackupCard')?.scrollIntoView({ block: 'center' })
    } catch (e) {
      toast(message(e), 'err')
    }
    return
  }
  if (!PATTERN.test(f.name))
    return toast('That file could not be opened; pattern files end in .epe, .pbp, .js, or .txt.', 'err')
  if (following()) return toast("Can't open a pattern while following another device.", 'err')
  showTab('edit')
  if (onDevice()) await openFile(f)
  else await openPatternFile(f)
}

export function setupFileDrop(): void {
  const overlay = el(
    'div',
    { cls: 'dropall' },
    el('b', { textContent: 'Drop to open' }),
    el('span', { textContent: 'A pattern (.epe, .pbp, .js, .txt) or a backup archive (.pbb)' })
  )
  overlay.hidden = true
  document.body.append(overlay)
  let depth = 0
  const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files') && !OWN_DROPS.has(rt.currentTab)
  window.addEventListener('dragenter', (e) => {
    if (!files(e)) return
    depth++
    overlay.hidden = false
  })
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1)
    if (!depth) overlay.hidden = true
  })
  window.addEventListener('dragover', (e) => {
    if (files(e)) e.preventDefault()
  })
  window.addEventListener('drop', (e) => {
    depth = 0
    overlay.hidden = true
    if (e.defaultPrevented || !files(e)) return // a tab took it (the Playlist timeline)
    const f = e.dataTransfer?.files[0]
    if (!f) return
    e.preventDefault()
    void open(f)
  })
}
