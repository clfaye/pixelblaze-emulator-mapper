// The connected Pixelblaze, shared by every part of the page that talks to it. There is no socket
// to keep open (Python makes a short connection per command), so "connected" means: this is the
// device we use, and we last heard from it at refresh time. The choice is remembered.

import { type DeviceInfo, type ProgramNews, api, message } from './bridge.ts'
import { compileWithDevice } from './deviceCompiler.ts'
import { compileProblem } from './firmwareText.ts'

const ADDRESS_KEY = 'pbmapper:device'
const AUTO_KEY = 'pbmapper:deviceAuto'
const RESUME_WAITS_MS = [5000, 10000, 20000, 30000]

type Listener = (dev: DeviceInfo | null) => void

let current: DeviceInfo | null = null
let lastError = ''
let connectError = '' // why the last connect() failed
const listeners = new Set<Listener>()
let poll = 0

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage blocked */
  }
}
function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/** A pattern's name from the device's pattern list (devicePatterns.ts sets it). */
let nameOf: ((id: string) => string | undefined) | null = null

function emit(): void {
  // Firmware 2.x doesn't say what the playing pattern is called: take its name from the pattern list.
  if (current && !current.activeProgramName && current.activeProgramId)
    current.activeProgramName = nameOf?.(current.activeProgramId) ?? null
  for (const fn of listeners) fn(current)
}

export const connection = {
  device: (): DeviceInfo | null => current,
  /** Connected to a device this app can work with (firmware 3.5+, or the basics on 2.x; see full()). */
  usable: (): boolean => !!current && (current.supported || current.level === 'basic'),
  /** Connected to one this app can do everything with (firmware 3.5+). */
  full: (): boolean => !!current?.supported,
  error: (): string => lastError,
  /** Why the last connect() failed ('' if it worked). */
  connectError: (): string => connectError,
  rememberedAddress: (): string => load(ADDRESS_KEY) ?? '',
  /** Where to look up a pattern's name when the device doesn't give it (its pattern list). */
  setNameLookup(fn: (id: string) => string | undefined): void {
    nameOf = fn
  },

  onChange(fn: Listener): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },

  async connect(address: string): Promise<DeviceInfo | null> {
    address = address.trim()
    if (!address) return null
    connectError = ''
    try {
      current = await api().device_info(address)
      lastError = ''
      store(ADDRESS_KEY, address)
      store(AUTO_KEY, '1')
      window.clearInterval(poll)
      poll = window.setInterval(() => void connection.refresh(), 15000)
    } catch (e) {
      connectError = message(e)
      // Another Pixelblaze that works stays connected (a mistyped address doesn't cost it); else not connected.
      if (current && current.address !== address) {
        emit()
        return null
      }
      current = null
      lastError = connectError
    }
    emit()
    return current
  },

  disconnect(): void {
    current = null
    lastError = ''
    window.clearInterval(poll)
    store(AUTO_KEY, '0') // don't reconnect by itself next time
    emit()
  },

  /** The device announced a new playing pattern on the live view's connection: show it straight away instead of
   * at the next 15-second check. */
  noteProgram(news: ProgramNews): void {
    if (!current || news.address !== current.address || !news.activeProgramId) return
    if (current.activeProgramId === news.activeProgramId) return
    current = {
      ...current,
      activeProgramId: news.activeProgramId,
      activeProgramName: news.activeProgramName ?? nameOf?.(news.activeProgramId) ?? null,
    }
    emit()
  },

  /** Re-read the device (what's playing, pixel count). Keeps the last good state on a hiccup. */
  async refresh(): Promise<void> {
    if (!current) return
    try {
      current = await api().device_info(current.address, true) // a routine check: skipped while busy
      lastError = ''
    } catch (e) {
      lastError = message(e)
    }
    emit()
  },

  /**
   * Reconnect at startup if the user was connected last time. A weak WiFi link can miss the first
   * try, so keep trying (5, 10, 20, then every 30 seconds) until connected or the user picks otherwise.
   */
  async resume(): Promise<void> {
    const address = load(ADDRESS_KEY)
    if (!address || load(AUTO_KEY) === '0') return
    for (let attempt = 0; ; attempt++) {
      if (await connection.connect(address)) return
      if (current || load(AUTO_KEY) === '0' || load(ADDRESS_KEY) !== address) return // the user chose
      const wait = RESUME_WAITS_MS[Math.min(attempt, RESUME_WAITS_MS.length - 1)]
      lastError = `Couldn't reach ${address} (${lastError}); trying again in ${wait / 1000} s.`
      emit()
      await new Promise((r) => setTimeout(r, wait))
      if (current || load(AUTO_KEY) === '0' || load(ADDRESS_KEY) !== address) return
    }
  },

  /** Compile pattern source with the connected device's own compiler. Throws a user-facing Error. */
  async compile(source: string): Promise<number[]> {
    const dev = current
    if (!dev) throw new Error('Connect to a Pixelblaze first.')
    const env = await api().device_compiler(dev.address)
    const out = await compileWithDevice(env, source)
    if (!out.ok || !out.bytecode) throw new Error(compileProblem(String(out.error), dev))
    return out.bytecode
  },
}

/** Why a feature is off for an older Pixelblaze ("basic" level, firmware 2.x): one plain sentence. */
export function needsNewerFirmware(what: string): string {
  const dev = current
  if (!dev) return ''
  return `${dev.name} runs firmware ${dev.firmware}: ${what} needs firmware 3.5 or later (a Pixelblaze 3). Everything else works here.`
}

/** The key a saved pattern uses to remember its copy on this device. */
export const deviceKey = (dev: DeviceInfo): string => dev.chipId || dev.name
