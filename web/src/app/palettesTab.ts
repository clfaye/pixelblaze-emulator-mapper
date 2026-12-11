// The Palettes tab, laid out like firmware 4's: Add palette, Import SVG gradient (or drop one), the palette cycle
// interval and blend, the built-in palettes with a switch each, then the user's palettes (drag to reorder, edit,
// delete), and a gradient editor for a palette's colour stops.
//
// It follows the header's target (target.ts): on the Emulator the list is the library's (state.palettes) and the
// emulator's palette override uses it (paletteSet in engine/palettes.ts); on a Pixelblaze with firmware 4 it is the
// device's own list (read and written whole, as its page does: device/palettes.py) and its paletteTimer and
// paletteBlendMs settings. The header's Palette menus list the enabled palettes of the target (paletteMenu()).

import { setPaletteSet } from '../engine/palettes.ts'
import { api, isDesktop, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $, el } from './dom.ts'
import {
  BLEND_RANGE,
  type EditorStop,
  type EmuPalettes,
  MAX_STOPS,
  NOT_SVG,
  type PaletteEntry,
  type PaletteList,
  TIMER_RANGE,
  USER_ID_BASE,
  addUserPalette,
  cleanEmuPalettes,
  deleteUserPalette,
  editorProblems,
  editorStops,
  emptyList,
  enabledPalettes,
  fitName,
  gradientCss,
  looksLikeSvg,
  moveUserPalette,
  normalHex,
  paletteEntries,
  parseSvgGradient,
  setBuiltinEnabled,
  stopsOf,
  toPaletteSet,
  updateUserPalette,
} from './paletteList.ts'
import { save, state } from './state.ts'
import { type Target, onTargetChange, target } from './target.ts'
import {
  previewBox,
  previewDraft,
  previewHover,
  previewListed,
  previewPin,
  setupPalettePreview,
} from './palettePreview.ts'

// ── The emulator's palettes ──

const emuPalettes = (): EmuPalettes => (state.palettes = cleanEmuPalettes(state.palettes))

let appliedFrom: unknown = null
/** Give the emulator the library's palettes (again after the library was replaced: restore, reset, file load). */
function applyEmu(force = false): void {
  if (!force && appliedFrom === state.palettes) return
  setPaletteSet(toPaletteSet(emuPalettes()))
  appliedFrom = state.palettes
  if (!force) notify()
}

// ── The Pixelblaze's ──

interface DeviceSide {
  key: string
  address: string
  list: PaletteList | null
  timerS: number | null
  blendMs: number | null
  error: string
  loading: boolean
}
let dev: DeviceSide | null = null

const onPb = (): boolean => target() === 'pixelblaze' && connection.usable()
const deviceFw4 = (): boolean => connection.device()?.level === 'v4'
const deviceKey = (): string => {
  const d = connection.device()
  return d ? `${d.address}|${d.chipId}` : ''
}

async function loadDevice(force = false): Promise<void> {
  const d = connection.device()
  if (!d || !isDesktop() || !deviceFw4()) return
  const key = deviceKey()
  if (!force && dev?.key === key && (dev.list || dev.loading)) return
  dev = { key, address: d.address, list: null, timerS: null, blendMs: null, error: '', loading: true }
  render()
  const me = dev
  try {
    const [list, settings] = await Promise.all([api().device_palettes(d.address), api().device_settings(d.address)])
    if (dev !== me) return
    me.list = list
    const t = settings.values.paletteTimer
    const b = settings.values.paletteBlendMs
    me.timerS = typeof t === 'number' ? t : null
    me.blendMs = typeof b === 'number' ? b : null
  } catch (e) {
    if (dev !== me) return
    me.error = `Couldn’t read the Pixelblaze’s palettes: ${message(e)}`
  }
  me.loading = false
  render()
  notify()
}

// ── What the tab and the header show ──

const listeners = new Set<() => void>()
function notify(): void {
  for (const fn of listeners) fn()
}
/** Called when the palettes of either target change (to refill the header's Palette menus). */
export function onPalettesChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** The palettes a Palette menu offers for a target (default: the picked one): the enabled ones, [id, name]. */
export function paletteMenu(t: Target = target()): [number, string][] {
  if (t === 'pixelblaze') return enabledPalettes(dev?.key === deviceKey() && dev.list ? dev.list : emptyList())
  return enabledPalettes(emuPalettes())
}

/** The list the tab shows, or null while there is none (loading, unreadable, or not firmware 4). */
function shown(): PaletteList | null {
  if (!onPb()) return emuPalettes()
  return dev?.key === deviceKey() ? dev.list : null
}

/** Make a change: to the library (emulator) or sent to the Pixelblaze, whole, as its page does. */
function commit(next: PaletteList): void {
  if (!onPb()) {
    const cur = emuPalettes()
    state.palettes = { ...cur, ...next, timerS: cur.timerS, blendMs: cur.blendMs }
    save()
    applyEmu(true)
    render()
    notify()
    return
  }
  const me = dev
  if (!me?.list) return
  me.list = next
  render()
  notify()
  api()
    .device_set_palettes(me.address, next)
    .then((sent) => {
      if (dev === me) me.list = sent
    })
    .catch((e: unknown) => {
      showMsg(`The Pixelblaze didn’t take the change: ${message(e)}`)
      void loadDevice(true)
    })
}

// ── Cycle interval and blend ──

let timerSend = 0
let blendSend = 0
function setTiming(key: 'timerS' | 'blendMs', v: number): void {
  const [lo, hi] = key === 'timerS' ? TIMER_RANGE : BLEND_RANGE
  if (!onPb()) {
    const cur = emuPalettes()
    state.palettes = { ...cur, [key]: Math.max(lo, Math.min(hi, v)) }
    save()
    applyEmu(true)
    return
  }
  const me = dev
  if (!me) return
  me[key] = v
  // As the device's page: sent half a second after the last keystroke, the interval at least 0.5 s.
  const send = () => {
    const values = key === 'timerS' ? { paletteTimer: Math.max(lo, v) } : { paletteBlendMs: v }
    api()
      .device_set_settings(me.address, values)
      .catch((e: unknown) => showMsg(`The Pixelblaze didn’t take the change: ${message(e)}`))
  }
  if (key === 'timerS') {
    clearTimeout(timerSend)
    timerSend = window.setTimeout(send, 500)
  } else {
    clearTimeout(blendSend)
    blendSend = window.setTimeout(send, 500)
  }
}

// ── Rendering ──

function showMsg(text: string): void {
  const m = $('palMsg')
  m.textContent = text
  m.hidden = !text
}

const icon = (path: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', path)
  svg.append(p)
  return svg
}
const PENCIL =
  'M12.15 1.15a.5.5 0 0 1 .7 0l2 2a.5.5 0 0 1 0 .7l-9 9a.5.5 0 0 1-.2.12l-3 1a.5.5 0 0 1-.63-.63l1-3a.5.5 0 0 1 .12-.2zM11.2 3.5 4.4 10.3l-.6 1.8 1.8-.6 6.8-6.8z'
const TRASH =
  'M5.5 5.5A.5.5 0 0 1 6 6v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5m2.5 0a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-1 0V6a.5.5 0 0 1 .5-.5m3 .5a.5.5 0 0 0-1 0v6a.5.5 0 0 0 1 0zM14.5 3a1 1 0 0 1-1 1H13v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4h-.5a1 1 0 0 1 0-2H6a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1h3.5a1 1 0 0 1 1 1M4 4v9a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V4z'
const GRIP =
  'M7 2a1 1 0 1 1-2 0 1 1 0 0 1 2 0m3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0M7 5a1 1 0 1 1-2 0 1 1 0 0 1 2 0m3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0M7 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0m3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0m-3 3a1 1 0 1 1-2 0 1 1 0 0 1 2 0m3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0m-3 3a1 1 0 1 1-2 0 1 1 0 0 1 2 0m3 0a1 1 0 1 1-2 0 1 1 0 0 1 2 0'

const bar = (stops: number[], cls = 'pal-bar') => {
  const b = el('span', { cls })
  b.style.background = gradientCss(stops)
  return b
}

function builtinRow(e: PaletteEntry): HTMLElement {
  const sw = el('input', { type: 'checkbox', cls: 'toggle', checked: e.enabled })
  sw.setAttribute('aria-label', `Enable ${e.name}`)
  sw.addEventListener('change', () => {
    const list = shown()
    if (list) commit(setBuiltinEnabled(list, e.paletteId, sw.checked))
  })
  const row = el('li', { cls: 'pal-row' }, bar(e.stops), el('span', { cls: 'pal-name', textContent: e.name }), sw)
  row.dataset.paletteId = String(e.paletteId)
  row.title = 'Hover to preview it; click to keep it in the preview'
  return row
}

function userRow(e: PaletteEntry, index: number, count: number): HTMLElement {
  const id = e.paletteId - USER_ID_BASE
  const grip = el('span', { cls: 'pal-grip', tabIndex: 0, role: 'button' })
  grip.setAttribute('aria-label', `Reorder ${e.name}, arrow keys to move`)
  grip.append(icon(GRIP))
  const edit = el('button', { cls: 'iconbtn', type: 'button', title: 'Edit palette' })
  edit.setAttribute('aria-label', 'Edit palette')
  edit.append(icon(PENCIL))
  const del = el('button', { cls: 'iconbtn danger', type: 'button', title: 'Delete palette' })
  del.setAttribute('aria-label', 'Delete palette')
  del.append(icon(TRASH))
  const name = el('span', { cls: 'pal-name', textContent: e.name })
  const row = el('li', { cls: 'pal-row user' }, grip, bar(e.stops), name, edit, del)
  row.dataset.index = String(index)
  row.dataset.paletteId = String(e.paletteId)
  const open = () => openEditor({ id, name: e.name, stops: e.stops })
  edit.addEventListener('click', open)
  name.addEventListener('click', open)
  row.querySelector('.pal-bar')!.addEventListener('click', open)
  del.addEventListener('click', (ev) => {
    ev.stopPropagation()
    askDelete(row, e.name, () => {
      const list = shown()
      if (list) commit(deleteUserPalette(list, id))
    })
  })
  grip.addEventListener('keydown', (ev) => {
    const to = ev.key === 'ArrowUp' ? index - 1 : ev.key === 'ArrowDown' ? index + 1 : index
    if (to === index || to < 0 || to >= count) return
    ev.preventDefault()
    const list = shown()
    if (!list) return
    commit(moveUserPalette(list, index, to))
    $('palUser').querySelectorAll<HTMLElement>('.pal-grip')[to]?.focus()
  })
  grip.addEventListener('pointerdown', (ev) => startDrag(ev, row, index))
  return row
}

/** The device page's delete bubble: the question, Cancel and Delete. */
function askDelete(row: HTMLElement, name: string, yes: () => void): void {
  document.querySelector('.pal-confirm')?.remove()
  const go = el('button', { cls: 'btn xs danger-solid', type: 'button', textContent: 'Delete' })
  const no = el('button', { cls: 'btn xs ghost', type: 'button', textContent: 'Cancel' })
  const box = el(
    'div',
    { cls: 'pal-confirm', role: 'dialog' },
    el('p', { textContent: `Delete "${name}"?` }),
    el('div', { cls: 'pal-confirm-btns' }, no, go)
  )
  const close = () => {
    box.remove()
    document.removeEventListener('pointerdown', outside, true)
  }
  const outside = (ev: Event) => {
    if (!box.contains(ev.target as Node)) close()
  }
  no.addEventListener('click', close)
  go.addEventListener('click', () => {
    close()
    yes()
  })
  box.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') close()
  })
  row.append(box)
  document.addEventListener('pointerdown', outside, true)
  no.focus()
}

/** Drag a user palette's grip up or down; the others make room; dropping moves it. */
function startDrag(ev: PointerEvent, row: HTMLElement, from: number): void {
  if (ev.button !== 0) return
  ev.preventDefault()
  const list = $('palUser')
  const rows = [...list.children] as HTMLElement[]
  if (rows.length < 2) return
  const mids = rows.map((r) => {
    const b = r.getBoundingClientRect()
    return (b.top + b.bottom) / 2
  })
  const pitch = (mids[mids.length - 1] - mids[0]) / (mids.length - 1)
  const y0 = ev.clientY
  let to = from
  const grip = ev.currentTarget as HTMLElement
  grip.setPointerCapture(ev.pointerId)
  row.classList.add('dragging')
  list.classList.add('sorting')
  const move = (e: PointerEvent) => {
    const dy = Math.max(mids[0] - mids[from], Math.min(mids[mids.length - 1] - mids[from], e.clientY - y0))
    const at = mids[from] + dy
    to = from
    for (let i = 0; i < mids.length; i++) {
      if (i < from && at <= mids[i]) to = Math.min(to, i)
      if (i > from && at >= mids[i]) to = Math.max(to, i)
    }
    rows.forEach((r, i) => {
      r.style.transform =
        i === from
          ? `translateY(${dy}px)`
          : i > from && i <= to
            ? `translateY(${-pitch}px)`
            : i < from && i >= to
              ? `translateY(${pitch}px)`
              : ''
    })
  }
  const end = (drop: boolean) => {
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', up)
    grip.removeEventListener('pointercancel', cancel)
    for (const r of rows) r.style.transform = ''
    row.classList.remove('dragging')
    list.classList.remove('sorting')
    const cur = shown()
    if (drop && to !== from && cur) commit(moveUserPalette(cur, from, to))
  }
  const up = () => end(true)
  const cancel = () => end(false)
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', up)
  grip.addEventListener('pointercancel', cancel)
}

let shownEntries: PaletteEntry[] = []

/** The listed palette a row stands for. */
function entryOf(row: Element | null): PaletteEntry | undefined {
  const id = row?.closest<HTMLElement>('[data-palette-id]')?.dataset.paletteId
  return id === undefined ? undefined : shownEntries.find((e) => e.paletteId === Number(id))
}

function render(): void {
  const pb = onPb()
  const list = shown()
  const note = $('palNote')
  let noteText = ''
  if (pb && !deviceFw4()) {
    const d = connection.device()
    noteText = `This Pixelblaze runs firmware ${d?.firmware ?? '?'}: palettes came with firmware 4. Pick the Emulator in the header’s menu to make palettes for it.`
  } else if (pb && dev?.loading) noteText = 'Reading the Pixelblaze’s palettes…'
  else if (pb && dev?.error) noteText = dev.error
  note.textContent = noteText
  note.hidden = !noteText
  note.classList.toggle('err', !!(pb && dev?.error))
  $('palBody').hidden = !list
  if (!list) return

  const timer = $<HTMLInputElement>('palTimer')
  const blend = $<HTMLInputElement>('palBlend')
  const t = pb ? (dev?.timerS ?? null) : emuPalettes().timerS
  const b = pb ? (dev?.blendMs ?? null) : emuPalettes().blendMs
  // The device's page leaves a setting out when the device doesn't report it.
  $('palTimerField').hidden = t === null
  $('palBlendField').hidden = b === null
  if (t !== null && document.activeElement !== timer) timer.value = String(t)
  if (b !== null && document.activeElement !== blend) blend.value = String(b)

  const entries = paletteEntries(list)
  shownEntries = entries
  previewListed(entries.map((e) => ({ id: e.paletteId, name: e.name, stops: e.stops })))
  $('palBuiltins').replaceChildren(...entries.filter((e) => !e.user).map(builtinRow))
  const users = entries.filter((e) => e.user)
  $('palUser').replaceChildren(...users.map((e, i) => userRow(e, i, users.length)))
  $('palReorderHint').hidden = users.length < 2
}

// ── The gradient editor ──

interface Draft {
  /** null: a new palette. */
  id: number | null
  name: string
  stops: number[]
}
let draft: Draft | null = null
let rows: EditorStop[] = []

function openEditor(d: Draft): void {
  draft = d
  rows = editorStops(d.stops)
  $('palEdTitle').textContent = d.id === null ? 'New palette' : 'Edit palette'
  const name = $<HTMLInputElement>('palEdName')
  name.value = d.name
  renderEditor()
  const dlg = $<HTMLDialogElement>('palEditor')
  // The preview comes along into the dialog, so it follows the stops while they're edited.
  $('palEdPreview').append(previewBox())
  if (!dlg.open) dlg.showModal()
  name.focus()
}

function closeEditor(): void {
  draft = null
  const dlg = $<HTMLDialogElement>('palEditor')
  if (dlg.open) dlg.close()
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

function renderEditor(focusRow = -1, focusField = ''): void {
  const name = $<HTMLInputElement>('palEdName')
  name.classList.toggle('bad', !name.value.trim())
  renderStrip()
  const list = $('palEdStops')
  list.replaceChildren(
    ...rows.map((r, i) => {
      const pos =
        rows.length > 1
          ? el('input', { type: 'number', min: '0', max: '1', step: '0.01', value: String(r.position) })
          : el('span', { cls: 'pal-solid', textContent: 'Solid' })
      if (pos instanceof HTMLInputElement) {
        pos.setAttribute('aria-label', 'Stop position')
        pos.dataset.field = 'pos'
        pos.addEventListener('input', () => {
          const v = parseFloat(pos.value)
          if (Number.isNaN(v)) return
          rows[i] = { ...rows[i], position: v }
          renderStrip()
          renderProblems()
        })
      }
      const colour = el('input', { type: 'color', value: normalHex(r.hex) ?? '#000000' })
      colour.setAttribute('aria-label', 'Stop color')
      colour.addEventListener('input', () => {
        rows[i] = { ...rows[i], hex: colour.value }
        hex.value = colour.value
        renderStrip()
      })
      const hex = el('input', { type: 'text', cls: 'pal-hex', maxLength: 7, spellcheck: false, value: r.hex })
      hex.setAttribute('aria-label', 'Stop hex')
      hex.dataset.field = 'hex'
      hex.addEventListener('input', () => {
        rows[i] = { ...rows[i], hex: hex.value }
        const ok = normalHex(hex.value)
        if (ok) colour.value = ok
        renderStrip()
      })
      const rm = el('button', { cls: 'iconbtn danger', type: 'button', title: 'Remove stop' })
      rm.setAttribute('aria-label', 'Remove stop')
      rm.append(icon(TRASH))
      rm.addEventListener('click', () => {
        rows = rows.filter((_, k) => k !== i)
        renderEditor()
      })
      return el('li', { cls: 'pal-stop' }, pos, colour, hex, rm)
    })
  )
  ;($('palEdAddStop') as HTMLButtonElement).disabled = rows.length >= MAX_STOPS
  if (focusRow >= 0)
    list.children[focusRow]?.querySelector<HTMLElement>(`[data-field="${focusField || 'pos'}"]`)?.focus()
  renderProblems()
}

function renderProblems(): void {
  const probs = editorProblems($<HTMLInputElement>('palEdName').value, rows)
  $('palEdProblems').replaceChildren(...probs.map((p) => el('li', { textContent: p })))
  ;($('palEdSave') as HTMLButtonElement).disabled = probs.length > 0
}

let draggingStop = -1
/** The gradient with a handle per stop (two or more), dragged along it. */
function renderStrip(): void {
  const strip = $('palEdStrip')
  strip.hidden = !rows.length
  if (!rows.length) return
  const g = el('div', { cls: 'pal-ed-bar' })
  g.style.background = gradientCss(stopsOf(rows))
  if (draft)
    previewDraft({
      id: draft.id === null ? null : draft.id + USER_ID_BASE,
      name: $<HTMLInputElement>('palEdName').value || 'this palette',
      stops: stopsOf(rows),
    })
  const handles =
    rows.length > 1
      ? rows.map((r, i) => {
          const h = el('div', { cls: 'pal-handle', role: 'slider', tabIndex: 0 })
          h.style.left = `${100 * clamp01(r.position)}%`
          h.setAttribute('aria-label', `Stop ${i + 1} position`)
          h.setAttribute('aria-valuemin', '0')
          h.setAttribute('aria-valuemax', '1')
          h.setAttribute('aria-valuenow', String(Number(r.position.toFixed(3))))
          const dot = el('div', { cls: 'pal-dot' })
          dot.style.background = normalHex(r.hex) ?? '#000000'
          h.append(el('div', { cls: 'pal-line' }), dot)
          h.addEventListener('pointerdown', (e) => {
            e.preventDefault()
            h.setPointerCapture(e.pointerId)
            draggingStop = i
          })
          h.addEventListener('pointermove', (e) => {
            if (draggingStop !== i) return
            const box = strip.getBoundingClientRect()
            const v = box.width ? clamp01((e.clientX - box.left) / box.width) : 0
            rows[i] = { ...rows[i], position: Math.round(v * 1000) / 1000 }
            h.style.left = `${100 * rows[i].position}%`
            g.style.background = gradientCss(stopsOf(rows))
            if (draft)
              previewDraft({
                id: draft.id === null ? null : draft.id + USER_ID_BASE,
                name: $<HTMLInputElement>('palEdName').value || 'this palette',
                stops: stopsOf(rows),
              })
            const input = $('palEdStops').children[i]?.querySelector<HTMLInputElement>('[data-field="pos"]')
            if (input) input.value = String(rows[i].position)
          })
          const done = () => {
            if (draggingStop !== i) return
            draggingStop = -1
            sortStops()
          }
          h.addEventListener('pointerup', done)
          h.addEventListener('pointercancel', done)
          h.addEventListener('keydown', (e) => {
            const step = e.shiftKey ? 0.1 : 0.01
            const d =
              e.key === 'ArrowRight' || e.key === 'ArrowUp'
                ? step
                : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                  ? -step
                  : 0
            if (!d) return
            e.preventDefault()
            rows[i] = { ...rows[i], position: Math.round(clamp01(rows[i].position + d) * 1000) / 1000 }
            renderEditor()
            $('palEdStrip').querySelectorAll<HTMLElement>('.pal-handle')[i]?.focus()
          })
          h.addEventListener('blur', () => {
            if (draggingStop < 0) sortStops(false)
          })
          return h
        })
      : []
  strip.replaceChildren(g, ...handles)
}

/** After a drag, the stops are listed in order again (as on the device). */
function sortStops(rerender = true): void {
  const sorted = [...rows].sort((a, b) => a.position - b.position)
  if (sorted.some((r, i) => r !== rows[i])) {
    rows = sorted
    renderEditor()
  } else if (rerender) renderEditor()
}

function saveEditor(): void {
  const d = draft
  if (!d) return
  const name = fitName($<HTMLInputElement>('palEdName').value)
  if (editorProblems(name, rows).length) return
  const stops = stopsOf(rows)
  const list = shown()
  closeEditor()
  if (!list) return
  commit(d.id === null ? addUserPalette(list, name, stops) : updateUserPalette(list, d.id, name, stops))
}

// ── Import ──

async function importFile(f: File): Promise<void> {
  try {
    if (!looksLikeSvg(f.type, f.name)) throw new Error(NOT_SVG)
    const got = parseSvgGradient(await f.text(), f.name)
    showMsg('')
    openEditor({ id: null, name: got.name, stops: got.stops })
  } catch (e) {
    showMsg(e instanceof Error ? e.message : 'Could not import this palette.')
  }
}

// ── Setup ──

export function setupPalettesTab(): void {
  applyEmu(true)
  // A replaced library (restore, reset, the library file) brings its own palettes.
  window.setInterval(() => applyEmu(), 1000)

  $('palAdd').addEventListener('click', () => openEditor({ id: null, name: '', stops: [0, 0, 0, 0, 1, 1, 1, 1] }))
  const file = $<HTMLInputElement>('palFile')
  $('palImport').addEventListener('click', () => file.click())
  file.addEventListener('change', () => {
    const f = file.files?.[0]
    file.value = ''
    if (f) void importFile(f)
  })
  const drop = $('palDrop')
  drop.addEventListener('dragover', (e) => {
    e.preventDefault()
    drop.classList.add('over')
  })
  drop.addEventListener('dragleave', () => drop.classList.remove('over'))
  drop.addEventListener('drop', (e) => {
    e.preventDefault()
    drop.classList.remove('over')
    const f = e.dataTransfer?.files[0]
    if (f) void importFile(f)
    else showMsg('Drop an SVG gradient file.')
  })

  const timer = $<HTMLInputElement>('palTimer')
  timer.addEventListener('input', () => {
    const v = parseFloat(timer.value)
    if (!Number.isNaN(v)) setTiming('timerS', v)
  })
  const blend = $<HTMLInputElement>('palBlend')
  blend.addEventListener('input', () => {
    const v = parseInt(blend.value, 10)
    if (!Number.isNaN(v)) setTiming('blendMs', v)
  })
  for (const i of [timer, blend]) i.addEventListener('blur', () => render())

  $('palEdName').addEventListener('input', () => {
    $('palEdName').classList.toggle('bad', !$<HTMLInputElement>('palEdName').value.trim())
    renderProblems()
  })
  $('palEdAddStop').addEventListener('click', () => {
    if (rows.length >= MAX_STOPS) return
    rows = [...rows, { position: 1, hex: '#ffffff' }]
    renderEditor()
  })
  $('palEdCancel').addEventListener('click', closeEditor)
  $('palEdClose').addEventListener('click', closeEditor)
  $('palEdSave').addEventListener('click', saveEditor)
  $<HTMLDialogElement>('palEditor').addEventListener('close', () => {
    // The preview goes back to the tab, still showing the palette just edited.
    const d = draft
    draft = null
    $('palPreview').append(previewBox())
    previewDraft(null)
    if (d?.id !== null && d?.id !== undefined) {
      const e = shownEntries.find((x) => x.paletteId === d.id! + USER_ID_BASE)
      previewPin(e ? { id: e.paletteId, name: e.name, stops: e.stops } : null)
    }
  })

  // The preview: hover a palette to see it, click a built-in one to keep it shown.
  setupPalettePreview($('palPreview'))
  for (const listId of ['palBuiltins', 'palUser']) {
    const list = $(listId)
    list.addEventListener('pointerover', (ev) => {
      const e = entryOf(ev.target as Element)
      previewHover(e ? { id: e.paletteId, name: e.name, stops: e.stops } : null)
    })
    list.addEventListener('pointerleave', () => previewHover(null))
    list.addEventListener('click', (ev) => {
      const t = ev.target as HTMLElement
      if (t.closest('input, button, .pal-grip')) return
      const e = entryOf(t)
      if (e && !e.user) previewPin({ id: e.paletteId, name: e.name, stops: e.stops })
    })
  }

  // Follow the target and the connection; read the Pixelblaze's list when the tab is shown.
  const section = $('tab-palettes')
  const refresh = () => {
    if (onPb() && !section.hidden) void loadDevice()
    render()
  }
  onTargetChange(() => {
    refresh()
    notify()
  })
  let lastKey = ''
  connection.onChange(() => {
    const key = connection.usable() ? deviceKey() : ''
    if (key !== lastKey) {
      lastKey = key
      if (!key) dev = null
      else if (deviceFw4() && isDesktop()) void loadDevice()
      notify()
      render()
    }
  })
  new MutationObserver(() => {
    if (!section.hidden && onPb()) void loadDevice(!dev?.loading) // fresh each visit, like the device's page
  }).observe(section, { attributes: true, attributeFilter: ['hidden'] })
  render()
}
