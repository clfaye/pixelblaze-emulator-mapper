// Settings tab, laid out as firmware 4's: sub-tabs over one centred column. With the Emulator target it shows the
// emulator's own settings (Controller, LEDs, Backup); with the Pixelblaze target, the Pixelblaze's (deviceSettings.ts).
// The App sub-tab (preview display, hover tips, AI connector, support) is there for both.

import { $, download } from './dom.ts'
import { onDevice, onTargetChange } from './target.ts'
import { subTabs } from './v4sections.ts'
import { boot } from './boot.ts'
import { mapText } from './mapperTab.ts'
import { restart } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { applyMapFromState, views } from './runtime.ts'
import { type Settings, type State, defaultState, replaceState, save, state } from './state.ts'

export function loadSettingsForm(): void {
  const s = state.settings
  $<HTMLInputElement>('setName').value = s.name
  $<HTMLInputElement>('setPixels').value = String(s.pixelCount)
  $<HTMLSelectElement>('setLedType').value = s.ledType
  $<HTMLSelectElement>('setOrder').value = s.colorOrder
  $<HTMLInputElement>('setMaxBright').value = String(Math.round(s.maxBrightness * 100))
  $<HTMLSelectElement>('setView').value = s.view
  $<HTMLInputElement>('setDot').value = String(s.dotScale)
  $<HTMLInputElement>('setGamma').checked = s.gamma
  $<HTMLInputElement>('setOff').checked = s.showOff
  $<HTMLSelectElement>('setSpeed').value = String(s.speed)
  $<HTMLInputElement>('setTips').checked = s.hoverTips !== false
  mapText.value = state.mapText
  $<HTMLSelectElement>('mapMode').value = state.mapMode
  $<HTMLInputElement>('brightness').value = String(state.brightness)
  document.title = `Pixelblaze Emulator - ${s.name}`
}
export function bindSetting(id: string, apply: (v: string, checked: boolean) => void): void {
  const e = $<HTMLInputElement>(id)
  e.addEventListener(e.type === 'range' || e.type === 'text' ? 'input' : 'change', () => {
    apply(e.value, e.checked)
    save()
  })
}
bindSetting('setName', (v) => {
  state.settings.name = v || 'Pixelblaze'
  document.title = `Pixelblaze Emulator - ${state.settings.name}`
})
bindSetting('setPixels', (v) => {
  state.settings.pixelCount = Math.max(1, Math.min(10000, Math.floor(Number(v)) || 100))
  $<HTMLInputElement>('setPixels').value = String(state.settings.pixelCount)
  const err = applyMapFromState()
  if (err) $('mapStatus').textContent = err
  restart() // arrays sized by pixelCount must be rebuilt
  renderAll()
})
bindSetting('setLedType', (v) => (state.settings.ledType = v))
bindSetting('setOrder', (v) => (state.settings.colorOrder = v))
// Shown as a percentage, like the device's "Limit brightness"; kept as a fraction (at least 5%).
bindSetting('setMaxBright', (v) => {
  const pct = Number(v)
  if (Number.isFinite(pct) && v !== '') state.settings.maxBrightness = Math.max(0.05, Math.min(1, pct / 100))
})
bindSetting('setView', (v) => (state.settings.view = v as Settings['view']))
bindSetting('setDot', (v) => (state.settings.dotScale = Number(v)))
bindSetting('setGamma', (_v, c) => {
  state.settings.gamma = c
  for (const v of Object.values(views)) v.setGamma(c)
})
bindSetting('setOff', (_v, c) => (state.settings.showOff = c))
bindSetting('setSpeed', (v) => (state.settings.speed = Number(v)))
bindSetting('setTips', (_v, c) => (state.settings.hoverTips = c))
bindSetting('brightness', (v) => (state.brightness = Number(v)))

$('backupBtn').addEventListener('click', () =>
  download('pixelblaze-emulator-backup.json', JSON.stringify(state, null, 2), 'application/json')
)
$('restoreBtn').addEventListener('click', () => $<HTMLInputElement>('restoreFile').click())
$<HTMLInputElement>('restoreFile').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!f) return
  try {
    const s = JSON.parse(await f.text()) as State
    if (s.version !== 2 || !Array.isArray(s.patterns)) throw new Error('not an emulator backup')
    const d = defaultState()
    replaceState({ ...d, ...s, settings: { ...d.settings, ...s.settings }, controls: s.controls ?? {} })
    boot()
  } catch (err) {
    $('resetBtn').insertAdjacentText('afterend', `  Couldn't restore: ${(err as Error).message}`)
  }
})
let resetArmed = false
$('resetBtn').addEventListener('click', () => {
  if (!resetArmed) {
    resetArmed = true
    $('resetBtn').textContent = 'Click again to replace all patterns with the examples'
    return
  }
  resetArmed = false
  $('resetBtn').textContent = 'Reset to examples'
  replaceState(defaultState())
  boot()
})

// ── layout: follow the header's target; sub-tabs for the sections shown ──────────────────────
const page = $('tab-settings')
const tabs = subTabs(page, $('setSubtabs'))
/** Rebuild the sub-tab bar (after sections were shown or hidden). */
export const refreshSettingsTabs = (): void => tabs.refresh()
function followTarget(): void {
  const dev = onDevice()
  $('emuSettings').hidden = dev
  $('devSettings').hidden = !dev
  tabs.refresh()
}
onTargetChange(followTarget)
followTarget()
// The bar can only be built while the tab is visible (hidden sections get no sub-tab).
new MutationObserver(() => {
  if (!page.hidden) tabs.refresh()
}).observe(page, { attributes: true, attributeFilter: ['hidden'] })
