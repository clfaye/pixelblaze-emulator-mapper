// The status shown at the right of the Pixelblaze's and the emulator's rows, and the Pixelblaze's free storage. No
// page here, so it can be tested on its own.

import type { DeviceStats } from './bridge.ts'

/** The short status at the right of each row, in the same form for both: "46.9 fps", and for the Pixelblaze what
 * its own status menu adds (pattern memory, expansion boards). */
export function nowStats(st: DeviceStats): string {
  const parts: string[] = []
  if (typeof st.fps === 'number') parts.push(`${st.fps.toFixed(1)} fps`)
  if (typeof st.mem === 'number') parts.push(`memory ${st.mem}`)
  if (typeof st.exp === 'number' && st.exp) {
    const boards = [st.exp & 1 ? 'sensor board' : '', st.exp & 2 ? '6-axis' : ''].filter(Boolean)
    if (boards.length) parts.push(boards.join(' + '))
  }
  return parts.join(' · ')
}

/** "1,234 KB free of 1,984 KB" from the Pixelblaze's storage figures, or ''. */
export function storageLine(st: DeviceStats): string {
  if (!st.storageSize) return ''
  const kb = (b: number) => `${Math.round(b / 1024).toLocaleString()} KB`
  return `${kb(st.storageSize - (st.storageUsed ?? 0))} free of ${kb(st.storageSize)} for patterns.`
}
