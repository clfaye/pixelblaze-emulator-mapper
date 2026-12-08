// A one-line "are you sure?" shown in place, under the control that asked: the question, a button to go ahead and
// Cancel. Used before changes that cut this app off from a Pixelblaze (WiFi, following a leader, a remote server,
// a firmware update).

import { el } from './dom.ts'

/** Show the question in ``host`` (replacing what it holds) and resolve true if the user goes ahead. */
export function confirmInline(host: HTMLElement, question: string, yes: string): Promise<boolean> {
  return new Promise((resolve) => {
    const go = el('button', { cls: 'btn xs danger', type: 'button', textContent: yes })
    const no = el('button', { cls: 'btn xs', type: 'button', textContent: 'Cancel' })
    const box = el('div', { cls: 'pbnotice small' }, question + ' ', go, ' ', no)
    host.replaceChildren(box)
    const done = (ok: boolean) => {
      box.remove()
      resolve(ok)
    }
    go.addEventListener('click', () => done(true))
    no.addEventListener('click', () => done(false))
  })
}
