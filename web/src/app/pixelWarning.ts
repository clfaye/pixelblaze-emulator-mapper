// A warning when the emulator's pixel count and its map disagree: with 196 pixels and a 700-point map only the first
// 196 points light up, which can make a map look wrong (once it looked upside down). Shown on the Mapper tab under
// "N pixels mapped" and on the Edit tab above its preview, with a button that sets the pixel count to the map's.
// The emulator only: a Pixelblaze's own count is in its Settings.

import { $, el } from './dom.ts'
import { pixelMismatch } from './pixelText.ts'
import { rt } from './runtime.ts'
import { state } from './state.ts'
import { onDevice } from './target.ts'

function setPixels(count: number): void {
  const input = $<HTMLInputElement>('setPixels') // Settings' pixel count: its change handler does the rest
  input.value = String(count)
  input.dispatchEvent(new Event('change'))
}

function makeBox(): HTMLElement {
  const box = el('div', { cls: 'pixelwarn small warn' })
  box.setAttribute('role', 'status')
  box.hidden = true
  return box
}

let shown = ''

function update(boxes: HTMLElement[]): void {
  const points = rt.map?.length ?? 0
  const text = onDevice() ? null : pixelMismatch(points, state.settings.pixelCount)
  const sig = text ?? ''
  if (sig === shown) return
  shown = sig
  for (const box of boxes) {
    box.replaceChildren()
    box.hidden = !text
    if (!text) continue
    const fix = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: `Set pixels to ${points.toLocaleString('en-US')}`,
      title: 'Change the emulator’s pixel count (Settings > LEDs) to the number of points in the map',
    })
    fix.addEventListener('click', () => setPixels(points))
    box.append(el('span', { textContent: `${text} ` }), fix)
  }
}

export function setupPixelWarnings(): void {
  const boxes: HTMLElement[] = []
  const count = document.getElementById('mapCountLine')
  if (count) {
    const box = makeBox()
    count.after(box)
    boxes.push(box)
  }
  const strip = document.getElementById('editStripBox')
  if (strip) {
    const box = makeBox()
    strip.before(box)
    boxes.push(box)
  }
  update(boxes)
  window.setInterval(() => update(boxes), 500)
}
