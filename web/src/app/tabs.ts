// Switching between the tabs: firmware 4's (Patterns, Playlist, Palettes, Edit, Mapper, Controls, Settings, WiFi)
// and Map from videos.

import { $ } from './dom.ts'
import { refreshGutter } from './editTab.ts'
import { refreshMapGutter } from './mapperTab.ts'
import { renderAll } from './render.ts'
import { rt } from './runtime.ts'

export const TABS = [
  'patterns',
  'playlist',
  'palettes',
  'edit',
  'mapper',
  'controls',
  'inputs',
  'settings',
  'wifi',
  'videos',
] as const
export type Tab = (typeof TABS)[number]

export function showTab(t: Tab): void {
  rt.currentTab = t
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button'))
    b.classList.toggle('active', b.dataset.tab === t)
  for (const s of TABS) $(`tab-${s}`).hidden = s !== t
  try {
    sessionStorage.setItem('pbemu:tab', t)
  } catch {
    /* ignore */
  }
  if (t === 'edit') refreshGutter()
  if (t === 'mapper') refreshMapGutter()
  renderAll()
}
for (const b of document.querySelectorAll<HTMLButtonElement>('.tabs button'))
  b.addEventListener('click', () => showTab(b.dataset.tab as Tab))
