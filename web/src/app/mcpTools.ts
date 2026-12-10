// Desktop app: the AI connector's tools. Python's MCP server (src/pbmapper/mcp.py) hands each tool call to
// window.pbMcp.call(id, name, args); the answer goes back through api().mcp_result(id, json). Answers are
// {text}, {data}, {image, text} or {error}. The tool list and descriptions live in mcp_tools.py.
//
// Safety: tools that change the Pixelblaze ask the user in the window first (askUser below; the user can
// turn that off in Settings > AI connector); deleting a
// pattern the AI didn't add asks too. A map change by the AI can be undone from the Mapper. There is deliberately no tool for WiFi or device settings.

import { api, message } from './bridge.ts'
import { connection, deviceKey } from './connection.ts'
import { syncControlInputs, controlKey } from './controls.ts'
import { copyText } from './desktop.ts'
import { reloadDevicePlaylist } from './devicePlaylist.ts'
import { $, el } from './dom.ts'
import { code, runEditor, setStatus, updateEditTitle, loadIntoEditor } from './editTab.ts'
import { previewSource, liveFrame, reloadLiveMap, setSource } from './liveView.ts'
import { setTarget } from './target.ts'
import { type PaneTab, devicePreviewCanvas } from './devicePreviews.ts'
import { MAP_EXAMPLES, mapText, refreshMapGutter, saveMap, setMapStatus } from './mapperTab.ts'
import { kindsOf, libraryTags, renderPatternList, tagText } from './patternsTab.ts'
import { renderAll } from './render.ts'
import { activate, applyMapText, emu, rt } from './runtime.ts'
import { type SavedPattern, patternById, save, state, uid } from './state.ts'
import { type Tab, TABS, showTab } from './tabs.ts'
import { queuePreview } from './thumbs.ts'
import { PixelblazeEmulator } from '../engine/index.ts'

type Args = Record<string, unknown>
type Answer = { text?: string; data?: unknown; image?: string; error?: string }

declare global {
  interface Window {
    pbMcp?: { call(id: string, name: string, args: Args): void }
  }
}

class ToolError extends Error {}
const fail = (msg: string): never => {
  throw new ToolError(msg)
}

const str = (a: Args, k: string, required = false): string => {
  const v = a[k]
  if (v === undefined || v === null || v === '') return required ? fail(`${k} is required.`) : ''
  if (typeof v !== 'string') fail(`${k} must be text.`)
  return v as string
}

const isAiAdded = (p: SavedPattern): boolean => p.origin === 'ai'

function patternInfo(p: SavedPattern): Record<string, unknown> {
  const tags: string[] = []
  for (const t of libraryTags) {
    const x = t(p)
    if (x) tags.push(tagText(x))
  }
  return {
    id: p.id,
    name: p.name,
    kinds: kindsOf(p.source),
    tags,
    playing: p.id === state.activeId && !rt.editorLive,
  }
}

function findPattern(a: Args): SavedPattern {
  const id = str(a, 'id', true)
  return patternById(id) ?? fail(`There is no library pattern with id ${id}; list_patterns shows the ids.`)
}

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()))

// -- asking the user (for tools that change the Pixelblaze) ----------------------------------------------
const allowedForSession = new Set<string>()
let asking: Promise<unknown> = Promise.resolve()

/** Show a question over the window; resolves true when the user allows it. One at a time. ``always``: WiFi and
 * system settings, which ask every time (no "don't ask" switch, no "until the app closes"); ``extra`` goes in the
 * box (the WiFi password field, which the user fills in: the AI never sees the password). */
function askUser(
  kind: string,
  title: string,
  detail: string,
  opts: { always?: boolean; extra?: HTMLElement } = {}
): Promise<boolean> {
  // The Settings switch covers changes on the Pixelblaze; deleting the user's own library patterns always asks.
  const device = !kind.startsWith('delete:')
  if (!opts.always && ((device && state.settings.aiAskFirst === false) || allowedForSession.has(kind)))
    return Promise.resolve(true)
  const run = asking.then(
    () =>
      new Promise<boolean>((resolve) => {
        if (!opts.always && allowedForSession.has(kind)) return resolve(true)
        const remember = el('input', { type: 'checkbox' })
        const allow = el('button', { cls: 'btn primary', type: 'button', textContent: 'Allow' })
        const deny = el('button', { cls: 'btn', type: 'button', textContent: 'Don’t allow' })
        const box = el(
          'div',
          { cls: 'aiask' },
          el(
            'div',
            { cls: 'card' },
            el('div', { cls: 'small muted', textContent: 'AI connector' }),
            el('h3', { textContent: title }),
            el('p', { textContent: detail }),
            ...(opts.extra ? [opts.extra] : []),
            opts.always
              ? el('div', { cls: 'small muted', textContent: 'The AI connector asks for this every time.' })
              : el('label', { cls: 'small' }, remember, ' Allow this kind of request until the app closes'),
            el('div', { cls: 'toolbar' }, allow, deny)
          )
        )
        const done = (ok: boolean) => {
          if (ok && remember.checked) allowedForSession.add(kind)
          box.remove()
          resolve(ok)
        }
        allow.addEventListener('click', () => done(true))
        deny.addEventListener('click', () => done(false))
        document.body.append(box)
        deny.focus()
      })
  )
  asking = run.catch(() => undefined)
  return run
}

async function mustAllow(
  kind: string,
  title: string,
  detail: string,
  opts: { always?: boolean; extra?: HTMLElement } = {}
): Promise<void> {
  if (!(await askUser(kind, title, detail, opts))) fail('The user did not allow this. Don’t retry it unless they ask.')
}

/** The connected Pixelblaze; ``basic``: firmware 2.x is enough (patterns, compiling, saving, maps); otherwise it
 * needs 3.5+ (its playlist). */
function device(basic = false): NonNullable<ReturnType<typeof connection.device>> {
  const dev = connection.device()
  if (!dev) fail('No Pixelblaze is connected. Use connect_device with its IP address.')
  if (!dev!.supported && !(basic && connection.usable()))
    fail(`${dev!.name} runs firmware ${dev!.firmware}; this needs firmware 3.5 or newer.`)
  return dev!
}

// -- undo for the AI's map changes -------------------------------------------------------------------------
let mapBefore: { text: string; mode: 'contain' | 'fill' } | null = null

function offerMapUndo(): void {
  const st = $('mapStatus')
  const undo = el('button', { cls: 'btn xs', type: 'button', textContent: 'Undo' })
  undo.title = 'Put back the map from before the AI changed it'
  undo.addEventListener('click', () => {
    if (!mapBefore) return
    setMapMode(mapBefore.mode)
    mapText.value = mapBefore.text
    mapBefore = null
    refreshMapGutter()
    saveMap()
    setMapStatus(true, 'Put the previous map back.')
  })
  st.append(' ', undo)
}

function setMapMode(fit: 'contain' | 'fill'): void {
  const sel = $<HTMLSelectElement>('mapMode')
  if (sel.value !== fit) {
    sel.value = fit
    sel.dispatchEvent(new Event('change'))
  }
}

// -- the editor draft (try_pattern) ---------------------------------------------------------------------------
let lastDraft: string | null = null

// -- the tools ----------------------------------------------------------------------------------------------
const tools: Record<string, (a: Args) => Answer | Promise<Answer>> = {
  get_status() {
    const dev = connection.device()
    const active = patternById(state.activeId)
    const saved = state.controls[controlKey()] ?? {}
    return {
      data: {
        tab: rt.currentTab,
        playing: rt.editorLive
          ? { what: 'the Edit tab’s code (not saved)', name: rt.liveName }
          : active
            ? { what: 'library pattern', id: active.id, name: active.name }
            : null,
        patternError: rt.runtimeError,
        controls: emu.controls.map((c) => ({ name: c.name, kind: c.kind, label: c.label, value: saved[c.name] })),
        pixelCount: state.settings.pixelCount,
        map: rt.map
          ? { points: rt.map.length, dims: emu.mapDims, fit: state.mapMode, unsavedEdits: rt.mapDirty }
          : null,
        previewSource: previewSource(),
        frameRate: $('navStats').textContent?.replace(/[^\d.]/g, '') || null,
        libraryPatterns: state.patterns.length,
        editorHasUnsavedChanges: rt.editDirty && code.value !== lastDraft,
        pixelblaze: dev
          ? {
              name: dev.name,
              address: dev.address,
              firmware: dev.firmware,
              supported: dev.supported,
              pixelCount: dev.pixelCount,
              playing: dev.activeProgramName,
              mapFit: dev.mapFit,
            }
          : connection.error()
            ? { error: connection.error() }
            : null,
      },
    }
  },

  list_patterns(a) {
    const filter = str(a, 'filter') || 'all'
    const search = str(a, 'search').toLowerCase()
    const out = state.patterns.filter((p) => {
      if (search && !p.name.toLowerCase().includes(search)) return false
      if (filter === 'all') return true
      return kindsOf(p.source).includes(filter as never)
    })
    return { data: out.map(patternInfo) }
  },

  get_pattern(a) {
    const p = findPattern(a)
    return { data: { ...patternInfo(p), source: p.source } }
  },

  get_map() {
    return {
      data: {
        source: state.mapText,
        editorHasUnsavedChanges: rt.mapDirty,
        points: rt.map?.length ?? 0,
        dims: rt.map ? emu.mapDims : 1,
        fit: state.mapMode,
        pixelCount: state.settings.pixelCount,
      },
    }
  },

  list_sample_maps() {
    const picker = $<HTMLSelectElement>('mapExample')
    return {
      data: [...picker.options].map((o) => ({
        key: o.value,
        name: o.textContent,
        group: o.parentElement instanceof HTMLOptGroupElement ? o.parentElement.label : 'Pixelblaze examples',
      })),
    }
  },

  async capture_preview() {
    if (!['patterns', 'edit', 'mapper'].includes(rt.currentTab)) showTab('patterns')
    await nextFrame()
    await nextFrame()
    const tab = rt.currentTab as PaneTab
    const device = previewSource() === 'pixelblaze' ? devicePreviewCanvas(tab) : null
    const id =
      rt.currentTab === 'mapper'
        ? 'mapView'
        : rt.currentTab === 'edit'
          ? $('editMapBox').hidden
            ? 'editView'
            : 'editMapView'
          : $('patMapBox').hidden
            ? 'patView'
            : 'patMapView'
    const src = device ?? $<HTMLCanvasElement>(id)
    if (!src.width || !src.height) fail('The preview is not visible right now.')
    const scale = Math.min(1, 900 / Math.max(src.width, src.height))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(src.width * scale))
    c.height = Math.max(1, Math.round(src.height * scale))
    const g = c.getContext('2d')!
    g.fillStyle = '#000'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(src, 0, 0, c.width, c.height)
    const live = !!device
    const what = live
      ? `The Pixelblaze's live LEDs (${connection.device()?.name ?? ''})`
      : `The emulator playing ${rt.liveName || 'nothing'}`
    return {
      image: c.toDataURL('image/png').split(',')[1],
      text: `${what}, ${src.closest('.square') ? 'on the map' : 'as a strip'} (${rt.currentTab} tab, ${live ? 'Pixelblaze' : 'Emulator'} preview).`,
    }
  },

  get_pixel_colors(a) {
    const limit = Math.max(1, Math.min(10000, Number(a.limit) || 10000))
    const live = previewSource() === 'pixelblaze' ? liveFrame() : null
    const colors = live ? live.colors : emu.colors
    const n = Math.min(limit, Math.floor(colors.length / 3))
    const out: number[][] = []
    for (let i = 0; i < n; i++)
      out.push([0, 1, 2].map((k) => Math.round(Math.max(0, Math.min(1, colors[i * 3 + k])) * 255)))
    return {
      text: live ? 'The Pixelblaze’s live LED colours.' : 'The emulator’s pattern output, before the brightness limit.',
      data: out,
    }
  },

  async check_pattern(a) {
    const source = str(a, 'source', true)
    const seconds = Math.max(0.1, Math.min(60, Number(a.seconds) || 3))
    const scratch = new PixelblazeEmulator()
    scratch.setPixelCount(state.settings.pixelCount)
    scratch.setMapMode(state.mapMode)
    scratch.setMap(rt.map)
    const report: Record<string, unknown> = { kinds: kindsOf(source) }
    try {
      scratch.load(source)
    } catch (e) {
      const err = e as Error & { line?: number }
      return { data: { ok: false, error: err.message, line: err.line ?? null } }
    }
    report.controls = scratch.controls.map((c) => c.name)
    let sum = 0
    let lit = 0
    let frames = 0
    const steps = Math.round((seconds * 1000) / 33)
    try {
      for (let i = 0; i < steps; i++) {
        const c = scratch.renderFrame(33)
        frames++
        if (i === steps - 1) {
          for (let k = 0; k < c.length; k += 3) {
            const v = Math.max(c[k], c[k + 1], c[k + 2])
            sum += v
            if (v > 0.02) lit++
          }
        }
      }
    } catch (e) {
      return { data: { ok: false, error: `Runtime error after ${frames} frames: ${message(e)}`, ...report } }
    }
    const n = state.settings.pixelCount
    report.ok = true
    report.ranSeconds = seconds
    report.lastFrame = { pixels: n, lit, meanBrightness: Math.round((sum / Math.max(1, n)) * 1000) / 1000 }
    if (connection.usable()) {
      try {
        const bytes = await connection.compile(source)
        report.pixelblazeCompiler = `ok (${bytes.length} bytes of bytecode)`
      } catch (e) {
        report.ok = false
        report.pixelblazeCompiler = message(e)
      }
    } else report.pixelblazeCompiler = 'not checked (no Pixelblaze connected)'
    return { data: report }
  },

  try_pattern(a) {
    const source = str(a, 'source', true)
    const name = str(a, 'name') || 'AI draft'
    if (rt.editDirty && code.value !== lastDraft)
      fail('The user has unsaved changes in the Edit tab; ask them to save or discard them first.')
    try {
      const scratch = new PixelblazeEmulator()
      scratch.setPixelCount(4)
      scratch.load(source)
    } catch (e) {
      const err = e as Error & { line?: number }
      return { error: `It doesn't compile${err.line ? ` (line ${err.line})` : ''}: ${err.message}` }
    }
    rt.editingId = null
    lastDraft = source
    code.value = source
    $<HTMLInputElement>('patternName').value = name
    rt.editDirty = true
    updateEditTitle()
    runEditor()
    setStatus(true, 'Playing code from the AI connector (not saved).')
    return { text: `Playing "${name}" in the emulator (Edit tab, not saved).` }
  },

  play_pattern(a) {
    const p = findPattern(a)
    activate(p.id)
    return { text: rt.runtimeError ? `Playing "${p.name}", but: ${rt.runtimeError}` : `Playing "${p.name}".` }
  },

  save_pattern(a) {
    const source = str(a, 'source', true)
    let name = str(a, 'name')
    const id = str(a, 'id')
    try {
      const scratch = new PixelblazeEmulator()
      scratch.setPixelCount(4)
      scratch.load(source)
    } catch (e) {
      const err = e as Error & { line?: number }
      return { error: `Not saved: it doesn't compile${err.line ? ` (line ${err.line})` : ''}: ${err.message}` }
    }
    let p: SavedPattern
    if (id) {
      p = findPattern(a)
      p.source = source
      if (name) p.name = name
    } else {
      name ||= 'AI pattern'
      p = { id: uid(), name, source, origin: 'ai' }
      state.patterns.unshift(p)
    }
    p.previewKey = undefined
    queuePreview(p.id)
    save()
    if (code.value === source || rt.editingId === p.id) {
      lastDraft = null
      loadIntoEditor(p)
    }
    activate(p.id)
    renderPatternList()
    return { data: { saved: true, ...patternInfo(p) } }
  },

  async delete_pattern(a) {
    const p = findPattern(a)
    if (!isAiAdded(p))
      await mustAllow(
        `delete:${p.id}`,
        `Delete "${p.name}" from your library?`,
        'The AI connector wants to delete this pattern. It was not added by the AI.'
      )
    state.patterns = state.patterns.filter((x) => x.id !== p.id)
    state.playlist = state.playlist.filter((x) => x.id !== p.id)
    if (state.activeId === p.id) state.activeId = null
    save()
    renderAll()
    return { text: `Deleted "${p.name}".` }
  },

  set_control(a) {
    const name = str(a, 'name', true)
    const values = Array.isArray(a.values) ? a.values.map(Number) : fail('values must be a list of numbers.')
    if (!emu.controls.some((c) => c.name === name))
      fail(
        `The playing pattern has no control ${name}. It has: ${emu.controls.map((c) => c.name).join(', ') || 'none'}.`
      )
    emu.callControl(name, ...values)
    const key = controlKey()
    ;(state.controls[key] ??= {})[name] = values
    save()
    syncControlInputs(name, values)
    return { text: `Set ${name} to ${values.join(', ')}.` }
  },

  set_map(a) {
    const sample = str(a, 'sample')
    let source = str(a, 'source')
    if (sample) source = MAP_EXAMPLES[sample] ?? fail(`No sample map ${sample}; list_sample_maps shows the keys.`)
    const fit = str(a, 'fit')
    if (!source && !fit) fail('Give a source, a sample or a fit.')
    if (fit && fit !== 'fill' && fit !== 'contain') fail('fit is fill or contain.')
    if (source) {
      const err = applyMapText(source)
      if (err) {
        applyMapText(state.mapText) // keep showing the saved map
        return { error: `Map not set: ${err}` }
      }
    }
    mapBefore ??= { text: state.mapText, mode: state.mapMode }
    if (fit) setMapMode(fit as 'fill' | 'contain')
    if (source) {
      mapText.value = source
      refreshMapGutter()
    }
    saveMap()
    setMapStatus(true, 'The AI connector changed the map.')
    offerMapUndo()
    return { text: `Map set: ${rt.map?.length ?? 0} points, ${emu.mapDims}D, ${state.mapMode}.` }
  },

  set_pixel_count(a) {
    const n = Math.floor(Number(a.count))
    if (!(n >= 1 && n <= 10000)) fail('count is 1 to 10000.')
    const e = $<HTMLInputElement>('setPixels')
    e.value = String(n)
    e.dispatchEvent(new Event('change'))
    return { text: `The emulator now runs ${state.settings.pixelCount} pixels.` }
  },

  set_preview_source(a) {
    const s = str(a, 'source', true)
    if (s !== 'emulator' && s !== 'pixelblaze') fail('source is emulator or pixelblaze.')
    if (s === 'pixelblaze' && !connection.usable()) fail('No usable Pixelblaze is connected.')
    setSource(s as 'emulator' | 'pixelblaze')
    if (s === 'pixelblaze') setTarget('pixelblaze') // its live view runs only while it is picked
    return {
      text: `capture_preview and get_pixel_colors now look at the ${s === 'pixelblaze' ? 'Pixelblaze preview (its live LEDs); the app now works on the Pixelblaze' : 'Emulator preview'}.`,
    }
  },

  show_tab(a) {
    const t = str(a, 'tab', true) as Tab
    if (!TABS.includes(t)) fail(`tab is one of ${TABS.join(', ')}.`)
    showTab(t)
    return { text: `Showing the ${t} tab.` }
  },

  async connect_device(a) {
    const address = str(a, 'address', true).trim()
    if (!/^[\w.:-]+$/.test(address)) fail('That doesn’t look like an IP address or host name.')
    const dev = await connection.connect(address)
    if (!dev) fail(`Couldn’t connect to ${address}: ${connection.connectError() || 'no answer'}`)
    if (connection.usable()) setTarget('pixelblaze') // the app now works on it, as picking it in the menu does
    return {
      data: { name: dev!.name, address: dev!.address, pixelCount: dev!.pixelCount, playing: dev!.activeProgramName },
    }
  },

  async list_device_patterns() {
    const dev = device(true)
    return { data: await api().device_patterns(dev.address) }
  },

  async play_on_device(a) {
    const devId = str(a, 'device_pattern_id')
    const dev = device(true) // firmware 2.x too: its own compiler
    if (devId) {
      const list = await api().device_patterns(dev.address)
      const target = list.find((x) => x.id === devId) ?? fail(`${dev.name} has no pattern ${devId}.`)
      await mustAllow(
        'device-play',
        `Play "${target!.name}" on ${dev.name}?`,
        'The AI connector wants to switch the pattern your Pixelblaze is playing.'
      )
      await api().device_play(dev.address, devId)
      await connection.refresh()
      return { text: `${dev.name} is playing "${target!.name}".` }
    }
    const p = findPattern(a)
    await mustAllow(
      'device-play',
      `Play "${p.name}" on ${dev.name}?`,
      'The AI connector wants to play this library pattern on your Pixelblaze (not saved there).'
    )
    const bytecode = await connection.compile(p.source)
    await api().device_run(dev.address, bytecode, p.name)
    await connection.refresh()
    return { text: `${dev.name} is playing "${p.name}" (not saved there).` }
  },

  async save_to_device(a) {
    const dev = device(true)
    const p = findPattern(a)
    const key = deviceKey(dev)
    const list = await api().device_patterns(dev.address)
    const existing = p.devices?.[key]
    const replace = existing && list.some((x) => x.id === existing) ? existing : null
    await mustAllow(
      'device-save',
      `${replace ? 'Update' : 'Save'} "${p.name}" on ${dev.name}?`,
      `The AI connector wants to ${replace ? 'replace its copy among' : 'add it to'} your Pixelblaze’s saved patterns.`
    )
    const bytecode = await connection.compile(p.source)
    const pid = await api().device_save_pattern(dev.address, p.name, p.source, bytecode, p.preview ?? '', replace)
    p.devices = { ...(p.devices ?? {}), [key]: pid }
    save()
    renderPatternList()
    return { text: `${replace ? 'Updated' : 'Saved'} "${p.name}" on ${dev.name}.` }
  },

  async get_device_playlist() {
    const dev = device(true)
    const [pl, list] = await Promise.all([api().device_playlist(dev.address), api().device_patterns(dev.address)])
    const names = new Map(list.map((x) => [x.id, x.name]))
    return {
      data: {
        entries: pl.items.map((x) => ({
          device_pattern_id: x.id,
          name: names.get(x.id) ?? '(missing from the Pixelblaze)',
          seconds: x.ms / 1000,
        })),
        current: pl.items.length ? pl.position : null,
        sequencer: ['off', 'shuffle all', 'playlist'][pl.mode] ?? String(pl.mode),
        playing_playlist: pl.mode === 2 && pl.running,
        ...(pl.noPlaylist
          ? { note: `Firmware ${dev.firmware} has no playlist; its sequencer only shuffles all.` }
          : {}),
      },
    }
  },

  async set_device_playlist(a) {
    const dev = device()
    const raw = Array.isArray(a.entries) ? (a.entries as Record<string, unknown>[]) : fail('entries must be a list.')
    const list = await api().device_patterns(dev.address)
    const names = new Map(list.map((x) => [x.id, x.name]))
    const items = raw!.map((e, k) => {
      const id = typeof e.device_pattern_id === 'string' ? e.device_pattern_id : ''
      if (!names.has(id)) fail(`Entry ${k + 1}: ${dev.name} has no pattern ${id}; list_device_patterns shows the ids.`)
      const s = Number(e.seconds)
      if (!(s >= 1 && s <= 86400)) fail(`Entry ${k + 1}: seconds must be 1 to 86400.`)
      return { id, ms: Math.round(s * 1000) }
    })
    const play = typeof a.play === 'boolean' ? a.play : undefined
    const what = items.length
      ? `${items.length} pattern${items.length === 1 ? '' : 's'}: ${items
          .slice(0, 6)
          .map((x) => names.get(x.id))
          .join(', ')}${items.length > 6 ? '…' : ''}`
      : 'an empty list'
    await mustAllow(
      'device-playlist',
      `Change ${dev.name}'s playlist?`,
      `The AI connector wants to replace your Pixelblaze’s playlist with ${what}.` +
        (play === true ? ' It will start playing it.' : play === false ? ' Its sequencer will stop.' : '')
    )
    await api().device_set_playlist(dev.address, items, null)
    if (play !== undefined)
      await api().device_set_settings(
        dev.address,
        play ? { sequencerMode: 2, runSequencer: true } : { runSequencer: false }
      )
    await connection.refresh()
    await reloadDevicePlaylist()
    return {
      text: `${dev.name}'s playlist has ${what}${play === true ? ', playing' : play === false ? ', stopped' : ''}.`,
    }
  },

  async send_map_to_device(a) {
    const dev = device(true)
    const points = rt.map
    if (!points?.length) fail('The app has no map to send.')
    const fix = a.set_pixel_count === true
    if (points!.length !== dev.pixelCount && !fix)
      fail(
        `The map has ${points!.length} points but ${dev.name} is set to ${dev.pixelCount} pixels, and a Pixelblaze ignores a map that doesn't match. Call again with set_pixel_count true to set it to ${points!.length}.`
      )
    await mustAllow(
      'device-map',
      `Replace ${dev.name}'s map?`,
      `The AI connector wants to send this app's ${points!.length}-point map to your Pixelblaze` +
        (fix && points!.length !== dev.pixelCount ? ` and set it to ${points!.length} pixels.` : '.') +
        ' Its current map will be replaced.'
    )
    if (fix && points!.length !== dev.pixelCount) await api().device_set_pixels(dev.address, points!.length)
    const n = await api().device_send_map(dev.address, points!, state.mapMode, state.mapText)
    await connection.refresh()
    reloadLiveMap()
    return { text: `${dev.name} now has this ${n}-point map (${state.mapMode}).` }
  },

  // -- the Pixelblaze's own settings, WiFi and firmware (always asked, every time) ------------------------
  async get_device_settings() {
    const dev = connectedAny()
    const res = await api().device_settings(dev.address)
    return { data: { settings: res.values, changeable: res.writable, needRestart: res.needsRestart } }
  },

  async set_device_settings(a) {
    const dev = connectedAny()
    const values = a.values
    if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length)
      fail('values must be an object of settings to change, e.g. {"brightness": 0.5}.')
    const list = Object.entries(values as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
      .join(', ')
    await mustAllow(
      'system:settings',
      `Change ${dev.name}'s settings?`,
      `The AI connector wants to change these settings on your Pixelblaze: ${list}. They are saved on it.`,
      { always: true }
    )
    const sent = await api().device_set_settings(dev.address, values as Record<string, unknown>)
    await connection.refresh()
    return { text: `Changed ${sent.join(', ')} on ${dev.name}.` }
  },

  async set_device_wifi(a) {
    const dev = connectedAny()
    const mode = str(a, 'mode', true).toUpperCase() as 'CLIENT' | 'AP' | 'SETUP'
    if (mode !== 'CLIENT' && mode !== 'AP' && mode !== 'SETUP') fail('mode must be CLIENT, AP or SETUP.')
    const ssid = mode === 'SETUP' ? '' : str(a, 'ssid', true)
    const pass = el('input', { type: 'password', autocomplete: 'new-password' })
    const saved = mode === 'CLIENT' ? await api().wifi_saved(ssid) : { available: false, saved: false }
    pass.placeholder = saved.saved ? 'Saved on this PC (or type it)' : 'Password (8 or more characters)'
    const what =
      mode === 'CLIENT'
        ? `join the WiFi network "${ssid}"`
        : mode === 'AP'
          ? `make its own WiFi network "${ssid}" (access point)`
          : 'forget its WiFi and restart in setup mode'
    const extra =
      mode === 'SETUP'
        ? undefined
        : el('label', { cls: 'small' }, 'Password, typed by you (the AI never sees it): ', pass)
    await mustAllow(
      'system:wifi',
      `Switch ${dev.name}'s WiFi?`,
      `The AI connector wants ${dev.name} to ${what}. It leaves this network at once; if it can't join, hold its button a few seconds for setup mode.`,
      { always: true, extra }
    )
    await api().device_wifi(dev.address, mode, ssid, pass.value, false, mode === 'CLIENT' && !pass.value && saved.saved)
    pass.value = ''
    connection.disconnect()
    return { text: `${dev.name} is switching its WiFi (${what}) and has left this network.` }
  },

  async device_firmware(a) {
    const dev = connectedAny()
    const action = str(a, 'action', true) as 'check' | 'update'
    if (action !== 'check' && action !== 'update') fail('action must be check or update.')
    if (action === 'update')
      await mustAllow(
        'system:firmware',
        `Update ${dev.name}'s firmware?`,
        `The AI connector wants ${dev.name} to download and install its new firmware, then restart. Its LEDs stop for a minute or two.`,
        { always: true }
      )
    let st = await api().device_upgrade(dev.address, action)
    for (let i = 0; i < 20 && st.code === 1; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      st = await api().device_upgrade(dev.address, 'state')
    }
    const words: Record<number, string> = {
      1: 'still checking',
      2: 'updating; it restarts by itself when done',
      3: 'the update failed',
      4: 'up to date',
      5: 'an update is available',
      6: 'updated, restarting',
      7: 'updating; it restarts by itself when done',
    }
    return { text: `${dev.name} (firmware ${dev.firmware}): ${words[st.code] ?? 'no answer from its updater'}.` }
  },
}

/** The connected Pixelblaze, any firmware (settings, WiFi and firmware work on older ones too). */
function connectedAny(): NonNullable<ReturnType<typeof connection.device>> {
  const dev = connection.device()
  if (!dev) fail('No Pixelblaze is connected. Use connect_device with its IP address.')
  return dev!
}

async function run(name: string, args: Args): Promise<Answer> {
  const tool = tools[name]
  if (!tool) return { error: `This app version has no tool ${name}.` }
  try {
    return await tool(args ?? {})
  } catch (e) {
    return { error: e instanceof ToolError ? e.message : `Failed: ${message(e)}` }
  }
}

// -- Settings > AI connector ----------------------------------------------------------------------------------
interface McpStatus {
  enabled: boolean
  running: boolean
  port: number
  url: string
  token: string
  error: string
  configFile: string
}

function setupMcpSettings(): void {
  $('aiBox').hidden = false
  const on = $<HTMLInputElement>('aiOn')
  let st: McpStatus | null = null
  let showToken = false
  const say = (text: string) => {
    const e = $('aiMsg')
    e.textContent = text
    window.setTimeout(() => {
      if (e.textContent === text) e.textContent = ''
    }, 4000)
  }
  const show = (s: McpStatus) => {
    st = s
    on.checked = s.enabled
    $('aiDetails').hidden = !s.enabled
    $('aiUrl').textContent = s.url
    $('aiToken').textContent = showToken ? s.token : '•'.repeat(16)
    $('aiShowToken').textContent = showToken ? 'Hide' : 'Show'
    const state = $('aiState')
    state.className = 'small ' + (s.error ? 'err' : s.running ? 'ok' : 'muted')
    state.textContent = s.error
      ? s.error
      : s.running
        ? 'On: AI tools set up with the token below can work this window.'
        : 'Off.'
  }
  const refresh = () =>
    api()
      .mcp_status()
      .then(show)
      .catch((e: unknown) => say(message(e)))
  on.addEventListener('change', () => {
    api()
      .mcp_set_enabled(on.checked)
      .then(show)
      .catch((e: unknown) => say(message(e)))
  })
  const ask = $<HTMLInputElement>('aiAskFirst')
  ask.checked = state.settings.aiAskFirst !== false
  ask.addEventListener('change', () => {
    state.settings.aiAskFirst = ask.checked
    save()
  })
  $('aiShowToken').addEventListener('click', () => {
    showToken = !showToken
    if (st) show(st)
  })
  const copy = async (text: string, what: string) => say((await copyText(text)) ? `Copied ${what}.` : 'Couldn’t copy.')
  $('aiCopyClaude').addEventListener('click', () => {
    if (!st) return
    void copy(
      `claude mcp add --transport http pixelblaze-emulator-mapper ${st.url} --header "Authorization: Bearer ${st.token}"`,
      'the Claude Code command (run it in a terminal)'
    )
  })
  $('aiCopyJson').addEventListener('click', () => {
    if (!st) return
    const cfg = {
      mcpServers: { 'pixelblaze-emulator-mapper': { url: st.url, headers: { Authorization: `Bearer ${st.token}` } } },
    }
    void copy(JSON.stringify(cfg, null, 2), 'the JSON settings')
  })
  $('aiNewToken').addEventListener('click', () => {
    api()
      .mcp_new_token()
      .then((s) => {
        show(s)
        say('New token made. AI tools set up with the old one need the new one.')
      })
      .catch((e: unknown) => say(message(e)))
  })
  void refresh()
}

export function setupMcpTools(): void {
  setupMcpSettings()
  window.pbMcp = {
    call(id, name, args) {
      void run(name, args).then((out) => {
        let text: string
        try {
          text = JSON.stringify(out)
        } catch (e) {
          text = JSON.stringify({ error: `Couldn't send the answer: ${message(e)}` })
        }
        void api().mcp_result(id, text)
      })
    },
  }
}
