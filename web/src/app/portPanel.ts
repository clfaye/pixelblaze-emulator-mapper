// "Port to firmware 4…" on the Patterns tab: for the ticked library patterns, the lines likely to behave differently
// with firmware 4's floats (portCheck.checkSource), a run of each in both emulator modes on the current map with
// how different it looks and the two time-lapse previews side by side (portCheck.compareRuns), and "Save as
// firmware 4 copy" (a new library pattern marked firmware: 4; the original stays).
//
// Sending the copies to a Pixelblaze is left to the device side: it registers a function with
// setSendPortedToPixelblaze() and a button appears here.

import { $, el } from './dom.ts'
import { loadIntoEditor } from './editTab.ts'
import { type Comparison, type Finding, KIND_LABEL, checkSource, compareRuns, fw4CopyOf } from './portCheck.ts'
import { renderPatternList, setOpenPortPanel } from './patternsTab.ts'
import { activate, rt } from './runtime.ts'
import { type SavedPattern, save, state, uid } from './state.ts'
import { showTab } from './tabs.ts'
import { queuePreview } from './thumbs.ts'

/** Sends ported (firmware 4) library patterns to the connected Pixelblaze; resolves to a short report. */
export type SendPortedToPixelblaze = (patterns: SavedPattern[]) => Promise<string | void>

let sendHook: SendPortedToPixelblaze | null = null

/**
 * Hook for the device side: register how to send ported patterns to a Pixelblaze (null to remove). The panel then
 * offers "Send to Pixelblaze" for the firmware 4 copies.
 */
export function setSendPortedToPixelblaze(fn: SendPortedToPixelblaze | null): void {
  sendHook = fn
  if (!$('portBox').hidden) render()
}

/** Send firmware 4 library patterns to the Pixelblaze through the registered hook. */
export async function sendPortedToPixelblaze(patterns: SavedPattern[]): Promise<string | void> {
  if (!sendHook) throw new Error('Sending to a Pixelblaze isn’t available in this version yet.')
  return sendHook(patterns)
}

interface Result {
  source: string
  findings: Finding[]
  cmp: Comparison
}

const ticked = new Set<string>()
const results = new Map<string, Result>()
let running = ''
let note = ''
let noteKind: '' | 'ok' | 'err' = ''

export function openPortPanel(ids: string[] = []): void {
  for (const id of ids) ticked.add(id)
  $('portBox').hidden = false
  showTab('patterns')
  render()
  if (ids.length) void checkTicked()
  $('portBox').scrollIntoView({ block: 'nearest' })
}

function say(text: string, kind: '' | 'ok' | 'err' = ''): void {
  note = text
  noteKind = kind
  render()
}

async function checkTicked(): Promise<void> {
  const list = state.patterns.filter((p) => ticked.has(p.id))
  if (!list.length) return say('Tick the patterns to check first.', 'err')
  let k = 0
  for (const p of list) {
    k++
    running = `Checking ${k} of ${list.length}: ${p.name}…`
    render()
    await new Promise((r) => setTimeout(r, 0)) // let the page draw between patterns
    results.set(p.id, {
      source: p.source,
      findings: checkSource(p.source),
      cmp: compareRuns(p.source, {
        pixelCount: state.settings.pixelCount,
        map: rt.map,
        mapMode: state.mapMode,
        controls: state.controls[p.id],
      }),
    })
  }
  running = ''
  say(`Checked ${list.length} pattern${list.length === 1 ? '' : 's'} on the current map, 4 seconds each.`, 'ok')
}

function saveCopy(p: SavedPattern): void {
  const copy = fw4CopyOf(
    p,
    uid(),
    state.patterns.map((x) => x.name)
  )
  if (state.controls[p.id]) state.controls[copy.id] = JSON.parse(JSON.stringify(state.controls[p.id]))
  state.patterns.splice(state.patterns.indexOf(p) + 1, 0, copy)
  ticked.add(copy.id) // ready to send with the others
  queuePreview(copy.id)
  save()
  renderPatternList()
  say(`Saved "${copy.name}", marked for firmware 4. "${p.name}" is unchanged.`, 'ok')
}

function picture(img: Uint8ClampedArray, w: number, h: number, label: string): HTMLElement {
  const c = el('canvas', { width: w, height: h, title: `${label}: one row per frame, time going down` })
  c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(img), w, h), 0, 0)
  return el('div', { cls: 'small muted' }, label, c)
}

function resultRow(p: SavedPattern, r: Result): HTMLElement {
  const row = el('div', { cls: 'portrow' })
  const stale = r.source !== p.source ? ' (the code changed since: check again)' : ''
  const cls = r.cmp.verdict.split(' ')[0]
  row.append(
    el(
      'div',
      {},
      el('b', { textContent: p.name }),
      ' ',
      el('span', { cls: 'portverdict ' + cls, textContent: r.cmp.verdict })
    ),
    el('div', { cls: 'small', textContent: r.cmp.text + stale })
  )
  row.append(
    el(
      'div',
      { cls: 'portpics' },
      picture(r.cmp.fw3.image, r.cmp.fw3.width, r.cmp.fw3.height, 'Firmware 3 (16.16)'),
      picture(r.cmp.fw4.image, r.cmp.fw4.width, r.cmp.fw4.height, 'Firmware 4 (floats)')
    )
  )
  if (r.findings.length) {
    row.append(
      el('div', {
        cls: 'small muted',
        textContent: `Lines to look at (${r.findings.length}; a guess from the code, it can't see the values):`,
      })
    )
    for (const f of r.findings) {
      const line = el('div', { cls: 'portfind small' })
      const at = el('a', { href: '#', textContent: f.line ? `Line ${f.line}` : 'Whole pattern' })
      at.addEventListener('click', (e) => {
        e.preventDefault()
        activate(p.id, { keepEditor: true })
        loadIntoEditor(p)
        showTab('edit')
      })
      line.append(at, ` · ${KIND_LABEL[f.kind]}: ${f.text} `)
      if (f.code) line.append(el('code', { textContent: f.code }))
      row.append(line)
    }
  } else row.append(el('div', { cls: 'small muted', textContent: 'No lines found that are likely to differ.' }))
  const acts = el('div', { cls: 'toolbar' })
  const copyBtn = el('button', {
    cls: 'btn xs primary',
    type: 'button',
    textContent: 'Save as firmware 4 copy',
    title: 'Adds a copy to the library marked for firmware 4; this pattern stays as it is',
  })
  copyBtn.addEventListener('click', () => saveCopy(p))
  acts.append(copyBtn)
  row.append(acts)
  return row
}

function render(): void {
  const box = $('portBox')
  box.replaceChildren()
  box.append(
    el('h3', { textContent: 'Port to firmware 4' }),
    el('div', {
      cls: 'muted small',
      textContent:
        'Firmware 4 runs patterns with 32-bit floats instead of firmware 3’s 16.16 fixed point: no wrap-around at ' +
        '±32768, finer fractions, and & | ^ drop fractions. Tick patterns and check them: each is run both ways on ' +
        'your current map, and lines likely to behave differently are listed. Saving a firmware 4 copy keeps the ' +
        'original.',
    })
  )
  const list = el('div', { cls: 'onlinelist' })
  for (const p of state.patterns) {
    const c = el('input', { type: 'checkbox', checked: ticked.has(p.id) })
    c.addEventListener('change', () => {
      if (c.checked) ticked.add(p.id)
      else ticked.delete(p.id)
      render()
    })
    const label = el('label', { cls: 'small' }, c, el('span', { textContent: p.name }))
    if (p.firmware === 4) label.append(el('span', { cls: 'tag fw4', textContent: 'for fw4' }))
    const r = results.get(p.id)
    if (r) label.append(el('span', { cls: 'tag', textContent: r.cmp.verdict }))
    list.append(label)
  }
  box.append(list)
  const bar = el('div', { cls: 'toolbar' })
  const check = el('button', {
    cls: 'btn primary',
    type: 'button',
    textContent: `Check ${ticked.size} ticked`,
    disabled: !!running || !ticked.size,
  })
  check.addEventListener('click', () => void checkTicked())
  const none = el('button', { cls: 'btn', type: 'button', textContent: 'Untick all', disabled: !ticked.size })
  none.addEventListener('click', () => {
    ticked.clear()
    render()
  })
  const close = el('button', { cls: 'btn', type: 'button', textContent: 'Close' })
  close.addEventListener('click', () => {
    box.hidden = true
  })
  bar.append(check, none)
  const fw4 = state.patterns.filter((p) => p.firmware === 4 && ticked.has(p.id))
  if (sendHook) {
    const send = el('button', {
      cls: 'btn',
      type: 'button',
      textContent: `Send ${fw4.length} firmware 4 pattern${fw4.length === 1 ? '' : 's'} to Pixelblaze`,
      title: 'Sends the ticked patterns marked for firmware 4 to the connected Pixelblaze',
      disabled: !fw4.length,
    })
    send.addEventListener('click', async () => {
      try {
        const msg = await sendPortedToPixelblaze(fw4)
        say(msg || `Sent ${fw4.length} to the Pixelblaze.`, 'ok')
      } catch (e) {
        say((e as Error).message, 'err')
      }
    })
    bar.append(send)
  }
  bar.append(close)
  box.append(bar)
  if (running || note)
    box.append(el('div', { cls: 'small ' + (running ? 'muted' : noteKind || 'muted'), textContent: running || note }))
  for (const p of state.patterns) {
    const r = results.get(p.id)
    if (r && ticked.has(p.id)) box.append(resultRow(p, r))
  }
}

export function setupPortPanel(): void {
  setOpenPortPanel(openPortPanel)
  $('portBtn').addEventListener('click', () => {
    const box = $('portBox')
    if (box.hidden) openPortPanel()
    else box.hidden = true
  })
}
