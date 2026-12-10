// Two small rules of firmware 4's editor, for both of the app's editors (the emulator's and the Pixelblaze's):
// Save and download stay greyed out until the pattern has a name, and "+ New Pattern" asks before it throws away
// unsaved changes ("Discard unsaved changes?").

import { confirmInline } from './confirmInline.ts'
import { el } from './dom.ts'

/** Grey out ``buttons`` while ``name`` is empty (checked as it's typed, and a few times a second for names the
 * code fills in). */
export function needsName(name: HTMLInputElement, buttons: HTMLButtonElement[]): void {
  const update = () => {
    const missing = !name.value.trim()
    for (const b of buttons) {
      if (b.disabled !== missing) b.disabled = missing
      b.title = missing ? 'Give the pattern a name first' : (b.dataset.title ?? b.title)
    }
  }
  for (const b of buttons) if (!b.dataset.title) b.dataset.title = b.title
  name.addEventListener('input', update)
  window.setInterval(update, 300)
  update()
}

/** Before something replaces the editor's code: when it has unsaved changes, ask under the toolbar holding
 * ``near``. Resolves true to go ahead. */
export function askDiscard(near: HTMLElement, dirty: boolean, patternName: string, what: string): Promise<boolean> {
  if (!dirty) return Promise.resolve(true)
  const bar = near.closest('.toolbar, .editor-head, div') ?? near
  let host = bar.nextElementSibling as HTMLElement | null
  if (!host?.classList.contains('discardask')) {
    host = el('div', { cls: 'discardask' })
    bar.after(host)
  }
  return confirmInline(
    host,
    `Discard unsaved changes? ${what} discards unsaved changes to ${patternName.trim() || 'this pattern'}.`,
    'Discard'
  )
}
