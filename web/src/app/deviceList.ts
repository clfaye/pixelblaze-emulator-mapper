// The Pixelblazes listed in the header's "Work on" menu, under the emulator: the connected one, the ones the last
// network search found, the ones used this session and the last one used (its remembered address). Each row says, in
// plain words, what it is, what works with it and what's wrong. No page here, so it can be tested on its own (the
// menu itself is built in deviceBar.ts).

import type { DeviceInfo } from './bridge.ts'
import { whatWorks } from './firmwareText.ts'

export interface DeviceRow {
  address: string
  name: string
  /** The Pixelblaze the app is connected to now. */
  connected: boolean
  /** Can it be picked (connect if needed and work on it)? Rows that can't stay listed, greyed out. */
  usable: boolean
  /** One short line: firmware and what works, or what's wrong ("couldn't reach it: timed out"). */
  detail: string
  /** The detail is a problem (shown in warning colour). */
  problem: boolean
  /** A longer warning shown under it ('' for none). */
  warn: string
  /** Hover text: everything known about it. */
  title: string
}

export interface KnownDevices {
  connected: DeviceInfo | null
  /** The last check of the connected one failed with this ('' when fine). */
  connectedError: string
  /** The last network search's results. */
  found: DeviceInfo[]
  /** Pixelblazes connected to earlier in this session (so they stay listed after switching away). */
  seen: DeviceInfo[]
  /** The address used last time ('' for none). */
  remembered: string
  /** Has a search run yet (to say the remembered one wasn't found)? */
  searched: boolean
}

/** A device that gave itself a fallback address (169.254.x.x): it joined WiFi but the router gave it none. */
export const noRouterAddress = (address: string): boolean => address.startsWith('169.254.')

/** "Couldn't reach a Pixelblaze at 1.2.3.4 (timed out)." → "timed out". */
export function shortError(error: string): string {
  const m = /\(([^()]+)\)\.?\s*$/.exec(error)
  return (m ? m[1]! : error).trim().replace(/\.$/, '')
}

export function describeDevice(d: DeviceInfo): string {
  return `${d.name} at ${d.address}: ${d.pixelCount} pixels, firmware ${d.firmware}`
}

const ipKey = (a: string): string =>
  a
    .split('.')
    .map((x) => x.padStart(3, '0'))
    .join('.')

function row(d: DeviceInfo, connected: boolean, k: KnownDevices): DeviceRow {
  let detail: string
  let usable = true
  let problem = false
  if (d.error && !connected) {
    detail = `couldn't reach it: ${shortError(d.error)}`
    usable = false
    problem = true
  } else if (d.level === 'none' && !d.supported) {
    detail = `firmware ${d.firmware}: can't connect`
    usable = false
    problem = true
  } else if (!d.supported) detail = `firmware ${d.firmware}: no playlist`
  else detail = `firmware ${d.firmware}`
  if (connected) {
    if (d.activeProgramName) detail += `, playing ${d.activeProgramName}`
    if (k.connectedError) {
      detail += `. Last check failed: ${shortError(k.connectedError)}`
      problem = true
    }
  } else if (d.address === k.remembered) detail += ' (last used)'
  const warn = noRouterAddress(d.address)
    ? `It joined the WiFi but got no address from the router (${d.address}), so most devices can't reach it. Restart it (power off and on) to ask the router again.`
    : ''
  const title = [d.error ? `${d.name} at ${d.address}` : describeDevice(d), whatWorks(d)].filter(Boolean).join('\n')
  return { address: d.address, name: d.name, connected, usable, detail, problem, warn, title }
}

/** The rows, connected one first, then by name; the remembered address last if nothing else is known about it. */
export function deviceRows(k: KnownDevices): DeviceRow[] {
  const byAddress = new Map<string, DeviceInfo>()
  for (const d of k.seen) byAddress.set(d.address, d)
  for (const d of k.found) byAddress.set(d.address, d) // fresher than what was seen earlier
  if (k.connected) byAddress.set(k.connected.address, k.connected)
  const rows = [...byAddress.values()]
    .map((d) => row(d, d.address === k.connected?.address, k))
    .sort(
      (a, b) =>
        Number(b.connected) - Number(a.connected) ||
        a.name.localeCompare(b.name) ||
        ipKey(a.address).localeCompare(ipKey(b.address))
    )
  const rem = k.remembered.trim()
  if (rem && !byAddress.has(rem))
    rows.push({
      address: rem,
      name: 'Pixelblaze',
      connected: false,
      usable: true,
      detail: k.searched ? 'last used; the search didn’t find it' : 'last used',
      problem: false,
      warn: '',
      title: `The Pixelblaze used last time, at ${rem}. Click to connect to it.`,
    })
  return rows
}
