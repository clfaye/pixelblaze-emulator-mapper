// Firmware 4's Edit and Mapper tabs: the parts set up once at start (after boot() has loaded the editor and map).

import { setupEditHistory } from './editHistory.ts'
import { setupEditV4 } from './editV4.ts'
import { setupMapperViews } from './mapperViews.ts'
import { setupPreviewSettings } from './previewSettings.ts'
import { setupSidePanels } from './reference.ts'

export function setupEditMapperV4(): void {
  setupPreviewSettings()
  setupSidePanels()
  setupEditV4()
  setupEditHistory()
  setupMapperViews()
}
