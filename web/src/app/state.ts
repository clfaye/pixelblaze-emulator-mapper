// Saved patterns, playlist, map and settings, kept in this browser's localStorage.

import { EXAMPLES } from './examples.ts'
import { type EmuPalettes, defaultEmuPalettes } from './paletteList.ts'

export interface SavedPattern {
  id: string
  name: string
  source: string
  /** Stored preview (JPEG data URL), and what it was rendered from. */
  preview?: string
  previewKey?: string
  /** Where this pattern also lives: device key (chip id) -> program id on that Pixelblaze. */
  devices?: Record<string, string>
  /** Where it was downloaded from, e.g. 'electromage:<id>' (avoids adding it twice); 'ai' when the AI connector added it. */
  origin?: string
  /** 4: written or ported for Pixelblaze firmware 4 (32-bit floats). Missing: firmware 2.x / 3.x (16.16). */
  firmware?: 4
  /** For a firmware 4 copy made by Port to firmware 4: the id of the pattern it was copied from. */
  portedFrom?: string
}
export interface PlaylistItem {
  id: string
  seconds: number
}
export interface Settings {
  name: string
  pixelCount: number
  ledType: string
  colorOrder: string
  maxBrightness: number
  view: 'auto' | '1d' | '2d' | '3d'
  dotScale: number
  gamma: boolean
  showOff: boolean
  speed: number
  /** Show a short note when the mouse rests on a control (tips.ts). Missing in old saves = on. */
  hoverTips?: boolean
  /** The AI connector asks before changing the Pixelblaze (mcpTools.ts). Missing in old saves = on. */
  aiAskFirst?: boolean
  /** The emulator's number mode: 'fw3' 16.16 fixed point (firmware 2.x / 3.x), 'fw4' 32-bit floats (firmware 4).
   * Missing in old saves = 'fw3'. */
  emuFirmware?: 'fw3' | 'fw4'
}
export interface State {
  version: 2
  patterns: SavedPattern[]
  playlist: PlaylistItem[]
  seqMode: 'off' | 'shuffle' | 'playlist'
  shuffleSeconds: number
  /** How long one pattern fades into the next, in seconds (0: straight away), like the Pixelblaze's crossfade.
   * Missing in old saves = 0. */
  fadeSeconds?: number
  activeId: string | null
  brightness: number
  mapText: string
  mapMode: 'contain' | 'fill'
  settings: Settings
  /** pattern id -> control name -> args. Also firmware 4's per-pattern "__speed" and "__palette" (fw4Controls.ts). */
  controls: Record<string, Record<string, number[]>>
  /** Pattern sets already added to the library once (see seedPatterns.ts). */
  seeded?: string[]
  /** The emulator's palette list (Palettes tab): built-ins switched off, the user's palettes, cycle interval and
   * blend, like firmware 4's. Missing in old saves = the defaults. */
  palettes?: EmuPalettes
}

export const STORE_KEY = 'pbemu:state:v2'
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export function defaultState(): State {
  const patterns = EXAMPLES.map((e) => ({ id: uid(), name: e.name, source: e.source }))
  return {
    version: 2,
    patterns,
    playlist: patterns.slice(0, 3).map((p) => ({ id: p.id, seconds: 15 })),
    seqMode: 'off',
    shuffleSeconds: 15,
    activeId: patterns[0].id,
    brightness: 1,
    mapText: '',
    mapMode: 'fill', // the device lists Fill first and shows it on a fresh setup

    settings: {
      name: 'Pixelblaze',
      pixelCount: 100,
      ledType: 'WS2812/SK6812/NeoPixel',
      colorOrder: 'GRB',
      maxBrightness: 1,
      view: 'auto',
      dotScale: 1,
      gamma: true,
      showOff: true,
      speed: 1,
      hoverTips: true,
    },
    controls: {},
    palettes: defaultEmuPalettes(),
  }
}

/** Parse saved state (from web storage or the library file); null if it isn't one. */
export function parseState(raw: string | null): State | null {
  if (!raw) return null
  try {
    const s = JSON.parse(raw) as State
    if (s && s.version === 2 && Array.isArray(s.patterns)) {
      const d = defaultState()
      return { ...d, ...s, settings: { ...d.settings, ...s.settings }, controls: s.controls ?? {} }
    }
  } catch {
    /* not state */
  }
  return null
}

export function loadState(): State {
  try {
    return parseState(localStorage.getItem(STORE_KEY)) ?? defaultState()
  } catch {
    return defaultState()
  }
}

/** The one state object. Other modules hold references to it, so it is replaced in place. */
export const state: State = loadState()

/** Swap in a whole new state (restore from backup, reset), keeping the same object. */
export function replaceState(next: State): void {
  for (const k of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[k]
  Object.assign(state, next)
}

export function patternById(id: string | null): SavedPattern | undefined {
  return state.patterns.find((p) => p.id === id)
}

/**
 * Where saves go besides web storage. The desktop app sets this to its library file, which has
 * no size limit; web storage is then only a quick-start copy and may fall behind when full.
 */
export const saveTarget: { file: ((json: string) => Promise<unknown>) | null } = { file: null }

let saveTimer = 0
export function save(): void {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    const json = JSON.stringify(state)
    if (saveTarget.file) {
      saveTarget.file(json).catch((e: unknown) => {
        const m = document.getElementById('importMsg')
        if (m) {
          m.textContent = `Couldn't save the library file: ${String((e as Error)?.message ?? e)}`
          m.className = 'small err'
        }
      })
      try {
        localStorage.setItem(STORE_KEY, json)
      } catch {
        try {
          localStorage.removeItem(STORE_KEY) // too big for web storage: the file has it
        } catch {
          /* blocked */
        }
      }
      return
    }
    try {
      localStorage.setItem(STORE_KEY, json)
    } catch {
      // Storage full or blocked: keep running, but say so, since changes won't survive a restart.
      const m = document.getElementById('importMsg')
      if (m) {
        m.textContent = "Couldn't save the library (storage is full). Export patterns you want to keep."
        m.className = 'small err'
      }
    }
  }, 200)
}
