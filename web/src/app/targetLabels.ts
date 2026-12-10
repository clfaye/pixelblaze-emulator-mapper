// A small grey "on Emulator" / "on <Pixelblaze name>" at the top of each tab, so it's clear at a glance whose
// playlist, palettes, map or settings you're looking at (the upper-left menu picks; target.ts). The Patterns tab
// labels its own headings (patternsTab.ts); Map from videos is the emulator's only and needs none.

import { connection } from './connection.ts'
import { el } from './dom.ts'
import { onTargetChange, target } from './target.ts'

const TABS = ['playlist', 'palettes', 'edit', 'mapper', 'controls', 'settings', 'wifi']

/** The words: "on Emulator" or "on Pixelblaze_44FD6B". */
export function targetLabel(): string {
  const dev = connection.device()
  return target() === 'pixelblaze' && dev ? `on ${dev.name}` : 'on Emulator'
}

export function setupTargetLabels(): void {
  const labels: HTMLElement[] = []
  for (const tab of TABS) {
    const section = document.getElementById(`tab-${tab}`)
    if (!section) continue
    const label = el('div', { cls: 'onlabel small muted' })
    label.title = 'Pick the emulator or a Pixelblaze in the menu at the top left'
    section.prepend(label)
    labels.push(label)
  }
  const show = () => {
    const text = targetLabel()
    for (const l of labels) if (l.textContent !== text) l.textContent = text
  }
  onTargetChange(show)
  connection.onChange(show)
  show()
}
