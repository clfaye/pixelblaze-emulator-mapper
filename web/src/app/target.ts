// What the page is working on, as on a Pixelblaze's own page: the emulator in this app, or the connected Pixelblaze.
// Firmware 4's page shows one device (its name in the header, its LEDs in the strip, its patterns and playlist); this
// app has two, so the header's name is a menu that picks one, and the header strip, brightness, speed and palette,
// the Patterns tab's lists and the Playlist tab follow it. Connecting a Pixelblaze picks it; disconnecting goes back
// to the emulator. No page here, so it can be tested on its own (the header wiring is in header.ts).

export type Target = 'emulator' | 'pixelblaze'

type Listener = (t: Target) => void

let current: Target = 'emulator'
let deviceUsable = false
const listeners = new Set<Listener>()

export const target = (): Target => current
/** Working on the Pixelblaze (connected and usable). */
export const onDevice = (): boolean => current === 'pixelblaze'

export function setTarget(t: Target): void {
  if (t === 'pixelblaze' && !deviceUsable) t = 'emulator'
  if (t === current) return
  current = t
  for (const fn of listeners) fn(current)
}

/** The connection changed: a new Pixelblaze is picked; losing it goes back to the emulator. */
export function deviceChanged(usable: boolean, isNew: boolean): void {
  deviceUsable = usable
  if (!usable) setTarget('emulator')
  else if (isNew) setTarget('pixelblaze')
}

export function onTargetChange(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
