// What the emulator does about its number mode when a Pixelblaze connects (emuFirmware.ts does it). No page here,
// so it can be tested on its own.

import type { NumberMode } from '../engine/fixed.ts'

/** The emulator mode that matches a Pixelblaze's firmware: 4 and later use floats, 2.x and 3.x 16.16. */
export function modeForFirmware(firmware: string | undefined | null): NumberMode {
  return parseFloat(String(firmware ?? '')) >= 4 ? 'fw4' : 'fw3'
}

export const modeName = (m: NumberMode): string => (m === 'fw4' ? 'firmware 4' : 'firmware 3')

/** What the user said last time the emulator and a Pixelblaze differed (kept across starts). */
export interface FollowMemory {
  device: string
  deviceMode: NumberMode
  /** They pressed Cancel: keep the emulator's mode for this device and mode. */
  declined: boolean
}

export type FollowAction =
  | { kind: 'none' } // already the same
  | { kind: 'switch'; to: NumberMode } // nothing at stake: switch and say so in one line
  | { kind: 'ask'; to: NumberMode } // the emulator editor has unsaved changes: ask first
  | { kind: 'notice'; to: NumberMode } // declined before for this device and mode: just show the small notice

export function followAction(s: {
  emuMode: NumberMode
  deviceMode: NumberMode
  device: string
  editorDirty: boolean
  memory: FollowMemory | null
}): FollowAction {
  if (s.emuMode === s.deviceMode) return { kind: 'none' }
  const m = s.memory
  if (m && m.declined && m.device === s.device && m.deviceMode === s.deviceMode)
    return { kind: 'notice', to: s.deviceMode }
  return s.editorDirty ? { kind: 'ask', to: s.deviceMode } : { kind: 'switch', to: s.deviceMode }
}

/** The one-line question when the emulator editor has unsaved changes. */
export function askText(to: NumberMode): string {
  const how =
    to === 'fw4'
      ? 'numbers become 32-bit floats instead of 16.16 fixed point'
      : 'numbers become 16.16 fixed point instead of 32-bit floats, and firmware 4’s new functions go away'
  return (
    `Your Pixelblaze runs ${modeName(to)}. Switch the emulator to ${modeName(to)} to match? Its ${how}, so the ` +
    'unsaved code in the emulator editor may play differently (it stays in the editor).'
  )
}

export const switchedText = (to: NumberMode): string => `Emulator switched to ${modeName(to)} to match your Pixelblaze.`

export const mismatchText = (emu: NumberMode, dev: NumberMode): string =>
  `Emulator: ${modeName(emu)} · your Pixelblaze: ${modeName(dev)}`
