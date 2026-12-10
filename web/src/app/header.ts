// The header, laid out like firmware 4's page: "Pixelblaze - <name>", where the name is a menu that picks what the
// page works on (target.ts): the emulator or the connected Pixelblaze. The header strip, brightness, speed and palette
// shown are the picked one's. The connect panel is in the same menu (deviceBar.ts).

import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { paletteChoice, paletteValue, sliderFromSpeed, speedFromSlider, speedText } from './fw4Controls.ts'
import { onPalettesChange, paletteMenu } from './palettesTab.ts'
import { deviceFw4, fw4Listeners, setDeviceFw4 } from './pbControls.ts'
import { type Target, deviceChanged, onTargetChange, setTarget, target } from './target.ts'

const pickerButtons = () => document.querySelectorAll<HTMLButtonElement>('#targetMenu .target')

/** Show the picked target's row and controls. */
function show(t: Target): void {
  const dev = connection.device()
  const onPb = t === 'pixelblaze' && connection.usable()
  $('brandName').textContent = onPb && dev ? dev.name : 'Emulator'
  $('emuNowBar').hidden = onPb
  // The Pixelblaze's row hides itself when not connected (pbStrip.ts); here it also hides when not picked.
  $('pbNowBar').classList.toggle('offtarget', !onPb)
  $('emuFwBox').hidden = onPb
  document.body.dataset.target = onPb ? 'pixelblaze' : 'emulator'
  for (const b of pickerButtons()) b.setAttribute('aria-checked', String(b.dataset.target === t))
  showPbFw4()
}

/** Off, Cycle and the Pixelblaze's enabled palettes (its Palettes tab's list: built-ins and its own). */
function fillPalettes(menu: HTMLSelectElement): void {
  const list = paletteMenu('pixelblaze')
  const sig = JSON.stringify(list)
  if (menu.dataset.sig === sig) return
  menu.dataset.sig = sig
  menu.replaceChildren(new Option('Off', 'off'), new Option('Cycle', 'cycle'))
  for (const [id, name] of list) menu.append(new Option(name, String(id)))
}

/** The Pixelblaze's speed and palette in the header (firmware 4 only, for the pattern it plays). */
function showPbFw4(): void {
  const box = $('pbHdrFw4')
  const x = target() === 'pixelblaze' ? deviceFw4() : null
  box.hidden = !x
  if (!x) return
  const speed = $<HTMLInputElement>('pbHdrSpeed')
  if (speed !== document.activeElement) speed.value = String(sliderFromSpeed(x.speed))
  $('pbHdrSpeedVal').textContent = speedText(x.speed)
  const menu = $<HTMLSelectElement>('pbHdrPalette')
  fillPalettes(menu)
  const now = paletteChoice(x.palette)
  if (![...menu.options].some((o) => o.value === now)) menu.append(new Option(`Palette ${now}`, now))
  if (menu !== document.activeElement) menu.value = now
}

export function setupHeader(): void {
  const chip = $('devChip')
  const menu = $('devMenu')
  const btn = $('devChipBtn')
  const close = () => {
    menu.hidden = true
    btn.setAttribute('aria-expanded', 'false')
  }
  btn.addEventListener('click', () => {
    if (!menu.hidden) return close()
    menu.hidden = false
    btn.setAttribute('aria-expanded', 'true')
  })
  document.addEventListener('click', (e) => {
    if (!chip.contains(e.target as Node)) close()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
  })

  const speed = $<HTMLInputElement>('pbHdrSpeed')
  speed.addEventListener('input', () => {
    const v = speedFromSlider(Number(speed.value))
    $('pbHdrSpeedVal').textContent = speedText(v)
    setDeviceFw4('speed', v, false)
  })
  speed.addEventListener('change', () => setDeviceFw4('speed', speedFromSlider(Number(speed.value)), true))
  speed.addEventListener('dblclick', () => {
    speed.value = '0.5'
    setDeviceFw4('speed', 1, true)
  })
  $<HTMLSelectElement>('pbHdrPalette').addEventListener('change', (e) =>
    setDeviceFw4('palette', paletteValue((e.target as HTMLSelectElement).value))
  )
  fw4Listeners.push(showPbFw4)
  onPalettesChange(showPbFw4)

  for (const b of pickerButtons())
    b.addEventListener('click', () => {
      setTarget(b.dataset.target as Target)
      close()
    })

  let lastKey = ''
  connection.onChange((dev) => {
    const usable = connection.usable()
    const key = dev ? dev.chipId || dev.name : ''
    deviceChanged(usable, !!key && key !== lastKey)
    lastKey = usable ? key : ''
    const item = document.querySelector<HTMLButtonElement>('#targetMenu [data-target="pixelblaze"]')!
    item.hidden = !usable
    $('targetDevName').textContent = dev?.name ?? 'Pixelblaze'
    $('targetDevInfo').textContent = dev ? `${dev.address}, firmware ${dev.firmware}` : ''
    show(target())
  })
  onTargetChange(show)
  show(target())
}
