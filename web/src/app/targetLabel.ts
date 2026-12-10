// The small grey "on Emulator" / "on <Pixelblaze name>" by the headings, so it's clear whose patterns, sequencer
// and playlist a tab shows (the header's upper-left menu picks the target; target.ts). Markup asks for it with
// data-on-target; main.ts wires it to the connection, so this file needs no page to be tested.

import { type Target, onTargetChange, target } from './target.ts'

/** "on Emulator", or "on <name>" while the connected Pixelblaze is picked. */
export function onTargetText(t: Target, deviceName: string | null | undefined): string {
  return t === 'pixelblaze' && deviceName ? `on ${deviceName}` : 'on Emulator'
}

/** Fill every [data-on-target] element now, and again when the target or the device (its name) changes. */
export function setupTargetLabels(
  deviceName: () => string | null | undefined,
  onDeviceChange: (fn: () => void) => void,
  root: ParentNode = document
): void {
  const draw = () => {
    const text = onTargetText(target(), deviceName())
    for (const e of root.querySelectorAll<HTMLElement>('[data-on-target]')) {
      if (e.textContent !== text) e.textContent = text
      e.title =
        target() === 'pixelblaze'
          ? `This shows the Pixelblaze ${deviceName() ?? ''}; pick the Emulator in the upper-left menu to see it instead.`
          : 'This shows the emulator on this computer; pick a Pixelblaze in the upper-left menu to see it instead.'
    }
  }
  onTargetChange(draw)
  onDeviceChange(draw)
  draw()
}
