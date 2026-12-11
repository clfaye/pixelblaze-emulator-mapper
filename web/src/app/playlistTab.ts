// The Playlist tab, as on firmware 4's page: the playlist as a timeline (each entry a clip as long as it plays),
// a song with its waveform and markers to time the entries to, the patterns to add below and a preview on the
// right. It works on the target the header picks (target.ts): the emulator's playlist (state.playlist) or the
// connected Pixelblaze's (devicePlaylist.ts writes each change to it). The song and markers stay in this page,
// as firmware 4's page keeps them in the browser. On the emulator, playing with a song plays the playlist in step
// with it from the playhead. The timeline's arithmetic is in playlistModel.ts.

import { connection } from './connection.ts'
import { CanvasView } from './canvasView.ts'
import { $, download, el } from './dom.ts'
import { deviceList, deviceListHooks, deviceMapThumb, devicePreview } from './devicePatterns.ts'
import {
  devicePlaylistHooks,
  devicePlaylistLimit,
  devicePlaylistMessages,
  devicePlaylistNow,
  jumpDevicePlaylist,
  runDevicePlaylist,
  writeDevicePlaylist,
} from './devicePlaylist.ts'
import { liveFrame } from './liveView.ts'
import { MapPreview } from './mapPreview.ts'
import {
  type Clip,
  type Peaks,
  MIN_DEVICE_MS,
  MIN_MS,
  ZOOM_DEFAULT,
  ZOOM_MAX,
  ZOOM_MIN,
  clipAt,
  clipAtLooped,
  clipSeconds,
  clock,
  computePeaks,
  dragTarget,
  exportFileName,
  exportPlaylist,
  fitToMarkers,
  importPlaylist,
  insertIndexAt,
  moveClip,
  resizeTo,
  rollTo,
  starts,
  totalMs,
} from './playlistModel.ts'
import { emulatorMapThumb, jumpToEntry, sequencerRunning, setSequencerPaused } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { toast } from './toast.ts'
import { activate, emu, previewMap, rt } from './runtime.ts'
import { patternById, save, state } from './state.ts'
import { onDevice, onTargetChange } from './target.ts'
import { queuePreview, thumbKey } from './thumbs.ts'

const DRAG_TYPE = 'application/x-pixelblaze-pattern-id' // firmware 4's page uses the same type
const CLIP_TOP = 118
const LANE_TOP = 114
const REMOVE_ABOVE = -2 // dragging a clip this far out of the timeline removes it (firmware 4's limits)
const REMOVE_BELOW = 198
const SNAP_PX = 8

// ── The song (WebAudio), as firmware 4's page plays it ──

class Song {
  private ctx: AudioContext | null = null
  private buffer: AudioBuffer | null = null
  private node: AudioBufferSourceNode | null = null
  private offset = 0 // seconds into the song when paused, or when the node started
  private startedAt = 0 // ctx.currentTime when the node started
  playing = false

  private context(): AudioContext {
    this.ctx ??= new AudioContext()
    return this.ctx
  }
  get loaded(): boolean {
    return !!this.buffer
  }
  get durationMs(): number {
    return (this.buffer?.duration ?? 0) * 1000
  }
  get positionMs(): number {
    const ctx = this.ctx
    const s = this.playing && ctx ? this.offset + (ctx.currentTime - this.startedAt) : this.offset
    return Math.min(this.durationMs, s * 1000)
  }
  async load(data: ArrayBuffer): Promise<AudioBuffer> {
    this.stop()
    this.buffer = await this.context().decodeAudioData(data)
    return this.buffer
  }
  play(): void {
    if (!this.buffer || this.playing) return
    if (this.offset * 1000 >= this.durationMs) this.offset = 0
    void this.context().resume()
    this.start()
    this.playing = true
  }
  pause(): void {
    if (!this.playing) return
    this.offset = this.positionMs / 1000
    this.halt()
    this.playing = false
  }
  seekMs(ms: number): void {
    this.offset = Math.max(0, Math.min(this.durationMs, ms)) / 1000
    if (this.playing) this.start()
  }
  stop(): void {
    this.halt()
    this.playing = false
    this.offset = 0
  }
  forget(): void {
    this.stop()
    this.buffer = null
  }
  private start(): void {
    if (!this.buffer) return
    this.halt()
    const ctx = this.context()
    const n = ctx.createBufferSource()
    n.buffer = this.buffer
    n.connect(ctx.destination)
    n.onended = () => {
      if (this.node !== n) return
      this.offset = this.durationMs / 1000
      this.node = null
      this.playing = false
    }
    n.start(0, this.offset)
    this.node = n
    this.startedAt = ctx.currentTime
  }
  private halt(): void {
    if (!this.node) return
    const n = this.node
    this.node = null
    n.onended = null
    try {
      n.stop()
    } catch {
      /* not started */
    }
    n.disconnect()
  }
}

const song = new Song()
let peaks: Peaks | null = null
let songName = ''
let songHeard = false // false: the waveform came from an imported file; open the song again to hear it

// ── Page state ──

const MARKERS_KEY = 'pbmapper:pl4:markers'
const NAME_KEY = 'pbmapper:pl4:name'
const ZOOM_KEY = 'pbmapper:pl4:zoom'

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}
function storeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage blocked */
  }
}

let markers: number[] = loadJson<number[]>(MARKERS_KEY, []).filter((m) => typeof m === 'number')
let zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Number(loadJson(ZOOM_KEY, ZOOM_DEFAULT)) || ZOOM_DEFAULT))
let headMs = 0
let selected = new Set<number>()
let anchor: number | null = null
let selectedMarker: number | null = null
let defaultMs = 30_000
/** The clips while something is being dragged, or while a change is on its way to the Pixelblaze. */
let draft: Clip[] | null = null
/** When the Pixelblaze's playlist was last read (its remainingMs counts from then). */
let plSeen: unknown = null
let plSeenAt = 0

/** As on firmware 4, there is no message line on this tab: results of what the user did and errors show as a short
 * note at the bottom right; plain progress ("Reading …") isn't shown. */
function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  if (kind) toast(text, kind)
}

const saveMarkers = () => storeJson(MARKERS_KEY, markers)
const nameKey = () => `${NAME_KEY}:${onDevice() ? (connection.device()?.chipId ?? 'pb') : 'emulator'}`

// ── The target's playlist and patterns ──

const devicePl = () => (onDevice() ? devicePlaylistNow() : null)

/** The playlist being shown (the emulator's or the Pixelblaze's). */
function savedClips(): Clip[] {
  if (onDevice()) return (devicePl()?.items ?? []).map((x) => ({ id: x.id, ms: x.ms }))
  const items = state.playlist.filter((x) => patternById(x.id))
  if (items.length !== state.playlist.length) state.playlist = items // a pattern deleted from the library
  return items.map((x) => ({ id: x.id, ms: Math.round(x.seconds * 1000) }))
}
const clips = (): Clip[] => draft ?? savedClips()

function nameOf(id: string): string {
  if (onDevice()) return deviceList().find((p) => p.id === id)?.name ?? 'Missing pattern'
  return patternById(id)?.name ?? 'Missing pattern'
}

function previewOf(id: string): string {
  if (onDevice()) return devicePreview(id)
  const p = patternById(id)
  if (!p) return ''
  if (!p.preview || p.previewKey !== thumbKey(p)) queuePreview(p.id)
  return p.preview ?? ''
}

/** The stored preview as it is (no rebuilding asked for): cheap enough to check often. */
const storedPreview = (id: string): string => (onDevice() ? devicePreview(id) : (patternById(id)?.preview ?? ''))

function patternsNow(): { id: string; name: string }[] {
  const list = onDevice() ? deviceList().map((p) => ({ id: p.id, name: p.name })) : state.patterns.slice()
  return list
    .map((p) => ({ id: p.id, name: p.name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The pattern playing on the target (null: the emulator's editor code, or unknown). */
function playingId(): string | null {
  if (onDevice()) return connection.device()?.activeProgramId ?? null
  return rt.editorLive ? null : state.activeId
}

/** The entry playing now (-1: the playing pattern isn't the one at the sequencer's place). */
function playingIndex(): number {
  const list = clips()
  const id = playingId()
  if (!id) return -1
  if (onDevice()) {
    const pl = devicePl()
    if (!pl) return -1
    return list[pl.position]?.id === id ? pl.position : list.findIndex((c) => c.id === id)
  }
  return list[rt.playlistPos]?.id === id ? rt.playlistPos : list.findIndex((c) => c.id === id)
}

/** The target's sequencer is playing its playlist. */
function sequencing(): boolean {
  if (onDevice()) {
    const pl = devicePl()
    return !!pl && pl.mode === 2 && pl.running
  }
  return state.seqMode === 'playlist' && sequencerRunning() && !rt.editorLive && state.playlist.length > 0
}

const minMs = () => (onDevice() ? MIN_DEVICE_MS : MIN_MS)
const limit = () => (onDevice() ? devicePlaylistLimit() : Infinity)

/** Save a changed playlist on the target. */
function commit(next: Clip[], done: string): void {
  if (onDevice()) {
    const pl = devicePl()
    if (!pl || pl.noPlaylist) {
      draft = null
      say(pl?.noPlaylist ? 'This Pixelblaze’s firmware has no playlist.' : 'The playlist hasn’t been read yet.', 'err')
      render()
      return
    }
    const items = next.map((c) => ({ id: c.id, ms: Math.max(MIN_DEVICE_MS, Math.round(c.ms)) }))
    if (items.length > devicePlaylistLimit()) {
      draft = null
      say(`Its playlist holds at most ${devicePlaylistLimit()} entries.`, 'err')
      render()
      return
    }
    draft = items
    render()
    void writeDevicePlaylist(items, done).finally(() => {
      draft = null
      render()
    })
    return
  }
  draft = null
  const playing = state.playlist[rt.playlistPos]?.id
  state.playlist = next.map((c) => ({ id: c.id, seconds: Math.max(MIN_MS, c.ms) / 1000 }))
  // Keep the sequencer on the entry it plays.
  if (playing && state.playlist[rt.playlistPos]?.id !== playing) {
    const at = state.playlist.findIndex((x) => x.id === playing)
    rt.playlistPos = at >= 0 ? at : 0
  }
  if (rt.playlistPos >= state.playlist.length) rt.playlistPos = 0
  save()
  renderAll()
  say(done, 'ok')
  render()
}

function addAt(id: string, index: number): void {
  const list = clips()
  if (list.length >= limit()) {
    say(`Its playlist holds at most ${limit()} entries.`, 'err')
    return
  }
  const next = list.slice()
  const at = Math.max(0, Math.min(next.length, index))
  next.splice(at, 0, { id, ms: Math.max(minMs(), defaultMs) })
  selected = new Set([...selected].map((k) => (k >= at ? k + 1 : k)))
  commit(next, `Added "${nameOf(id)}" to the playlist.`)
}

function removeClips(which: Set<number>): void {
  if (!which.size) return
  const next = clips().filter((_, k) => !which.has(k))
  selected = new Set()
  anchor = null
  commit(next, which.size === 1 ? 'Removed it from the playlist.' : `Removed ${which.size} entries.`)
}

function applyDuration(): void {
  if (!selected.size) return
  const ms = Math.max(minMs(), defaultMs)
  commit(
    clips().map((c, k) => (selected.has(k) ? { ...c, ms } : c)),
    `The selected entries play for ${clipSeconds(ms)}.`
  )
}

// ── Playing ──

/** Start or carry on the target's playlist at entry ``index``, ``offsetMs`` into it. */
function playEntry(index: number, offsetMs: number): void {
  const list = clips()
  const c = list[index]
  if (!c) return
  if (onDevice()) {
    void (async () => {
      await runDevicePlaylist(true)
      await jumpDevicePlaylist(index)
    })()
    return
  }
  state.seqMode = 'playlist'
  setSequencerPaused(false)
  rt.playlistPos = index
  if (state.activeId !== c.id || rt.editorLive) activate(c.id)
  rt.seqStartedAt = performance.now() - offsetMs
  save()
  renderAll()
}

function togglePlay(): void {
  if (sequencing() || song.playing) {
    song.pause()
    if (onDevice()) void runDevicePlaylist(false)
    // Firmware 4's pause: the sequencer stays on this entry, the pattern keeps running.
    else if (sequencing()) setSequencerPaused(true)
    headMs = currentHead()
    return
  }
  const list = clips()
  if (!list.length) {
    say('Add some patterns to the playlist first.', 'err')
    if (song.loaded) song.play()
    return
  }
  let at = selected.size === 1 ? { index: [...selected][0]!, offsetMs: 0 } : clipAt(list, headMs)
  if (!at) at = { index: 0, offsetMs: 0 }
  // The Pixelblaze starts an entry from its beginning; the emulator can start part way in.
  if (onDevice()) at.offsetMs = 0
  headMs = starts(list)[at.index]! + at.offsetMs
  if (song.loaded) {
    song.seekMs(headMs)
    song.play()
  }
  playEntry(at.index, at.offsetMs)
}

/** Where the playhead is now. */
function currentHead(): number {
  const list = clips()
  if (sequencing()) {
    if (!onDevice() && song.playing) return song.positionMs
    const s = starts(list)
    if (onDevice()) {
      const pl = devicePl()!
      if (pl !== plSeen) {
        plSeen = pl
        plSeenAt = Date.now()
      }
      const c = list[pl.position]
      if (!c) return headMs
      const into = c.ms - pl.remainingMs + (Date.now() - plSeenAt)
      return s[pl.position]! + Math.max(0, Math.min(c.ms, into))
    }
    const k = playingIndex()
    const c = list[k]
    if (!c) return headMs
    return s[k]! + Math.max(0, Math.min(c.ms, performance.now() - rt.seqStartedAt))
  }
  if (song.playing) return song.positionMs
  return headMs
}

/** The emulator plays its playlist in step with the song: the entry under the song's position, that far in. */
function followSong(): void {
  if (onDevice() || !song.playing || !sequencing()) return
  const list = clips()
  const at = clipAtLooped(list, song.positionMs)
  if (!at) return
  const c = list[at.index]!
  if (rt.playlistPos !== at.index || state.activeId !== c.id) {
    rt.playlistPos = at.index
    activate(c.id)
  }
  rt.seqStartedAt = performance.now() - at.offsetMs // so the sequencer's own timer agrees
}

/** Firmware 4's click on a clip: that entry plays now and the playhead and song go to its start; the sequencer
 * keeps playing or stays paused, whichever it was. */
function clickClip(index: number): void {
  const list = clips()
  if (!list[index]) return
  headMs = starts(list)[index]!
  song.seekMs(headMs)
  if (onDevice()) void jumpDevicePlaylist(index)
  else jumpToEntry(index)
}

function seek(ms: number): void {
  headMs = Math.max(0, ms)
  song.seekMs(headMs)
  const list = clips()
  const at = clipAt(list, headMs)
  selected = at ? new Set([at.index]) : new Set()
  anchor = at?.index ?? null
  selectedMarker = null
  if (at && sequencing()) {
    if (onDevice()) {
      void jumpDevicePlaylist(at.index)
      headMs = starts(list)[at.index]!
      song.seekMs(headMs)
    } else playEntry(at.index, at.offsetMs)
  }
  render()
}

function addMarker(ms = currentHead()): void {
  const m = Math.round(ms)
  if (!markers.includes(m)) markers = [...markers, m].sort((a, b) => a - b)
  saveMarkers()
  renderMarkers()
}

// ── Drawing the timeline ──

const timeline = $('pl4Timeline')
const inner = $('pl4Inner')
const wave = $<HTMLCanvasElement>('pl4Wave')
const waveCtx = wave.getContext('2d')!
const clipBox = $('pl4Clips')
const markerBox = $('pl4Markers')
const head = $('pl4Head')
const drop = $('pl4Drop')

const xOf = (ms: number) => ms * zoom
const msOf = (x: number) => x / zoom
/** Time under a pointer, from its position in the page. */
const msAtClient = (clientX: number) => msOf(clientX - inner.getBoundingClientRect().left)

function layoutWidth(): void {
  const list = clips()
  const end = Math.max(totalMs(list), peaks?.durationMs ?? 0, ...markers, headMs)
  inner.style.width = `${Math.max(timeline.clientWidth, Math.ceil(xOf(end) + 300))}px`
}

let waveSig = ''
function drawWave(): void {
  const w = timeline.clientWidth
  const sig = `${w}|${timeline.scrollLeft}|${zoom}|${peaks ? peaks.min.length : 0}|${peaks?.durationMs}`
  if (sig === waveSig) return
  waveSig = sig
  if (wave.width !== w) {
    wave.width = w
    wave.style.width = `${w}px`
  }
  const ctx = waveCtx
  ctx.clearRect(0, 0, w, wave.height)
  // Seconds along the top, so the timeline reads without a song.
  const left = timeline.scrollLeft
  const stepS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * 1000 * zoom >= 60) ?? 600
  ctx.fillStyle = 'rgba(236, 249, 255, 0.35)'
  ctx.font = '10px sans-serif'
  for (let t = Math.floor(msOf(left) / 1000 / stepS) * stepS; xOf(t * 1000) - left < w; t += stepS) {
    const x = Math.round(xOf(t * 1000) - left) + 0.5
    ctx.fillRect(x, 100, 1, 10)
    ctx.fillText(clock(t * 1000), x + 3, 108)
  }
  if (!peaks || !peaks.durationMs) return
  const { min, max, durationMs } = peaks
  ctx.strokeStyle = '#7aa2f7'
  ctx.beginPath()
  for (let x = 0; x < w; x++) {
    const t = msOf(x + left)
    if (t < 0 || t > durationMs) continue
    const i = Math.min(min.length - 1, Math.floor((t / durationMs) * min.length))
    ctx.moveTo(x + 0.5, 62 + 48 * min[i]!)
    ctx.lineTo(x + 0.5, 62 + 48 * max[i]! + 1)
  }
  ctx.stroke()
}

let playingShown = -2
function renderClips(): void {
  const list = clips()
  const s = starts(list)
  const playing = playingIndex()
  playingShown = playing
  clipBox.textContent = ''
  list.forEach((c, k) => {
    const block = el('div', { cls: 'pl4-clip' + (k % 2 ? ' odd' : '') })
    block.dataset.index = String(k)
    block.classList.toggle('selected', selected.has(k))
    block.classList.toggle('playing', k === playing)
    block.style.left = `${xOf(s[k]!)}px`
    block.style.width = `${Math.max(2, xOf(c.ms))}px`
    const name = nameOf(c.id)
    block.title = `${name}: ${clipSeconds(c.ms)}`
    const thumb = mapThumb(c.id) ?? stripThumb(c.id)
    if (xOf(c.ms) < 90) thumb.style.width = `${Math.max(0, Math.min(64, xOf(c.ms) - 8))}px`
    const text = el(
      'div',
      { cls: 'pl4-cliptext' },
      el('span', { textContent: name }),
      el('span', { textContent: clipSeconds(c.ms) })
    )
    const edge = el('div', { cls: 'pl4-edge', title: 'Drag to change how long it plays (Alt: trade with the next)' })
    edge.dataset.edge = '1'
    block.append(thumb, text, edge)
    if (k > 0) block.append(el('div', { cls: 'pl4-ledge' })) // the previous clip's edge, from this side
    clipBox.append(block)
  })
  if (!list.length) {
    const note = el('div', {
      cls: 'small muted',
      textContent: 'Empty playlist: click a pattern below, or drag one here.',
    })
    note.style.cssText = `position:absolute;top:${CLIP_TOP + 22}px;left:12px;white-space:nowrap`
    clipBox.append(note)
  }
}

function renderMarkers(): void {
  markerBox.textContent = ''
  for (const m of markers) {
    const d = el('div', {
      cls: 'pl4-marker' + (m === selectedMarker ? ' selected' : ''),
      title: `Marker at ${clock(m)}`,
    })
    d.dataset.ms = String(m)
    d.style.left = `${xOf(m)}px`
    markerBox.append(d)
  }
}

function renderBars(): void {
  const list = clips()
  const one = selected.size === 1 ? list[[...selected][0]!] : undefined
  const dur = $<HTMLInputElement>('pl4Duration')
  if (document.activeElement !== dur) dur.value = String((one?.ms ?? defaultMs) / 1000)
  dur.min = String(minMs() / 1000)
  $<HTMLButtonElement>('pl4Apply').disabled = !selected.size
  $<HTMLButtonElement>('pl4Fit').disabled = !selected.size || !markers.length
  const name = $<HTMLInputElement>('pl4Name')
  if (document.activeElement !== name) name.value = loadJson<string>(nameKey(), '')
  $('pl4AudioName').textContent = songName ? songName + (songHeard ? '' : ' (open again to hear it)') : ''
  $('pl4AudioName').title = songHeard ? '' : 'Restored from an imported file: open the song again to hear it'
}

/** A pattern's picture on the target's map, as firmware 4's Playlist tab shows them (null: no 2D/3D map). */
function mapThumb(id: string): HTMLElement | null {
  const t = onDevice() ? deviceMapThumb(id) : emulatorMapThumb(id)
  t?.classList.add('pl4-thumb')
  return t
}

/** The strip picture (a 1D map, or a picture not made yet). */
function stripThumb(id: string): HTMLElement {
  const thumb = el('div', { cls: 'pl4-thumb' })
  const url = previewOf(id)
  if (url) thumb.style.backgroundImage = `url("${url}")`
  return thumb
}

let listSig = ''
function renderPatternList(force = false): void {
  const pats = patternsNow()
  const active = playingId()
  const sig = `${onDevice()}|${active}|${pats.map((p) => p.id + p.name + storedPreview(p.id).length).join(',')}`
  if (sig === listSig && !force) return
  listSig = sig
  const box = $('pl4Patterns')
  box.textContent = ''
  if (!pats.length) {
    box.append(el('p', { cls: 'small muted', textContent: 'No saved patterns yet.' }))
    return
  }
  for (const p of pats) {
    const row = el('div', { cls: 'pl4-row' + (p.id === active ? ' active' : ''), title: 'Add it to the playlist' })
    row.draggable = true
    row.append(mapThumb(p.id) ?? stripThumb(p.id), el('span', { cls: 'pl4-rowname', textContent: p.name }))
    row.addEventListener('click', () => addAt(p.id, clips().length))
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData(DRAG_TYPE, p.id)
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy'
    })
    box.append(row)
  }
}

function render(): void {
  if (rt.currentTab !== 'playlist') return
  layoutWidth()
  waveSig = ''
  drawWave()
  renderClips()
  renderMarkers()
  renderBars()
  renderPatternList()
}

// ── The preview on the right ──

const mapCanvas = $<HTMLCanvasElement>('pl4MapView')
const stripCanvas = $<HTMLCanvasElement>('pl4StripView')
const mapView = new MapPreview(mapCanvas)
const stripView = new CanvasView(stripCanvas)
const thumbPixels = new Map<string, ImageData | null>() // a preview's 100 x 150 pixels, once decoded
let scratch = new Float32Array(0)

function previewPixels(url: string): ImageData | null {
  if (!url) return null
  if (thumbPixels.has(url)) return thumbPixels.get(url) ?? null
  thumbPixels.set(url, null)
  if (thumbPixels.size > 200) thumbPixels.delete(thumbPixels.keys().next().value!)
  const img = new Image()
  img.onload = () => {
    const c = document.createElement('canvas')
    c.width = img.naturalWidth
    c.height = img.naturalHeight
    const ctx = c.getContext('2d')
    if (!ctx || !c.width || !c.height) return
    ctx.drawImage(img, 0, 0)
    thumbPixels.set(url, ctx.getImageData(0, 0, c.width, c.height))
  }
  img.src = url
  return null
}

/** A pattern's stored preview played back on ``n`` pixels (a row per frame at 30 fps, as the device keeps them). */
function previewFrame(url: string, n: number, now: number): Float32Array | null {
  const px = previewPixels(url)
  if (!px) return null
  if (scratch.length !== n * 3) scratch = new Float32Array(n * 3)
  const row = Math.floor(now / (1000 / 30)) % px.height
  for (let i = 0; i < n; i++) {
    const x = Math.min(px.width - 1, Math.floor(((i + 0.5) / n) * px.width))
    const o = (row * px.width + x) * 4
    scratch[i * 3] = px.data[o]! / 255
    scratch[i * 3 + 1] = px.data[o + 1]! / 255
    scratch[i * 3 + 2] = px.data[o + 2]! / 255
  }
  return scratch
}

/** Which pattern the preview shows: the selected entry, else what plays. */
function previewId(): string | null {
  if (selected.size === 1 && !sequencing()) return clips()[[...selected][0]!]?.id ?? playingId()
  return playingId()
}

function drawPreview(now: number): void {
  const id = previewId()
  const live = id !== null && id === playingId()
  $('pl4PrevName').textContent = id ? nameOf(id) + (live ? ' (playing)' : '') : ''
  let colors: Float32Array | null = null
  let world: Float64Array | null = null
  let count = 0
  let dims = 1
  let ratio = 1
  let pixels = 0
  if (onDevice()) {
    const lf = liveFrame()
    const g = lf?.geom
    pixels = g?.pixels ?? connection.device()?.pixelCount ?? 0
    if (g?.normMap && g.dims >= 2) {
      world = g.whole?.world ?? g.normMap
      count = g.whole?.count ?? g.pixels
      dims = g.dims
      ratio = g.ratio
    }
    colors = live && lf ? lf.colors : id ? previewFrame(devicePreview(id), pixels, now) : null
  } else {
    pixels = state.settings.pixelCount
    const whole = previewMap() // past the strip's end: the Unlit level
    if (whole.count > 0 && emu.mapDims >= 2) {
      world = whole.world
      count = whole.count
      dims = emu.mapDims
      ratio = rt.mapRatio
    }
    if (live) {
      const k = state.brightness * state.settings.maxBrightness
      const src = emu.colors
      if (scratch.length !== src.length) scratch = new Float32Array(src.length)
      for (let i = 0; i < src.length; i++) scratch[i] = src[i]! * k
      colors = scratch
    } else if (id) colors = previewFrame(previewOf(id), pixels, now)
  }
  const onMap = !!world && dims >= 2
  mapCanvas.hidden = !onMap
  stripCanvas.hidden = onMap
  if (onMap) mapView.draw(world!, count, dims, ratio, Date.now(), colors ?? new Float32Array(count * 3))
  else if (pixels > 0) {
    stripView.setPoints(null, pixels)
    stripView.draw(colors ?? new Float32Array(pixels * 3), { view: '1d', dotScale: 1, gamma: true, showOff: true })
  }
}

// ── Each frame while the tab shows ──

let shown = false
let sigT = 0
let lastPlaylistSig = ''
function tick(now: number): void {
  requestAnimationFrame(tick)
  const visible = rt.currentTab === 'playlist'
  if (!visible) {
    shown = false
    return
  }
  if (!shown) {
    shown = true
    render()
  }
  followSong()
  const h = currentHead()
  if (sequencing() || song.playing) headMs = h
  head.style.left = `${xOf(h)}px`
  // Keep the playhead in sight while playing.
  if ((sequencing() || song.playing) && !dragging) {
    const x = xOf(h) - timeline.scrollLeft
    if (x > timeline.clientWidth - 40 || x < 0) timeline.scrollLeft = Math.max(0, xOf(h) - 60)
  }
  const dur = song.loaded ? song.durationMs : (peaks?.durationMs ?? totalMs(clips()))
  $('pl4Time').textContent = `${clock(h)} / ${clock(dur)}`
  const play = $('pl4Play')
  const on = sequencing() || song.playing
  if (play.textContent !== (on ? '❚❚' : '▷')) {
    play.textContent = on ? '❚❚' : '▷'
    play.setAttribute('aria-label', on ? 'Pause' : 'Play')
    play.title = on ? 'Pause (space)' : 'Play (space)'
  }
  if (playingIndex() !== playingShown && !dragging) renderClips()
  drawWave()
  if (now - sigT > 300) {
    sigT = now
    // A change made elsewhere (the Patterns tab, the AI connector): draw it again.
    const sig = onDevice() ? '' : state.playlist.map((x) => x.id + ':' + x.seconds).join(',')
    if (sig !== lastPlaylistSig) {
      lastPlaylistSig = sig
      if (!dragging) render()
    }
    renderPatternList()
    if (h > msOf(inner.clientWidth) - 300) layoutWidth()
  }
  drawPreview(now)
}

// ── Pointer work on the timeline ──

type Drag =
  | { kind: 'move'; index: number; startX: number; startY: number; grabDx: number; moved: boolean }
  | { kind: 'resize' | 'roll'; index: number }
  | { kind: 'marker'; ms: number; startX: number; moved: boolean }
let dragging: Drag | null = null

function snapPoints(): number[] {
  const pts = [...markers, currentHead()]
  if (peaks?.durationMs) pts.push(peaks.durationMs)
  return pts
}

function selectClip(k: number, e: PointerEvent): void {
  selectedMarker = null
  if (e.shiftKey && anchor !== null) {
    const [a, b] = anchor <= k ? [anchor, k] : [k, anchor]
    selected = new Set(Array.from({ length: b - a + 1 }, (_, i) => a + i))
  } else if (e.ctrlKey || e.metaKey) {
    selected = new Set(selected)
    if (selected.has(k)) selected.delete(k)
    else selected.add(k)
    anchor = k
  } else {
    selected = new Set([k])
    anchor = k
  }
}

timeline.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  const t = e.target as HTMLElement
  timeline.focus({ preventScroll: true })
  const marker = t.closest<HTMLElement>('.pl4-marker')
  if (marker) {
    const ms = Number(marker.dataset.ms)
    selectedMarker = ms
    selected = new Set()
    dragging = { kind: 'marker', ms, startX: e.clientX, moved: false }
    timeline.setPointerCapture(e.pointerId)
    render()
    return
  }
  const block = t.closest<HTMLElement>('.pl4-clip')
  if (block) {
    // Near the left edge counts as the previous clip's right edge (firmware 4 takes 6 pixels either side).
    const nearLeft = e.clientX - block.getBoundingClientRect().left <= 6 && Number(block.dataset.index) > 0
    const k = Number(block.dataset.index) - (nearLeft ? 1 : 0)
    const edge = nearLeft || !!t.dataset.edge
    selectClip(k, e)
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      draft = clips()
      const roll = e.altKey && k < draft.length - 1
      dragging = edge
        ? { kind: roll ? 'roll' : 'resize', index: k }
        : {
            kind: 'move',
            index: k,
            startX: e.clientX,
            startY: e.clientY,
            grabDx: e.clientX - block.getBoundingClientRect().left,
            moved: false,
          }
      timeline.setPointerCapture(e.pointerId)
    }
    render()
    return
  }
  const y = e.clientY - inner.getBoundingClientRect().top
  if (y < LANE_TOP) seek(msAtClient(e.clientX))
  else {
    selected = new Set()
    anchor = null
    selectedMarker = null
    render()
  }
})

timeline.addEventListener('pointermove', (e) => {
  const d = dragging
  if (!d) return
  const ms = msAtClient(e.clientX)
  const within = SNAP_PX / zoom
  if (d.kind === 'marker') {
    if (Math.abs(e.clientX - d.startX) < 3 && !d.moved) return
    d.moved = true
    const next = Math.max(0, Math.round(ms))
    markers = markers.filter((m) => m !== d.ms)
    if (!markers.includes(next)) markers.push(next)
    markers.sort((a, b) => a - b)
    d.ms = next
    selectedMarker = next
    renderMarkers()
    return
  }
  if (!draft) return
  if (d.kind === 'resize') draft = resizeTo(draft, d.index, ms, snapPoints(), within, minMs())
  else if (d.kind === 'roll')
    draft = rollTo(draft, d.index, ms, snapPoints(), within, Math.max(minMs(), 500)) // Alt-drag: 0.5 s at least (firmware 4)
  else if (d.kind === 'move') {
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return
    d.moved = true
    const to = dragTarget(draft, d.index, ms)
    if (to !== d.index) {
      draft = moveClip(draft, d.index, to)
      d.index = to
      selected = new Set([to])
      anchor = to
    }
  }
  layoutWidth()
  renderClips()
  const block = clipBox.querySelector<HTMLElement>(`.pl4-clip[data-index="${d.index}"]`)
  if (d.kind === 'move' && block) {
    const y = e.clientY - inner.getBoundingClientRect().top
    const out = y < REMOVE_ABOVE || y > REMOVE_BELOW
    block.classList.add('dragging')
    block.classList.toggle('removing', out)
    // Under the pointer, where it was grabbed.
    const x = e.clientX - inner.getBoundingClientRect().left - d.grabDx
    block.style.transform = `translate(${x - xOf(starts(draft)[d.index]!)}px, ${e.clientY - d.startY}px)`
    if (out) (block.querySelector('.pl4-cliptext span') as HTMLElement).textContent = 'Release to remove'
  } else if (block) block.querySelector('.pl4-edge')?.classList.add('on', ...(d.kind === 'roll' ? ['roll'] : []))
})

function endDrag(e: PointerEvent): void {
  const d = dragging
  if (!d) return
  dragging = null
  if (d.kind === 'marker') {
    if (d.moved) {
      saveMarkers()
      say(`Marker moved to ${clock(d.ms)}.`)
    }
    renderMarkers()
    return
  }
  const next = draft
  if (!next) return
  const y = e.clientY - inner.getBoundingClientRect().top
  if (d.kind === 'move' && d.moved && (y < REMOVE_ABOVE || y > REMOVE_BELOW)) {
    draft = null
    removeClips(new Set([d.index]))
    return
  }
  const before = savedClips()
  const same = before.length === next.length && before.every((c, k) => c.id === next[k]!.id && c.ms === next[k]!.ms)
  if (same) {
    draft = null
    if (d.kind === 'move' && !d.moved && !e.shiftKey && !e.ctrlKey && !e.metaKey) clickClip(d.index)
    render()
    return
  }
  const c = next[d.index]
  commit(next, d.kind === 'move' ? 'Moved.' : `"${c ? nameOf(c.id) : 'Entry'}" plays for ${clipSeconds(c?.ms ?? 0)}.`)
}
timeline.addEventListener('pointerup', endDrag)
timeline.addEventListener('pointercancel', () => {
  dragging = null
  draft = null
  render()
})

timeline.addEventListener('dblclick', (e) => {
  const marker = (e.target as HTMLElement).closest<HTMLElement>('.pl4-marker')
  if (!marker) return
  markers = markers.filter((m) => m !== Number(marker.dataset.ms))
  selectedMarker = null
  saveMarkers()
  renderMarkers()
})

timeline.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) {
      const at = msAtClient(e.clientX)
      const x = e.clientX - timeline.getBoundingClientRect().left
      setZoom(zoom * Math.exp(-0.001 * e.deltaY))
      timeline.scrollLeft = Math.max(0, xOf(at) - x)
    } else timeline.scrollLeft = Math.max(0, timeline.scrollLeft + e.deltaX + e.deltaY)
  },
  { passive: false }
)
timeline.addEventListener('scroll', () => drawWave())

timeline.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault()
    togglePlay()
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault()
    selected = new Set(clips().map((_, k) => k))
    render()
  } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault()
    addMarker()
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault()
    if (selectedMarker !== null) {
      markers = markers.filter((m) => m !== selectedMarker)
      selectedMarker = null
      saveMarkers()
      renderMarkers()
    } else removeClips(selected)
  } else if (e.key === 'Escape') {
    selected = new Set()
    selectedMarker = null
    render()
  }
})

// Patterns dragged from the list below.
timeline.addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  const list = clips()
  const k = insertIndexAt(list, msAtClient(e.clientX))
  drop.hidden = false
  drop.style.left = `${xOf(starts(list)[k] ?? totalMs(list))}px`
})
timeline.addEventListener('dragleave', () => (drop.hidden = true))
timeline.addEventListener('drop', (e) => {
  drop.hidden = true
  const id = e.dataTransfer?.getData(DRAG_TYPE)
  if (!id) return
  e.preventDefault()
  addAt(id, insertIndexAt(clips(), msAtClient(e.clientX)))
})

function setZoom(z: number): void {
  zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z))
  $<HTMLInputElement>('pl4Zoom').value = String(zoom)
  storeJson(ZOOM_KEY, zoom)
  render()
}

// ── The bars above ──

async function openSong(file: File): Promise<void> {
  say(`Reading ${file.name}…`)
  try {
    const buffer = await song.load(await file.arrayBuffer())
    peaks = computePeaks(buffer.getChannelData(0), buffer.duration * 1000)
    songName = file.name
    songHeard = true // the playhead stays where it was, as on firmware 4
    say(`${file.name}: ${clock(buffer.duration * 1000)}. Play it with ▷; add markers with m.`, 'ok')
  } catch {
    say(`Couldn’t read ${file.name} as audio. Try an MP3, WAV, OGG or M4A file.`, 'err')
  }
  render()
}

function exportFile(): void {
  const name = $<HTMLInputElement>('pl4Name').value.trim()
  const text = exportPlaylist({
    name,
    items: clips().map((c) => ({ ...c, name: nameOf(c.id) })),
    markers,
    audio: peaks && songName ? { fileName: songName, peaks } : null,
  })
  void download(exportFileName(name), text, 'application/json').then((where) =>
    say(where ? `Saved to ${where}.` : 'Exported.', 'ok')
  )
}

async function importFile(file: File): Promise<void> {
  let f
  try {
    f = importPlaylist(await file.text())
  } catch (e) {
    say((e as Error).message, 'err')
    return
  }
  // Match each entry to a pattern here: the same id, else the same name (ids differ between Pixelblazes and the
  // emulator).
  const pats = patternsNow()
  const byName = new Map(pats.map((p) => [p.name.toLowerCase(), p.id]))
  const ids = new Set(pats.map((p) => p.id))
  const missing: string[] = []
  const next: Clip[] = []
  for (const it of f.items) {
    const id = ids.has(it.id) ? it.id : it.name ? byName.get(it.name.toLowerCase()) : undefined
    if (id) next.push({ id, ms: Math.max(minMs(), it.ms) })
    // On a Pixelblaze an entry whose pattern isn't there stays, shown as "Unknown", as firmware 4 imports it; the
    // emulator can only hold patterns it has.
    else if (onDevice() && it.id) next.push({ id: it.id, ms: Math.max(minMs(), it.ms) })
    else missing.push(it.name ?? it.id)
  }
  const cut = next.length > limit() ? next.length - limit() : 0
  if (cut) next.length = limit()
  markers = f.markers
  saveMarkers()
  if (f.name) {
    $<HTMLInputElement>('pl4Name').value = f.name
    storeJson(nameKey(), f.name)
  }
  if (f.audio) {
    song.forget()
    peaks = f.audio.peaks
    songName = f.audio.fileName
    songHeard = false
  }
  selected = new Set()
  anchor = null
  const notes = [
    missing.length
      ? `${missing.length} ${missing.length === 1 ? 'entry' : 'entries'} left out (no pattern here called ${missing
          .slice(0, 3)
          .map((n) => `"${n}"`)
          .join(', ')}${missing.length > 3 ? '…' : ''})`
      : '',
    cut ? `${cut} past the ${limit()}-entry limit left out` : '',
  ].filter(Boolean)
  commit(
    next,
    `Imported ${next.length} ${next.length === 1 ? 'entry' : 'entries'}${notes.length ? '; ' + notes.join('; ') : ''}.`
  )
}

export function setupPlaylistTab(): void {
  $<HTMLInputElement>('pl4Zoom').value = String(zoom)
  $('pl4Import').addEventListener('click', () => $<HTMLInputElement>('pl4ImportFile').click())
  $<HTMLInputElement>('pl4ImportFile').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const f = input.files?.[0]
    input.value = ''
    if (f) void importFile(f)
  })
  $('pl4Export').addEventListener('click', exportFile)
  $<HTMLInputElement>('pl4Name').addEventListener('input', (e) =>
    storeJson(nameKey(), (e.target as HTMLInputElement).value)
  )
  $('pl4OpenAudio').addEventListener('click', () => $<HTMLInputElement>('pl4AudioFile').click())
  $<HTMLInputElement>('pl4AudioFile').addEventListener('change', (e) => {
    const input = e.target as HTMLInputElement
    const f = input.files?.[0]
    input.value = ''
    if (f) void openSong(f)
  })
  $('pl4Play').addEventListener('click', togglePlay)
  $('pl4AddMarker').addEventListener('click', () => addMarker())
  $<HTMLInputElement>('pl4Duration').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value)
    defaultMs = Math.max(minMs(), Math.round(1000 * (v || 0)))
    if (selected.size) applyDuration()
    else renderBars()
  })
  $('pl4Apply').addEventListener('click', applyDuration)
  $('pl4Fit').addEventListener('click', () => {
    const next = fitToMarkers(clips(), selected, markers)
    commit(next, 'The selected entries now end at the next marker.')
  })
  $<HTMLInputElement>('pl4Zoom').addEventListener('input', (e) => {
    // Keep the playhead where it is on screen.
    const x = xOf(currentHead()) - timeline.scrollLeft
    setZoom(Number((e.target as HTMLInputElement).value))
    timeline.scrollLeft = Math.max(0, xOf(currentHead()) - x)
  })
  new ResizeObserver(() => {
    waveSig = ''
    if (rt.currentTab === 'playlist') {
      layoutWidth()
      drawWave()
    }
  }).observe(timeline)

  onTargetChange(() => {
    if (song.playing) song.pause()
    draft = null
    dragging = null
    selected = new Set()
    anchor = null
    listSig = ''
    say('')
    render()
  })
  // The Pixelblaze's playlist and pattern list as they arrive or change.
  devicePlaylistHooks.push(() => {
    if (onDevice() && !dragging) render()
  })
  deviceListHooks.push(() => {
    if (onDevice()) render()
  })
  // Only the Pixelblaze playlist code's errors (a failed save, say); its other messages belong to the Patterns tab.
  devicePlaylistMessages.push((text, kind) => {
    if (onDevice() && text && kind === 'err' && rt.currentTab === 'playlist') say(text, kind)
  })
  requestAnimationFrame(tick)
}
