// The emulator's firmware mode in the top bar: Firmware 3 (16.16 fixed point, also right for 2.x; the default) or
// Firmware 4 (32-bit floats and firmware 4's new functions), saved with the other settings. In firmware 4 mode a
// Speed slider and a Palette menu sit next to it; like the device they belong to the playing pattern, kept with its
// controls (fw4Controls.ts). When a Pixelblaze connects, the mode follows its firmware (firmwareFollow.ts): silently
// when nothing is at stake, after asking when the emulator editor has unsaved changes; a declined switch leaves a
// small notice that offers it again. Disconnecting changes nothing.

import type { NumberMode } from '../engine/fixed.ts'
import { connection, deviceKey } from './connection.ts'
import { confirmInline } from './confirmInline.ts'
import { controlKey } from './controls.ts'
import { $, el } from './dom.ts'
import {
  type FollowMemory,
  askText,
  followAction,
  mismatchText,
  modeForFirmware,
  modeName,
  switchedText,
} from './firmwareFollow.ts'
import { PALETTE_KEY, SPEED_KEY, fw4Extras, setFw4Extra, sliderFromSpeed, speedFromSlider } from './fw4Controls.ts'
import { onPalettesChange, paletteMenu } from './palettesTab.ts'
import { renderPatternList, restart } from './patternsTab.ts'
import { emu, rt } from './runtime.ts'
import { save, state } from './state.ts'
import { schedulePreview } from './thumbs.ts'

const MEMORY_KEY = 'pbmapper:fwFollow'
const NOTE_MS = 10000

export const emuMode = (): NumberMode => state.settings.emuFirmware ?? 'fw3'

const select = () => $<HTMLSelectElement>('emuFwSelect')
const speedInput = () => $<HTMLInputElement>('emuFwSpeed')
const paletteSelect = () => $<HTMLSelectElement>('emuFwPalette')

function loadMemory(): FollowMemory | null {
  try {
    const m = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? 'null') as FollowMemory | null
    return m && typeof m.device === 'string' ? m : null
  } catch {
    return null
  }
}
function storeMemory(m: FollowMemory | null): void {
  try {
    if (m) localStorage.setItem(MEMORY_KEY, JSON.stringify(m))
    else localStorage.removeItem(MEMORY_KEY)
  } catch {
    /* storage blocked */
  }
}

/** Switch the emulator's mode: saved, and the playing pattern starts again in the new mode. */
export function setEmuMode(mode: NumberMode): void {
  if (mode === emuMode()) return
  state.settings.emuFirmware = mode
  save()
  showMode()
  restart() // recompiles what plays (the editor's code or the library pattern) in the new mode
  if (rt.currentTab === 'patterns') renderPatternList() // previews are per mode
}

/** Show the saved mode in the top bar (at start and after the library is loaded or restored). */
export function showMode(): void {
  const m = emuMode()
  select().value = m
  // Always shown, so switching modes doesn't move the row; greyed out and off in Firmware 3 mode.
  const box = $('emuFw4Ctl')
  box.classList.toggle('off', m !== 'fw4')
  box.title = m === 'fw4' ? '' : 'Speed and Palette come with firmware 4: pick Firmware 4 to use them'
  speedInput().disabled = paletteSelect().disabled = m !== 'fw4'
  lastExtras = ''
  updateFw4Controls()
  renderLine()
}

// ── The line under the top bar: a one-time note, a question, or the mismatch notice ──

let note = ''
let noteTimer = 0
let asking = false

function deviceMode(): NumberMode | null {
  const dev = connection.device()
  return dev ? modeForFirmware(dev.firmware) : null
}

function renderLine(): void {
  if (asking) return // confirmInline owns the line until answered
  const line = $('emuFwLine')
  line.replaceChildren()
  const dm = deviceMode()
  if (note) line.append(el('span', { textContent: note }))
  else if (dm && dm !== emuMode()) {
    // Plain text with a small, clearly labelled button: a whole-line button reading like the mode menu got clicked
    // by mistake and switched the mode back.
    const b = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: `Switch to ${modeName(dm)}`,
      title: `Switch the emulator to ${modeName(dm)}, like your Pixelblaze`,
    })
    b.addEventListener('click', () => {
      storeMemory(null)
      setEmuMode(dm)
    })
    line.append(el('span', { cls: 'muted', textContent: `${mismatchText(emuMode(), dm)} ` }), b)
  }
  line.hidden = !line.childElementCount
}

function showNote(text: string): void {
  note = text
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => {
    note = ''
    renderLine()
  }, NOTE_MS)
  renderLine()
}

let handled = '' // the device and firmware already dealt with this connection

async function onDevice(): Promise<void> {
  const dev = connection.device()
  if (!dev) {
    handled = '' // disconnected: keep the mode, drop the notice
    renderLine()
    return
  }
  const key = `${deviceKey(dev)}|${dev.firmware}`
  if (key === handled || asking) return
  handled = key
  const dm = modeForFirmware(dev.firmware)
  const act = followAction({
    emuMode: emuMode(),
    deviceMode: dm,
    device: deviceKey(dev),
    editorDirty: rt.editDirty,
    memory: loadMemory(),
  })
  if (act.kind === 'none') {
    storeMemory(null)
  } else if (act.kind === 'switch') {
    storeMemory(null)
    setEmuMode(act.to)
    showNote(switchedText(act.to))
    return
  } else if (act.kind === 'ask') {
    asking = true
    const line = $('emuFwLine')
    line.hidden = false
    const ok = await confirmInline(line, askText(act.to), 'OK')
    asking = false
    if (ok) {
      storeMemory(null)
      setEmuMode(act.to)
      showNote(switchedText(act.to))
      return
    }
    storeMemory({ device: deviceKey(dev), deviceMode: dm, declined: true })
  }
  renderLine() // 'notice' and declined: the small persistent notice
}

// ── Speed and palette (firmware 4 mode), per pattern ──

let lastExtras = ''

/** Show the playing pattern's speed and palette (called a few times a second from frame.ts). */
export function updateFw4Controls(): void {
  if (emuMode() !== 'fw4') return
  const key = controlKey()
  const x = fw4Extras(state.controls[key])
  const sig = `${key}|${x.speed}|${x.palette}`
  if (sig === lastExtras) return
  lastExtras = sig
  if (document.activeElement !== speedInput()) speedInput().value = String(sliderFromSpeed(x.speed))
  $('emuFwSpeedVal').textContent = speedText(x.speed)
  const pal = paletteSelect()
  fillEmuPalettes()
  const now = x.palette === null ? 'off' : String(x.palette)
  if (![...pal.options].some((o) => o.value === now))
    pal.append(el('option', { value: now, textContent: `Palette: ${now} (switched off)` }))
  pal.value = now
}

/** Pattern's own, cycle, and the emulator's enabled palettes (the Palettes tab's list). */
function fillEmuPalettes(): void {
  const pal = paletteSelect()
  const list = paletteMenu('emulator')
  const sig = JSON.stringify(list)
  if (pal.dataset.sig === sig) return
  pal.dataset.sig = sig
  pal.replaceChildren(
    el('option', { value: 'off', textContent: 'Palette: pattern’s own' }),
    el('option', { value: '-1', textContent: 'Palette: cycle all' }),
    ...list.map(([id, name]) => el('option', { value: String(id), textContent: `Palette: ${name}` }))
  )
}

const speedText = (v: number) => `${v < 1 ? v.toFixed(2) : v.toFixed(1)}×`

/** Set the playing pattern's speed or palette override in the emulator, as the top bar's Speed and Palette do (saved
 * with its controls). Firmware 4 mode only: the caller checks emuMode(). */
export function setEmuFw4(key: 'speed' | 'palette', value: number | null): void {
  setExtra(key === 'speed' ? SPEED_KEY : PALETTE_KEY, value)
}

function setExtra(k: typeof SPEED_KEY | typeof PALETTE_KEY, value: number | null): void {
  const key = controlKey()
  const ctl = (state.controls[key] ??= {})
  setFw4Extra(ctl, k, value)
  if (!Object.keys(ctl).length) delete state.controls[key]
  const x = fw4Extras(state.controls[key])
  emu.speed = x.speed
  emu.paletteOverride = x.palette
  save()
  if (!rt.editorLive) schedulePreview(state.activeId)
  lastExtras = ''
  updateFw4Controls()
}

export function setupEmuFirmware(): void {
  const pal = paletteSelect()
  fillEmuPalettes()
  onPalettesChange(() => {
    lastExtras = ''
    fillEmuPalettes()
    updateFw4Controls()
  })
  select().addEventListener('change', () => {
    const chosen: NumberMode = select().value === 'fw4' ? 'fw4' : 'fw3'
    // The user chose. A mode other than the connected Pixelblaze's is kept as their decision, so the emulator no
    // longer follows that Pixelblaze back (also after it reconnects); choosing its mode drops that again.
    const dev = connection.device()
    const dm = deviceMode()
    if (dev && dm && dm !== chosen) storeMemory({ device: deviceKey(dev), deviceMode: dm, declined: true })
    else storeMemory(null)
    note = ''
    setEmuMode(chosen)
  })
  speedInput().addEventListener('input', () => setExtra(SPEED_KEY, speedFromSlider(Number(speedInput().value))))
  speedInput().addEventListener('dblclick', () => setExtra(SPEED_KEY, 1))
  pal.addEventListener('change', () => setExtra(PALETTE_KEY, pal.value === 'off' ? null : Number(pal.value)))
  showMode()
}

/** Desktop app: follow the connected Pixelblaze's firmware. */
export function setupFirmwareFollow(): void {
  connection.onChange(() => void onDevice())
  void onDevice()
}
