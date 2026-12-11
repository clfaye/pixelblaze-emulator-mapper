// The Python side of the desktop app (window.pywebview.api), as the page sees it. In a plain
// browser there is no bridge: isDesktop() is false and the desktop-only features stay hidden.

import type { SoundSensors } from '../engine/emulator.ts'
import type { PaletteList } from './paletteList.ts'
import type { DeviceControlsConfig } from './deviceControls.ts'

export interface DeviceInfo {
  address: string
  name: string
  pixelCount: number
  firmware: string
  activeProgramId: string | null
  activeProgramName: string | null
  supported: boolean // firmware 3.5+: everything
  /** full (3.5+), basic (2.x to 3.4: all but a playlist, changing WiFi and whole-device backups), none (older). */
  level?: 'full' | 'basic' | 'v4' | 'none'
  /** Found on the network but couldn't be read (device_find only). */
  error?: string
  chipId: string
  mapFit: 'fill' | 'contain'
}

export interface DevicePattern {
  id: string
  name: string
  source: string
  /** JPEG data URL, or empty. */
  preview: string
}

export interface DeviceMap {
  text: string
  count: number
  dims: number
  fit: 'fill' | 'contain'
  /** Normalized 0..1 points (used when the device has no map text). */
  points: number[][]
}

/** The Pixelblaze's playlist and its sequencer (mode 0 Off, 1 Shuffle all, 2 Playlist). */
export interface DevicePlaylist {
  items: { id: string; ms: number }[]
  position: number
  remainingMs: number
  mode: number
  running: boolean
  shuffleSeconds: number // each pattern's time in Shuffle all
  fadeSeconds?: number | null // crossfade between patterns; null when the firmware has none
  noPlaylist?: boolean // older firmware 2.x (2.23 in testing): no playlist, only shuffling all patterns (on or off)
  activeProgramId: string | null
}

/** What a Pixelblaze announced on the live view's connection: the playing pattern, the sequencer, the playlist's
 * place (only the parts the message had; device/live.py program_news). */
export interface ProgramNews {
  address: string
  activeProgramId?: string
  activeProgramName?: string
  mode?: number
  running?: boolean
  position?: number
  remainingMs?: number
}

/** A pattern's control values as a Pixelblaze keeps them: a slider's number, a picker's [a, b, c]. */
export type DeviceControls = Record<string, number | number[]>

export interface ReferenceDoc {
  slug: string
  title: string
  url: string
  /** The page's article, cleaned in Python: document markup only, links absolute, ids prefixed "em-". */
  html: string
  fetched: number // epoch seconds
  cached: boolean // an older copy: electromage.com couldn't be reached
}

export interface AudioStatus {
  running: boolean
  device: string
  error: string
  gain: number
  /** The automatic level on top of the sensitivity (louder when the PC plays quietly). */
  autoGain: number
  /** Why the beat model (Beat This! Live) isn't in use, '' when it is or not known yet. */
  beatError: string
}

export interface OnlinePattern {
  id: string
  name: string
  votes: number
  features: string[]
  source: string
  /** JPEG data URL from the site, or empty. */
  preview: string
  url: string
}

export interface ClipInfo {
  id: string
  name: string
  found?: number
  loops?: number
  error?: string
  thumb?: string
}

export interface BuildResult {
  mode: '2d' | '3d'
  points: number[][]
  status: number[]
  views: number[]
  counts: { measured: number; one_view?: number; interpolated: number; guessed: number; beyond_last_seen: number }
  last_seen: number
  clips_used: string[]
  clips_rejected: Record<string, string>
  rms_px: number
  /** Clumps of weak LEDs (one clip, filled in, guessed), each with a picture from its best clip. */
  weak?: WeakSpotInfo[]
}

export interface WeakSpotInfo {
  summary: string
  one_view: number // found by one clip only (blue)
  filled_in: number // filled in (yellow)
  guessed: number // never seen (red)
  first: number
  last: number
  count: number
  clip: string
  visible: number
  thumb: string
}

/** The live view of the Pixelblaze's LEDs; ``paused`` when it stopped itself because the link struggled. */
export interface LiveStatus {
  running: boolean
  address: string
  error: string
  paused: boolean
  fps: number | null // frames a second asked for; null: the full stream
  mode: 'stream' | 'burst' | 'poll'
  level: string // e.g. "full stream", "4 fps, one at a time"
  streamFps: number | null // what the Pixelblaze sends when streaming (learned)
  shownFps: number | null // arriving, last 3 seconds
  deviceFps: number | null // what the Pixelblaze draws
  slow: boolean // showing clearly fewer frames than the Pixelblaze draws
  retryAt: number | null // paused: when it tries again on its own (ms since 1970)
  retryEvery: number // paused: seconds between its own tries
  /** What the Pixelblaze says about itself (its status messages): fps, mem, exp, renderType, uptime, storage. */
  device?: DeviceStats
}

export interface DeviceStats {
  fps?: number
  mem?: number // pattern memory used
  exp?: number // expansion boards: bit 1 sensor board, bit 2 six-axis
  renderType?: number // 0 no render function, 1-3 1D-3D
  uptime?: number // ms
  storageSize?: number // bytes
  storageUsed?: number
  vmerr?: number
}

/** One output of an Output Expander (channel = board address * 8 + output). */
export interface ExpanderChannel {
  channel: number
  type: number // 1 WS2812, 3 APA102 data, 4 APA102 clock
  colorOrder: string
  pixels: number
  start: number
}

/** Another Pixelblaze on the network, as group sync sees it. */
export interface DevicePeer {
  id: number // chip id
  name: string
  address: string
  isFollowing: boolean
  followerCount: number
  leaderId: number
  nodeId: number
}

/** The Pixelblaze's own firmware updater: code 1 checking, 2/7 updating, 3 failed, 4 up to date, 5 update
 * available, 6 done (restarting). */
export interface UpgradeState {
  code: number
  progress?: string
  version?: string
}

export interface PyApi {
  scan_pattern(n: number): Promise<string>
  pick_videos(): Promise<string[] | null>
  decode_clip(id: string, path: string, n: number): Promise<ClipInfo>
  forget_clip(id: string): Promise<void>
  build_map(ids: string[], n: number, spacingMm: number): Promise<BuildResult>
  weak_spot_image(k: number): Promise<string>
  save_weak_spots(): Promise<string | null>
  save_text(defaultName: string, text: string): Promise<string | null>
  diagnostics(): Promise<string>
  device_find(): Promise<DeviceInfo[]>
  device_info(address: string, check?: boolean): Promise<DeviceInfo>
  device_compiler(address: string): Promise<string>
  device_run(address: string, bytecode: number[], name: string): Promise<string>
  device_play(address: string, programId: string): Promise<void>
  device_set_pixels(address: string, n: number): Promise<void>
  device_send_map(address: string, points: number[][], mode: string, text: string): Promise<number>
  device_patterns(address: string): Promise<{ id: string; name: string }[]>
  device_pattern(address: string, programId: string): Promise<DevicePattern>
  device_patterns_cached(address: string, ids: string[]): Promise<Record<string, DevicePattern>>
  device_save_pattern(
    address: string,
    name: string,
    source: string,
    bytecode: number[],
    preview: string,
    programId: string | null
  ): Promise<string>
  device_delete_pattern(address: string, programId: string): Promise<void>
  device_controls(address: string, programId: string): Promise<DeviceControls>
  device_set_controls(address: string, programId: string, values: DeviceControls): Promise<DeviceControls>
  device_playlist(address: string): Promise<DevicePlaylist>
  device_set_playlist(
    address: string,
    items: { id: string; ms: number }[],
    position?: number | null
  ): Promise<DevicePlaylist>
  device_playlist_position(address: string, position: number): Promise<DevicePlaylist>
  device_map(address: string): Promise<DeviceMap>
  library_popular(limit: number): Promise<OnlinePattern[]>
  /** Listen for OSC (a UDP port, 0 off) and DMX (Art-Net or sACN, '' off) for the emulator's Inputs tab. */
  inputs_listen(o: { osc: number; dmx: string; universe: number }): Promise<{ osc: string; dmx: string }>
  /** Send one OSC message (/pbmapper/test) to this PC's port over the network. */
  inputs_test_osc(port: number): Promise<void>
  /** One of ElectroMage's documentation pages, read from electromage.com (docs.py; a copy kept for offline use). */
  reference_doc(slug: string): Promise<ReferenceDoc>
  audio_start(gain: number): Promise<AudioStatus>
  device_live_start(address: string): Promise<LiveStatus>
  device_live_stop(): Promise<LiveStatus>
  device_live_resume(): Promise<LiveStatus>
  /** Send {getVars: true} or {setControls, save} on the live view's connection; false when it has none open. */
  device_live_send(message: Record<string, unknown>): Promise<boolean>
  device_set_active_controls(address: string, values: DeviceControls, save: boolean): Promise<void>
  /** Change the Pixelblaze's brightness without saving it. */
  device_brightness_now(address: string, brightness: number): Promise<void>
  /** Firmware 4: LEDs on or off without changing the brightness (not saved). */
  device_power(address: string, on: boolean): Promise<void>
  audio_stop(): Promise<AudioStatus>
  audio_set_gain(gain: number): Promise<void>
  audio_status(): Promise<AudioStatus>
  /** The library file's JSON text, or null if there is none yet. */
  library_load(): Promise<string | null>
  /** Save the library file (false when the app has no data folder). */
  library_save(text: string): Promise<boolean>
  device_settings(
    address: string
  ): Promise<{ values: Record<string, unknown>; writable: string[]; needsRestart: string[] }>
  /** Saves the changes; returns the keys that were sent. */
  device_set_settings(address: string, values: Record<string, unknown>): Promise<string[]>
  device_wifi_status(address: string): Promise<{ status?: number; ip?: string; ssid?: string; mac?: string }>
  /** remember: keep the password in Windows Credential Manager; useSaved: send the one kept there. */
  device_wifi(
    address: string,
    mode: 'AP' | 'CLIENT' | 'SETUP',
    ssid: string,
    passphrase: string,
    remember?: boolean,
    useSaved?: boolean,
    /** Joining a network: keep its discovery service on (default true, as the device's own form). */
    discover?: boolean
  ): Promise<void>
  /** Whether a WiFi password is remembered on this PC for ssid (never the password). */
  wifi_saved(ssid: string): Promise<{ available: boolean; saved: boolean }>
  wifi_forget(ssid: string): Promise<void>
  device_wifi_scan(address: string): Promise<{ ssid: string; rssi: number; secure: boolean }[]>
  /** Firmware 4's Controls tab configuration, read only (device/inputs.py); see deviceControls.ts. */
  device_controls_config(address: string): Promise<DeviceControlsConfig>
  /** Firmware 4's Controls as an editable model (controlsModel.ts ControlsModel). */
  device_controls_model(address: string): Promise<unknown>
  /** Save parts of that model (placements, remotes, routes, inputs); returns the parts sent. */
  device_set_controls_config(address: string, parts: Record<string, unknown>): Promise<string[]>
  device_expander(address: string): Promise<ExpanderChannel[]>
  device_set_expander(address: string, channels: ExpanderChannel[]): Promise<ExpanderChannel[]>
  /** Firmware 4's palette list (device/palettes.py). */
  device_palettes(address: string): Promise<PaletteList>
  /** Store a whole new palette list; returns what was sent. */
  device_set_palettes(address: string, list: PaletteList): Promise<PaletteList>
  device_peers(address: string): Promise<DevicePeer[]>
  device_set_leader(followerAddress: string, leaderId: number): Promise<void>
  device_upgrade(address: string, action: 'state' | 'check' | 'update'): Promise<UpgradeState>
  device_backup_file_system_image(address: string): Promise<void>
  /** Returns the saved path, or null if the user cancelled. Progress arrives via window.pbDevice. */
  device_backup(address: string): Promise<string | null>
  device_backup_open(): Promise<BackupSummary | ArchiveSummary | null>
  /** Firmware 4's backup archive (.pbb) of every file on the device, saved where the user picks. */
  device_archive(address: string): Promise<string | null>
  /** Delete everything on the device, write the open archive back and restart it. */
  device_archive_restore(address: string): Promise<void>
  /** An archive dropped on the window: checked and kept for restoring. */
  device_archive_load(name: string, text: string): Promise<ArchiveSummary>
  device_restore(address: string, parts: string[]): Promise<{ settings?: string[]; map?: boolean; patterns?: number }>
  /** The open backup's patterns as source code (to compile again for other firmware). */
  device_backup_sources(): Promise<{ id: string; name: string; source: string }[]>
  /** The AI connector (MCP): answer a tool call, and its settings. */
  mcp_result(callId: string, result: string): Promise<void>
  mcp_status(): Promise<McpSettings>
  mcp_set_enabled(on: boolean): Promise<McpSettings>
  mcp_new_token(): Promise<McpSettings>
}

export interface McpSettings {
  enabled: boolean
  running: boolean
  port: number
  url: string
  token: string
  error: string
  configFile: string
}

/** A firmware 4 backup archive (.pbb) that was opened: every file of a Pixelblaze. */
export interface ArchiveSummary {
  kind: 'pbb'
  path: string
  files: number
  patterns: number
  bytes: number
}

export interface BackupSummary {
  kind?: undefined
  path: string
  device: { name?: string; chipId?: string | number; firmware?: string; boardType?: string }
  created: string
  settings: Record<string, unknown>
  mapPoints: number
  patterns: string[]
  /** Its patterns were made for firmware 4 (true), 2.x/3.x (false); null with no pattern. */
  patternsFw4?: boolean | null
}

declare global {
  interface Window {
    pywebview?: { api: PyApi }
    pbScan?: { progress(id: string, frac: number, msg: string): void; building?(frac: number, msg: string): void }
    pbDevice?: { progress(frac: number, msg: string): void }
    pbAudio?: { feed(frame: SoundSensors): void }
    /** OSC messages and DMX channels the desktop app hears on the network (inputs.py), for the Inputs tab. */
    pbInputs?: { osc(address: string, args: number[], ints: boolean[]): void; dmx(channels: number[]): void }
    pbLive?: {
      feed(rgbBase64: string): void
      status(st: LiveStatus): void
      vars?(values: Record<string, unknown>): void
      readouts?(values: Record<string, number>): void
      program?(news: ProgramNews): void
      controls?(status: Record<string, unknown> & { address: string }): void
    }
  }
}

export const isDesktop = (): boolean => !!window.pywebview?.api
export const api = (): PyApi => window.pywebview!.api

/** A user-facing message from a failed bridge call. */
export const message = (e: unknown): string => String((e as Error)?.message ?? e)

/** Run ``fn`` once pywebview's bridge is ready (it may arrive after the page loads). */
export function whenDesktop(fn: () => void): void {
  if (window.pywebview?.api) fn()
  else window.addEventListener('pywebviewready', () => fn(), { once: true })
}
