// What the app is doing with the connected Pixelblaze right after connecting, one thing at a time, and
// the status line every tab shows for it. A Pixelblaze copes with one conversation at a time: on a
// weak WiFi link, reading the patterns, previews, map and live view all at once knocked one off the
// network for 10-18 seconds. So after connecting the app loads, in order:
//
//   1. the pattern previews (from disk where kept, the rest downloaded one at a time),
//   2. the device's map,
//   3. the live view, which starts small and climbs as fast as the link allows.
//
// Each step waits for the one before (previews get at most PREVIEW_CAP_MS before the map goes ahead;
// the rest keep loading slowly). The status line says which step is running, and turns yellow when the
// WiFi link is slow.

import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { onDevice, onTargetChange } from './target.ts'

export type Phase = 'idle' | 'previews' | 'map' | 'live'
const ORDER: Phase[] = ['idle', 'previews', 'map', 'live']
export const PREVIEW_CAP_MS = 20000

let phase: Phase = 'idle'
let forAddress = ''
const waiters: { want: Phase; address: string; done: () => void }[] = []
const notes = new Map<string, { text: string; slow: boolean }>() // by source: 'previews', 'map', 'live'
let capTimer = 0

/** Begin the start-up steps for a newly connected device ('' when disconnected). */
export function startupBegin(address: string): void {
  forAddress = address
  notes.clear()
  window.clearTimeout(capTimer)
  setPhase(address ? 'previews' : 'idle')
  if (address) capTimer = window.setTimeout(() => startupReached('previews', address), PREVIEW_CAP_MS)
}

/** A step is done (or gave up for now): go on to the next. Ignored for an older device or step. */
export function startupReached(done: Phase, address: string): void {
  if (address !== forAddress) return
  const next = ORDER[ORDER.indexOf(done) + 1]
  if (next && ORDER.indexOf(next) > ORDER.indexOf(phase)) setPhase(next)
}

/** Resolves once start-up has reached ``want`` for ``address``. */
export function startupUntil(want: Phase, address: string): Promise<void> {
  if (address === forAddress && ORDER.indexOf(phase) >= ORDER.indexOf(want)) return Promise.resolve()
  return new Promise((done) => waiters.push({ want, address, done }))
}

export const startupPhase = (address: string): Phase => (address === forAddress ? phase : 'idle')

function setPhase(next: Phase): void {
  phase = next
  for (const w of [...waiters]) {
    if (w.address === forAddress && ORDER.indexOf(phase) >= ORDER.indexOf(w.want)) {
      waiters.splice(waiters.indexOf(w), 1)
      w.done()
    }
  }
  render()
}

/** What one part is doing, for the status line ('' clears it). ``slow``: say the WiFi link is slow. */
export function startupNote(source: 'connect' | 'previews' | 'map' | 'live', text: string, slow = false): void {
  if (text) notes.set(source, { text, slow })
  else notes.delete(source)
  render()
}

function render(): void {
  const line = document.getElementById('devStatusLine')
  if (!line) return
  // The first part with something to say, in start-up order; a slow link is mentioned once, up front. With the
  // emulator picked only a reconnect in progress is mentioned: the Pixelblaze's loading and WiFi aren't in view.
  const sources = onDevice() ? (['connect', 'previews', 'map', 'live'] as const) : (['connect'] as const)
  const parts = sources.map((k) => notes.get(k)).filter((n) => !!n)
  const slow = parts.some((n) => n.slow)
  const text = parts.map((n) => n.text).join(' ')
  line.textContent =
    text && slow && onDevice() && !/^Your WiFi/.test(text) ? `Your WiFi connection is slow. ${text}` : text
  line.className = 'devstatusline small ' + (slow ? 'warn' : 'muted')
  line.hidden = !text
}

/** Call before the other device modules set up: start-up begins before they react to a connection. */
export function setupDeviceStartup(): void {
  $('devStatusLine').hidden = true
  onTargetChange(render)
  connection.onChange((dev) => {
    const address = dev && connection.usable() ? dev.address : ''
    if (address !== forAddress) startupBegin(address)
    // Not connected but still trying (start-up reconnect on a weak link): say so on every tab.
    const err = connection.error()
    startupNote('connect', !dev && /trying again/.test(err) ? err : '', !dev && !!err)
  })
}
