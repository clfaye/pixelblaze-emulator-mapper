// The connected Pixelblaze, shared by every part of the page that talks to it. There is no socket
// to keep open (Python makes a short connection per command), so "connected" means: this is the
// device we use, and we last heard from it at refresh time. The choice is remembered.

import { type DeviceInfo, api, message } from './bridge.ts'
import { compileWithDevice } from './deviceCompiler.ts'

const ADDRESS_KEY = 'pbmapper:device'
const AUTO_KEY = 'pbmapper:deviceAuto'
const RESUME_WAITS_MS = [5000, 10000, 20000, 30000]

type Listener = (dev: DeviceInfo | null) => void

let current: DeviceInfo | null = null
let lastError = ''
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

function emit(): void {
  for (const fn of listeners) fn(current)
}

export const connection = {
  device: (): DeviceInfo | null => current,
  /** Connected to a device this app can control (firmware 3.5+). */
  usable: (): boolean => !!current?.supported,
  error: (): string => lastError,
  rememberedAddress: (): string => load(ADDRESS_KEY) ?? '',

  onChange(fn: Listener): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },

  async connect(address: string): Promise<DeviceInfo | null> {
    address = address.trim()
    if (!address) return null
    try {
      current = await api().device_info(address)
      lastError = ''
      store(ADDRESS_KEY, address)
      store(AUTO_KEY, '1')
      window.clearInterval(poll)
      poll = window.setInterval(() => void connection.refresh(), 15000)
    } catch (e) {
      current = null
      lastError = message(e)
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
    if (!out.ok || !out.bytecode) throw new Error(`The Pixelblaze's compiler said: ${out.error}`)
    return out.bytecode
  },
}

/** The key a saved pattern uses to remember its copy on this device. */
export const deviceKey = (dev: DeviceInfo): string => dev.chipId || dev.name
