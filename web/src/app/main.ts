// Entry point. The page is laid out like the Pixelblaze web UI (Patterns / Edit / Mapper / Settings)
// and bundled into one offline HTML file by scripts/build.mjs. Importing a tab's module wires up its
// controls; this file loads the saved state, picks the starting tab and starts the frame loop.

import { boot } from './boot.ts'
import { $ } from './dom.ts'
import { whenDesktop } from './bridge.ts'
import { setupDiagnostics, setupScanPanel } from './desktop.ts'
import { setupDeviceBar } from './deviceBar.ts'
import { setupDeviceMaps } from './deviceMaps.ts'
import { setupDeviceStartup } from './deviceStartup.ts'
import { setupDevicePatterns } from './devicePatterns.ts'
import { setupDevicePlaylist } from './devicePlaylist.ts'
import { setupPlaylistSync } from './playlistSync.ts'
import { setupDevicePreviews } from './devicePreviews.ts'
import { setupPbEditor } from './pbEditor.ts'
import { setupPbControls } from './pbControls.ts'
import { setupPbStrip } from './pbStrip.ts'
import { setupDeviceSettings } from './deviceSettings.ts'
import { setupOnlineLibrary } from './onlineLibrary.ts'
import { seedStockPatterns } from './seedPatterns.ts'
import { setupLibraryFile } from './libraryFile.ts'
import { setupPcAudio } from './pcAudio.ts'
import { setupLiveView } from './liveView.ts'
import { setupMcpTools } from './mcpTools.ts'
import { setupEmuFirmware, setupFirmwareFollow } from './emuFirmware.ts'
import { setupPortPanel } from './portPanel.ts'
import { setupHeader } from './header.ts'
import { setupPixelWarnings } from './pixelWarning.ts'
import { setupPlaylistTab } from './playlistTab.ts'
import { setupPalettesTab } from './palettesTab.ts'
import { setupInputsTab } from './inputsTab.ts'
import { setupControlsTab } from './controlsTab.ts'
import { setupWifiTab } from './wifiTab.ts'

// Keep --pin-h equal to the pinned header's height, so sticky panels sit just below it.
{
  const track = (id: string, prop: string) => {
    const e = $(id)
    const setH = () => {
      if (e.offsetHeight) document.documentElement.style.setProperty(prop, `${e.offsetHeight}px`)
    }
    new ResizeObserver(setH).observe(e)
    setH()
  }
  track('pinnedTop', '--pin-h')
}
import { setupMapFiles } from './mapFiles.ts'
import { setupEditMapperV4 } from './editMapperV4.ts'
import { frame } from './frame.ts'
import { mapText, refreshMapGutter, saveMap } from './mapperTab.ts'
import { renderAll, renderMapShow } from './render.ts'
import { activate, rt } from './runtime.ts'
import { state, uid } from './state.ts'
import { type Tab, TABS, showTab } from './tabs.ts'
import { queuePreview } from './thumbs.ts'
import { setupHeaderPanels } from './headerPanels.ts'
import { setupSeqStatus } from './seqStatus.ts'
import { setupFollowerMode } from './followerMode.ts'
import { setupFileDrop } from './fileDrop.ts'
import { setupSplitters } from './splitters.ts'
import { setupTips } from './tips.ts'

let startTab: Tab = 'patterns'
try {
  const t = sessionStorage.getItem('pbemu:tab') as Tab | null
  if (t && TABS.includes(t)) startTab = t
} catch {
  /* storage blocked: start on Patterns */
}
boot()
setupPalettesTab() // before the emulator's palette menu: the emulator's palettes come from the library
setupEmuFirmware() // the emulator's Firmware 3 / 4 switch, speed and palette (header)
setupPortPanel() // Patterns: Port to firmware 4…
setupTips()
setupSplitters()
if (seedStockPatterns()) renderAll()
setupMapFiles()
setupPixelWarnings() // the emulator's pixel count against its map (Mapper, Edit)
setupEditMapperV4() // firmware 4's Edit and Mapper layouts: side panels, autosave history, Layout / Coordinates
setupControlsTab() // Controls: the emulator's placed inputs, or the Pixelblaze's controls
setupInputsTab() // Inputs: the emulator's simulated hardware, remote, OSC and DMX
setupWifiTab() // WiFi: the Pixelblaze's (a note on the emulator)
showTab(startTab)
requestAnimationFrame(frame)

// Desktop app only: the Pixelblaze connection (the header menu, and every tab's Pixelblaze side), "Map from
// videos", and Settings > Support. The parts that listen to the connection are set up before the header
// reconnects to the remembered device.
whenDesktop(setupLibraryFile) // first: the other parts work on the library it loads
whenDesktop(setupDiagnostics)
whenDesktop(setupPcAudio)
whenDesktop(setupDevicePreviews) // before the live view: it fills in their status lines
whenDesktop(setupLiveView)
whenDesktop(setupFirmwareFollow) // before the header reconnects: the emulator follows the Pixelblaze's firmware
whenDesktop(() => {
  setupDeviceStartup() // before the device modules: start-up order (deviceStartup.ts)
  setupDevicePatterns()
  setupDevicePlaylist()
  setupPlaylistSync()
  setupPbEditor()
  setupPbControls()
  setupPbStrip()
  setupDeviceMaps()
  setupDeviceSettings()
  setupOnlineLibrary()
  setupMcpTools() // the AI connector's tools and its Settings card
})
whenDesktop(() =>
  setupScanPanel({
    pixelCount: () => state.settings.pixelCount,
    playPattern(name, source) {
      let p = state.patterns.find((x) => x.name === name)
      if (p) p.source = source
      else {
        p = { id: uid(), name, source }
        state.patterns.unshift(p)
      }
      queuePreview(p.id)
      activate(p.id)
    },
    setMap(text) {
      mapText.value = text
      refreshMapGutter()
      saveMap()
    },
    showPatternInPreview() {
      rt.mapShow = 'pattern'
      renderMapShow()
      showTab('mapper') // its emulator preview shows the pattern on the map
    },
    mapMode: () => state.mapMode,
    setPixelCount(n) {
      const e = $<HTMLInputElement>('setPixels')
      e.value = String(n)
      e.dispatchEvent(new Event('change'))
    },
  })
)
whenDesktop(setupDeviceBar)
setupPlaylistTab() // the Playlist tab's timeline (the emulator's or the Pixelblaze's playlist)
setupHeader() // after the connection's listeners: the header follows the picked target
setupHeaderPanels() // firmware 4's brightness panel and status menu
setupSeqStatus() // the one statement above Patterns Sequencer
setupFileDrop() // drop a pattern or a .pbb anywhere, as on firmware 4
whenDesktop(setupFollowerMode) // a Pixelblaze following a leader: Patterns, Playlist, Palettes hidden; Edit is View
