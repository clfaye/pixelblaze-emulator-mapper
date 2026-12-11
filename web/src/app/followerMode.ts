// A Pixelblaze that follows a leader (group sync: its leaderId setting is set) plays what its leader plays, so firmware
// 4's page hides Patterns, Playlist and Palettes for it, renames Edit to "View" and shows Group Sync there instead of
// the editor. This does the same while such a Pixelblaze is picked in the menu at the top left.

import { api } from './bridge.ts'
import { connection } from './connection.ts'
import { deviceSettingValue, settingsListeners } from './deviceSettings.ts'
import { el } from './dom.ts'
import { type Tab, showTab } from './tabs.ts'
import { rt } from './runtime.ts'
import { onTargetChange, target } from './target.ts'

const HIDDEN: Tab[] = ['patterns', 'playlist', 'palettes']
let leaderName = ''
let leaderFor = 0

/** The picked Pixelblaze follows a leader. */
export const following = (): boolean =>
  target() === 'pixelblaze' && connection.usable() && Number(deviceSettingValue('leaderId') ?? 0) !== 0

function note(): HTMLElement {
  let box = document.getElementById('followNote')
  if (!box) {
    box = el('div', { id: 'followNote', cls: 'v4box follownote' })
    document.getElementById('tab-edit')?.prepend(box)
  }
  return box
}

function apply(): void {
  const on = following()
  document.body.classList.toggle('following', on)
  for (const t of HIDDEN) {
    const b = document.querySelector<HTMLButtonElement>(`.tabs button[data-tab="${t}"]`)
    if (b) b.hidden = on
  }
  const edit = document.querySelector<HTMLButtonElement>('.tabs button[data-tab="edit"]')
  if (edit) edit.textContent = on ? 'View' : 'Edit'
  const box = note()
  box.hidden = !on
  if (!on) return
  const id = Number(deviceSettingValue('leaderId'))
  const dev = connection.device()
  if (id !== leaderFor && dev) {
    leaderFor = id
    leaderName = ''
    void api()
      .device_peers(dev.address)
      .then((peers) => {
        leaderName = peers.find((p) => p.id === id)?.name ?? ''
        apply()
      })
      .catch(() => {})
  }
  const groupSync = el('button', { cls: 'btn xs', type: 'button', textContent: 'Group sync settings' })
  groupSync.addEventListener('click', () => {
    showTab('settings')
    window.setTimeout(
      () => document.querySelector<HTMLButtonElement>('#tab-settings button[data-sub="Group sync"]')?.click(),
      100
    )
  })
  box.replaceChildren(
    el('b', { textContent: 'Group Sync' }),
    el('p', {
      textContent:
        `${dev?.name ?? 'This Pixelblaze'} follows ${leaderName || `the leader ${id}`}: it plays what its leader plays, ` +
        'so its patterns, playlist and palettes come from the leader (their tabs are hidden, as on its own page). ' +
        'It ignores DMX sent to it directly.',
    }),
    groupSync
  )
  if (HIDDEN.includes(rt.currentTab as Tab)) showTab('edit')
}

export function setupFollowerMode(): void {
  settingsListeners.push(apply)
  onTargetChange(apply)
  connection.onChange(apply)
  apply()
}
