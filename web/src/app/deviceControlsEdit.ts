// Controls tab, Pixelblaze side: firmware 4's Controls editor (Hardware, Placement, Remotes, OSC custom addresses),
// working on the device's own configuration the way its page does. Every edit changes the in-memory file and saves
// the whole file half a second later (no Save button), as firmware 4 does; controlsModel.ts has its rules and
// device/inputs.py writes the bytes. Live readings (a button's down/held, an analog's raw and value, a rotary's
// count, remotes heard nearby) come on the live view's connection while the tab shows.

import { api, message } from './bridge.ts'
import { connection } from './connection.ts'
import {
  ACTIONS,
  type Action,
  type ButtonIn,
  BUTTON_KEYS,
  type ControlsModel,
  INPUT_KINDS,
  type InputKey,
  type LevelIn,
  MAX_REMOTES,
  MAX_ROWS,
  MAX_SLOTS,
  METHODS,
  type Mode,
  OSC_TYPES,
  REMOTE_KEYS,
  type RotaryIn,
  type RouteRow,
  SRC,
  type SourceClass,
  actionOf,
  actionsFor,
  adcPins,
  addressProblem,
  boardPins,
  calibrateTouch,
  decodeValue,
  defaultRow,
  defaultValue,
  encodeValue,
  freeSlot,
  inputLabel,
  inputOnly,
  newInput,
  pinsInUse,
  remoteDefaultRow,
  remoteKeyCount,
  remoteTypeName,
  row,
  sourceClass,
  touchPins,
} from './controlsModel.ts'
import { devicePlaylistNow } from './devicePlaylist.ts'
import { deviceList } from './devicePatterns.ts'
import { el } from './dom.ts'
import { speedFromSlider, speedText } from './fw4Controls.ts'
import { controlsListeners } from './liveView.ts'
import { toast } from './toast.ts'

type Pin = { id: string; kind: 'button' | 'analog' | 'touch' | 'rotary'; label: string; x: number; y: number }
export interface EditorCtx {
  group: (title: string, count: number, add: (() => void) | null, ...items: HTMLElement[]) => HTMLElement
  mapView: (pins: Pin[], editable: boolean, moved: (() => void) | null) => HTMLElement
  hint: (text: string, kind?: string) => HTMLElement
  rerender: () => void
}

let ctx: EditorCtx | null = null
let model: ControlsModel | null = null
let modelFor = ''
let loading = false
let error = ''
const open = new Set<string>() // which inputs / addresses / remotes are expanded
const pending = new Set<'placements' | 'remotes' | 'routes' | 'inputs'>()
let saveTimer = 0
const live: { inputStatus?: InputStatus; remoteStatus?: RemoteStatus[] } = {}

interface LevelStatus {
  slot: number
  raw: number
  value: number
}
interface InputStatus {
  button?: { slot: number; isDown: boolean; isHeld: boolean }[]
  analog?: LevelStatus[]
  touch?: LevelStatus[]
  rotary?: { slot: number; count: number }[]
}
interface RemoteStatus {
  slot: number
  mac: string
  type: number
  key: number
  presses: number
  rssi?: number
  battery?: number
  ageMs?: number
}

export const controlsModelNow = (): ControlsModel | null => model

let again = false // asked to load while a load was running (e.g. another Pixelblaze picked meanwhile)

export async function loadControls(force = false): Promise<void> {
  const dev = connection.device()
  if (!dev || (!force && modelFor === dev.address && model)) return
  if (loading) {
    again = true
    return
  }
  if (modelFor !== dev.address) {
    model = null // never show one Pixelblaze's controls under another's name
    live.inputStatus = undefined
    live.remoteStatus = undefined
  }
  loading = true
  error = ''
  ctx?.rerender()
  try {
    const got = (await api().device_controls_model(dev.address)) as ControlsModel
    if (connection.device()?.address === dev.address) {
      model = got
      modelFor = dev.address
    }
  } catch (e) {
    error = `Couldn't read its controls: ${message(e)}`
    model = null
    modelFor = dev.address
  } finally {
    loading = false
  }
  ctx?.rerender()
  if (again || connection.device()?.address !== dev.address) {
    again = false
    void loadControls()
  }
}

export function forgetControls(): void {
  model = null
  modelFor = ''
  live.inputStatus = undefined
  live.remoteStatus = undefined
}

/** Save a part of the file half a second after the last edit (firmware 4's page does the same). */
function save(part: 'placements' | 'remotes' | 'routes' | 'inputs', redraw = true): void {
  pending.add(part)
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void flush(), 500)
  if (redraw) ctx?.rerender()
}

async function flush(): Promise<void> {
  const dev = connection.device()
  if (!dev || !model || !pending.size) return
  const parts: Record<string, unknown> = {}
  for (const p of pending) parts[p] = model[p]
  pending.clear()
  try {
    await api().device_set_controls_config(dev.address, parts)
  } catch (e) {
    toast(`Couldn't save the controls: ${message(e)}`, 'err')
    void loadControls(true) // show what it has
  }
}

// ── small parts ──

function num(
  value: number,
  min: number,
  max: number,
  stepBy: number,
  change: (v: number) => void,
  label = ''
): HTMLInputElement {
  const e = el('input', {
    type: 'number',
    min: String(min),
    max: String(max),
    step: String(stepBy),
    value: String(value),
  })
  if (label) e.setAttribute('aria-label', label)
  e.addEventListener('change', () => {
    const v = Number(e.value)
    if (!Number.isFinite(v)) return
    change(Math.max(min, Math.min(max, v)))
  })
  return e
}
function check(label: string, on: boolean, change: (v: boolean) => void, disabled = false): HTMLElement {
  const box = el('input', { type: 'checkbox', checked: on, disabled })
  box.addEventListener('change', () => change(box.checked))
  return el('label', { cls: 'v4check' }, box, ` ${label}`)
}
function select(
  options: [string, string, boolean?][],
  value: string,
  change: (v: string) => void,
  label = ''
): HTMLSelectElement {
  const s = el('select', {})
  for (const [v, t, off] of options) s.append(el('option', { value: v, textContent: t, disabled: !!off }))
  s.value = value
  if (label) s.setAttribute('aria-label', label)
  s.addEventListener('change', () => change(s.value))
  return s
}
const labelled = (label: string, control: HTMLElement): HTMLElement =>
  el('label', { cls: 'ctlf' }, el('span', { cls: 'small muted', textContent: label }), control)
function trash(title: string, fn: () => void): HTMLElement {
  const b = el('button', { cls: 'btn xs ghost', type: 'button', textContent: '🗑', title })
  b.setAttribute('aria-label', title)
  b.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    fn()
  })
  return b
}

// ── bindings ──

const sameSource = (a: RouteRow['source'], b: { kind: number; slot: number; key?: number }) =>
  a.kind === b.kind && a.slot === b.slot && (b.key === undefined || a.key === b.key)

function routes(): RouteRow[] {
  return model?.routes?.rows ?? []
}

function modesOf(a: Action, cls: SourceClass): Mode[] {
  if (cls !== 'edge') return ['set']
  const m: Mode[] = []
  if (a.set !== undefined) m.push('set')
  if (a.step !== undefined || a.up !== undefined) m.push('up', 'down')
  if (a.toggle !== undefined) m.push('toggle')
  return m
}

/** The method for an action in a mode, and the sign its amount takes. */
function methodFor(a: Action, mode: Mode, cls: SourceClass): number {
  if (cls === 'delta') return a.step!
  if (mode === 'toggle') return a.toggle!
  if (mode === 'up' || mode === 'down') return a.step ?? (mode === 'up' ? a.up! : a.down!)
  return a.set!
}

function paletteOptions(): [string, string][] {
  const menu = document.getElementById('pbHdrPalette') as HTMLSelectElement | null
  const out: [string, string][] = []
  for (const o of menu?.options ?? []) if (o.value !== 'off' && o.value !== 'cycle') out.push([o.value, o.text])
  return out.length ? out : [['0', 'Palette 0']]
}

/** The value editor for a binding in Set mode. */
function valueEditor(r: RouteRow, a: Action, commit: () => void): HTMLElement | null {
  const k = r.method.kind
  const v = decodeValue(k, r.value)
  const setV = (x: number | number[]) => {
    r.value = encodeValue(r.method.kind, x)
    commit()
  }
  switch (a.editor) {
    case 'level':
    case 'speed': {
      const rng = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(v) })
      const out = el('span', { cls: 'small', textContent: '' })
      const show = () =>
        (out.textContent =
          a.editor === 'speed' ? speedText(speedFromSlider(Number(rng.value))) : Number(rng.value).toFixed(2))
      show()
      rng.addEventListener('input', show)
      rng.addEventListener('change', () => setV(Number(rng.value)))
      return el('span', { cls: 'ctlval' }, rng, out)
    }
    case 'number':
      return num(Number(v), -1e9, 1e9, 0.01, (x) => setV(x), 'Value')
    case 'toggle':
      return check('On', Number(v) !== 0, (on) => setV(on ? 1 : 0))
    case 'palette': {
      const cur = k === 13 ? 'off' : k === 14 ? 'cycle' : String(v)
      return select(
        [['off', 'Off'], ['cycle', 'Cycle'], ...paletteOptions()],
        cur,
        (x) => {
          if (x === 'off' || x === 'cycle') {
            r.method.kind = x === 'off' ? 13 : 14
            r.value = encodeValue(r.method.kind, 0)
          } else {
            r.method.kind = 16
            r.value = encodeValue(16, Number(x))
          }
          commit()
        },
        'Palette'
      )
    }
    case 'item': {
      const pl = devicePlaylistNow()
      const names = new Map(deviceList().map((p) => [p.id, p.name]))
      const opts: [string, string][] = (pl?.items ?? []).map((it, j) => [
        String(j),
        `${j + 1}. ${names.get(it.id) ?? it.id}`,
      ])
      if (!opts.some(([x]) => x === String(v))) opts.push([String(v), `${Number(v) + 1}.`])
      return select(opts, String(v), (x) => setV(Number(x)), 'Playlist entry')
    }
    case 'mode':
      return select(
        [
          ['0', 'Off'],
          ['1', 'Shuffle All'],
          ['2', 'Playlist'],
        ],
        String(v),
        (x) => setV(Number(x)),
        'Sequencer mode'
      )
    case 'rgb': {
      const c = Array.isArray(v) ? v : [1, 1, 1]
      const hex =
        '#' +
        c
          .map((x) =>
            Math.round(255 * x)
              .toString(16)
              .padStart(2, '0')
          )
          .join('')
      const pick = el('input', { type: 'color', value: hex })
      pick.addEventListener('change', () => {
        const h = pick.value
        setV([1, 3, 5].map((j) => parseInt(h.slice(j, j + 2), 16) / 255))
      })
      return pick
    }
    case 'hsv': {
      const c = Array.isArray(v) ? [...v] : [0, 0, 1]
      return el(
        'span',
        { cls: 'ctlval' },
        ...['H', 'S', 'V'].map((n, j) =>
          labelled(
            n,
            num(Math.round((c[j] ?? 0) * 100) / 100, 0, 1, 0.01, (x) => {
              c[j] = x
              setV(c)
            })
          )
        )
      )
    }
    default:
      return null
  }
}

/** One binding's editor row. */
function bindingRow(r: RouteRow, cls: SourceClass, keys: [number, string][] | null, remove: () => void): HTMLElement {
  const commit = () => save('routes')
  const known = actionOf(r.method.kind)
  const parts: HTMLElement[] = []
  if (keys)
    parts.push(
      select(
        keys.map(([k, t]) => [String(k), t]),
        String(r.source.key),
        (x) => {
          r.source.key = Number(x)
          const c = sourceClass(r.source.kind, r.source.key)
          if (c !== cls) Object.assign(r, defaultRow(r.source, c))
          commit()
        },
        'Key'
      )
    )
  const offered = actionsFor(cls)
  const actSel = select(
    [['', 'None'], ...offered.map((a) => [a.id, a.label] as [string, string])],
    known?.action.id ?? '',
    (id) => {
      if (!id) return remove()
      const a = ACTIONS.find((x) => x.id === id)!
      const kind = methodFor(
        a,
        cls === 'delta' ? 'up' : a.set !== undefined ? 'set' : a.toggle !== undefined ? 'toggle' : 'up',
        cls
      )
      Object.assign(r, row(r.source, kind, 0, defaultValue(kind), r.method.flags))
      commit()
    },
    'Action'
  )
  if (!known)
    actSel.append(
      el('option', {
        value: '?',
        textContent: `${METHODS[r.method.kind]?.address ?? `method ${r.method.kind}`}`,
        selected: true,
      })
    )
  parts.push(actSel)
  if (known) {
    const a = known.action
    if (a.hasN)
      parts.push(
        labelled(
          'N',
          num(r.method.n, 0, 255, 1, (x) => ((r.method.n = x), commit()))
        )
      )
    const step = r.method.kind === a.step
    const value = step ? Number(decodeValue(r.method.kind, r.value)) : 0
    const mode: Mode = step ? (value < 0 ? 'down' : 'up') : known.mode
    const modes = modesOf(a, cls)
    if (modes.length > 1)
      parts.push(
        select(
          modes.map((m) => [m, m[0]!.toUpperCase() + m.slice(1)] as [string, string]),
          mode,
          (m) => {
            const kind = methodFor(a, m as Mode, cls)
            const isStep = kind === a.step
            const amt = isStep ? Math.abs(Number(defaultValue(kind))) * (m === 'down' ? -1 : 1) : defaultValue(kind)
            Object.assign(r, row(r.source, kind, r.method.n, amt, r.method.flags))
            commit()
          },
          'Mode'
        )
      )
    if (cls === 'delta')
      parts.push(
        labelled(
          'Amount',
          num(value, -1e6, 1e6, 0.01, (x) => ((r.value = encodeValue(r.method.kind, x)), commit()))
        )
      )
    else if (cls === 'edge' && step)
      parts.push(
        labelled(
          'Amount',
          num(Math.abs(value), 0, 1e6, 0.01, (x) => {
            r.value = encodeValue(r.method.kind, mode === 'down' ? -x : x)
            commit()
          })
        )
      )
    else if (cls === 'edge' && mode === 'set') {
      const ed = valueEditor(r, a, commit)
      if (ed) parts.push(ed)
    }
  }
  parts.push(
    check(
      'forward to leader',
      !!(r.method.flags & 1),
      (on) => ((r.method.flags = on ? r.method.flags | 1 : r.method.flags & ~1), commit())
    )
  )
  return el('div', { cls: 'ctlbindrow' }, ...parts, trash('Remove this binding', remove))
}

/** The bindings of one source (an input, an OSC address), with "+ Add binding". */
function bindingsBlock(
  src: { kind: number; slot: number },
  cls: SourceClass,
  keys: [number, string][] | null,
  oscType = ''
): HTMLElement {
  const all = routes()
  const mine = all.filter((r) => sameSource(r.source, src))
  const box = el('div', { cls: 'ctlbinds' })
  if (!mine.length) box.append(ctx!.hint('No bindings.'))
  for (const r of mine) {
    const c = sourceClass(r.source.kind, r.source.key, oscType)
    box.append(
      bindingRow(r, c, keys, () => {
        model!.routes!.rows = routes().filter((x) => x !== r)
        save('routes')
      })
    )
  }
  const add = el('button', {
    cls: 'btn xs',
    type: 'button',
    textContent: '+ Add binding',
    disabled: all.length >= MAX_ROWS,
  })
  add.addEventListener('click', () => {
    const key = keys?.[0]?.[0] ?? 0
    model!.routes!.rows = [
      ...routes(),
      defaultRow({ kind: src.kind, key, slot: src.slot }, sourceClass(src.kind, key, oscType) ?? cls),
    ]
    save('routes')
  })
  box.append(add)
  return box
}

// ── Hardware ──

function sourceText(key: InputKey, i: ButtonIn | LevelIn | RotaryIn): string {
  if (key === 'rotaries') return `GPIO ${i.source1} and ${(i as RotaryIn).source2}`
  if (key === 'buttons' && i.sourceType === 2) return `over analog ${i.source1}`
  if (key === 'buttons' && i.sourceType === 3) return `over touch ${i.source1}`
  if (key === 'analogs' && i.sourceType === 2) return `sensor board analog ${i.source1}`
  return `GPIO ${i.source1}`
}

function pinSelect(
  pins: number[],
  current: number,
  taken: Set<number>,
  change: (p: number) => void,
  label: string
): HTMLSelectElement {
  const opts = pins.map((p) => [String(p), `GPIO ${p}`, p !== current && taken.has(p)] as [string, string, boolean])
  if (!pins.includes(current)) opts.push([String(current), `GPIO ${current}`, false])
  return select(opts, String(current), (x) => change(Number(x)), label)
}

function inputEditor(key: InputKey, slot: number): HTMLElement {
  const ins = model!.inputs!
  const board = model!.boardType
  const taken = new Set(pinsInUse(ins).map(([p]) => p))
  const commit = () => save('inputs')
  const adv = (...kids: HTMLElement[]) => {
    const d = el(
      'details',
      { cls: 'ctladv' },
      el('summary', { textContent: 'Advanced' }),
      el('div', { cls: 'ctlrow' }, ...kids)
    )
    d.open = open.has(`adv:${key}:${slot}`)
    d.addEventListener('toggle', () => (d.open ? open.add(`adv:${key}:${slot}`) : open.delete(`adv:${key}:${slot}`)))
    return d
  }
  if (key === 'buttons') {
    const b = ins.buttons[slot]!
    const src = select(
      [
        ['1', 'GPIO'],
        ['2', 'Analog input', !ins.analogs.some(Boolean)],
        ['3', 'Touch input', !ins.touches.some(Boolean)],
      ],
      String(b.sourceType),
      (x) => {
        const t = Number(x)
        if (t === 1) {
          const fresh = newInput('buttons', ins, board) as ButtonIn | null
          if (fresh)
            Object.assign(b, { ...fresh, debounceMs: b.debounceMs, holdMs100: b.holdMs100, threshold: b.threshold })
        } else {
          const list = t === 2 ? ins.analogs : ins.touches
          Object.assign(b, { sourceType: t, source1: list.findIndex(Boolean), pullUp: false, pullDown: false })
        }
        commit()
      },
      'Source'
    )
    const main: HTMLElement[] = [labelled('Source', src)]
    if (b.sourceType === 1) {
      main.push(
        labelled(
          'Pin',
          pinSelect(
            boardPins(board),
            b.source1,
            taken,
            (p) => {
              b.source1 = p
              if (inputOnly(p)) b.pullUp = b.pullDown = false
              commit()
            },
            'Pin'
          )
        )
      )
    } else {
      const list = b.sourceType === 2 ? ins.analogs : ins.touches
      const name = b.sourceType === 2 ? 'Analog' : 'Touch'
      main.push(
        labelled(
          'Input',
          select(
            list.flatMap((x, k) => (x ? [[String(k), `${name} ${k}`] as [string, string]] : [])),
            String(b.source1),
            (x) => ((b.source1 = Number(x)), commit()),
            'Input'
          )
        )
      )
      if (b.sourceType === 3)
        main.push(
          labelled(
            'Threshold',
            num(b.threshold, 0, 1, 0.01, (x) => ((b.threshold = x), commit()))
          )
        )
    }
    main.push(check('Invert', b.invert, (on) => ((b.invert = on), commit())))
    if (b.sourceType === 1) {
      const io = inputOnly(b.source1)
      main.push(
        check('Pull-up', b.pullUp, (on) => ((b.pullUp = on), on && (b.pullDown = false), commit()), io),
        check('Pull-down', b.pullDown, (on) => ((b.pullDown = on), on && (b.pullUp = false), commit()), io)
      )
    }
    const advanced: HTMLElement[] = [
      labelled(
        'Debounce ms',
        num(b.debounceMs, 0, 255, 1, (x) => ((b.debounceMs = Math.round(x)), commit()))
      ),
      labelled(
        'Hold s, 0 off',
        num(b.holdMs100 / 10, 0, 25.5, 0.1, (x) => ((b.holdMs100 = Math.round(10 * x)), commit()))
      ),
    ]
    if (b.sourceType === 2)
      advanced.push(
        labelled(
          'Threshold',
          num(b.threshold, 0, 1, 0.01, (x) => ((b.threshold = x), commit()))
        )
      )
    return el('div', {}, el('div', { cls: 'ctlrow' }, ...main), adv(...advanced))
  }
  if (key === 'rotaries') {
    const r = ins.rotaries[slot]!
    const pull = () => (r.pullUp = r.pullUp && !inputOnly(r.source1) && !inputOnly(r.source2))
    return el(
      'div',
      { cls: 'ctlrow' },
      labelled(
        'Pin A',
        pinSelect(boardPins(board), r.source1, taken, (p) => ((r.source1 = p), pull(), commit()), 'Pin A')
      ),
      labelled(
        'Pin B',
        pinSelect(boardPins(board), r.source2, taken, (p) => ((r.source2 = p), pull(), commit()), 'Pin B')
      ),
      check('Swap direction', r.swap, (on) => ((r.swap = on), commit())),
      check('Pull-up', r.pullUp, (on) => ((r.pullUp = on), commit()), inputOnly(r.source1) || inputOnly(r.source2))
    )
  }
  const a = (key === 'analogs' ? ins.analogs : ins.touches)[slot]!
  const main: HTMLElement[] = []
  if (key === 'analogs') {
    main.push(
      labelled(
        'Source',
        select(
          [
            ['1', 'ADC pin'],
            ['2', 'Sensor board'],
          ],
          String(a.sourceType),
          (x) => {
            a.sourceType = Number(x)
            a.source1 = a.sourceType === 2 ? 0 : (adcPins(board).find((p) => !taken.has(p)) ?? adcPins(board)[0] ?? 32)
            commit()
          },
          'Source'
        )
      )
    )
    main.push(
      a.sourceType === 2
        ? labelled(
            'Channel',
            select(
              [0, 1, 2, 3, 4].map((c) => [String(c), `Analog ${c}`]),
              String(a.source1),
              (x) => ((a.source1 = Number(x)), commit()),
              'Channel'
            )
          )
        : labelled(
            'Pin',
            pinSelect(adcPins(board), a.source1, taken, (p) => ((a.source1 = p), commit()), 'Pin')
          )
    )
  } else
    main.push(
      labelled(
        'Pin',
        pinSelect(touchPins(board), a.source1, taken, (p) => ((a.source1 = p), commit()), 'Pin')
      )
    )
  main.push(check('Invert', a.invert, (on) => ((a.invert = on), commit())))
  const offset = () =>
    labelled(
      'Offset',
      num(Math.round(a.offset * 1000) / 1000, -1, 32767 / 32768, 0.01, (x) => ((a.offset = x), commit()))
    )
  const scale = () =>
    labelled(
      'Scale',
      num(Math.round(a.scale * 1000) / 1000, 0, 65535 / 4096, 0.01, (x) => ((a.scale = x), commit()))
    )
  if (key === 'touches') {
    const cal = el('button', { cls: 'btn xs', type: 'button', textContent: 'Calibrate' })
    cal.title = 'Sets offset and scale so the reading now is 0. Press with the pad untouched.'
    cal.addEventListener('click', () => {
      const raw = live.inputStatus?.touch?.find((t) => t.slot === slot)?.raw
      if (raw === undefined) return toast('No reading from this pad yet; calibrate once it shows one.', 'err')
      Object.assign(a, calibrateTouch(raw))
      commit()
    })
    main.push(offset(), scale(), cal)
  }
  const advanced: HTMLElement[] = [
    labelled(
      'Filter ms',
      num(a.filterMs, 0, 65535, 10, (x) => ((a.filterMs = Math.round(x)), commit()))
    ),
  ]
  if (key === 'analogs') advanced.push(offset(), scale())
  advanced.push(
    labelled(
      'Quantize',
      num(a.quantize, 0, 255, 1, (x) => ((a.quantize = Math.round(x)), commit()))
    ),
    labelled(
      'Hysteresis',
      num(Math.round(a.hysteresis * 10000) / 10000, 0, 1, 0.005, (x) => ((a.hysteresis = x), commit()))
    ),
    check('Clamp 0 to 1', a.clamp, (on) => ((a.clamp = on), commit()))
  )
  return el('div', {}, el('div', { cls: 'ctlrow' }, ...main), adv(...advanced))
}

/** Where an input's live reading goes (filled in by showLive without redrawing). */
const liveSpot = (type: number, slot: number) => {
  const s = el('span', { cls: 'ctlread small muted', textContent: 'no reading' })
  s.dataset.live = `${type}:${slot}`
  return s
}

function removeInput(key: InputKey, type: number, src: number, slot: number): void {
  const ins = model!.inputs!
  const list = ins[key] as unknown[]
  list[slot] = null
  if (model!.routes)
    model!.routes.rows = model!.routes.rows.filter((r) => !(r.source.kind === src && r.source.slot === slot))
  if (model!.placements) model!.placements = model!.placements.filter((p) => !(p.inputType === type && p.slot === slot))
  save('inputs', false)
  save('routes', false)
  save('placements')
}

export function hardwareBlocks(): HTMLElement[] {
  const ins = model!.inputs!
  const out: HTMLElement[] = []
  for (const k of INPUT_KINDS) {
    const list = ins[k.key] as (ButtonIn | LevelIn | RotaryIn | null)[]
    const slots: number[] = []
    if (k.key === 'buttons') slots.push(0) // the board's own button is always there
    list.forEach((x, s) => x && !(k.key === 'buttons' && s === 0) && slots.push(s))
    const items = slots.map((slot) => {
      const id = `${k.type}:${slot}`
      const board = k.key === 'buttons' && slot === 0
      const n = routes().filter((r) => r.source.kind === k.src && r.source.slot === slot).length
      const d = el('details', {})
      d.open = open.has(id)
      d.addEventListener('toggle', () => (d.open ? open.add(id) : open.delete(id)))
      const sub = board ? '' : sourceText(k.key, list[slot]!) + ', '
      const summary = el(
        'summary',
        { cls: 'ctlsum' },
        el('b', { textContent: inputLabel(k.type, slot) }),
        el('span', { cls: 'muted small', textContent: `${sub}${n} binding${n === 1 ? '' : 's'}` }),
        liveSpot(k.type, slot),
        ...(board ? [] : [trash(`Remove ${inputLabel(k.type, slot)}`, () => removeInput(k.key, k.type, k.src, slot))])
      )
      const keys = k.key === 'buttons' ? (board ? BUTTON_KEYS.filter(([x]) => x === 0 || x === 7) : BUTTON_KEYS) : null
      const body = el(
        'div',
        { cls: 'ctlmore' },
        ...(board ? [ctx!.hint('Holding the button enters config mode.')] : [inputEditor(k.key, slot)]),
        bindingsBlock({ kind: k.src, slot }, sourceClass(k.src, 0), keys)
      )
      d.append(summary, body)
      return el('div', { cls: 'ctlitem' }, d)
    })
    const fromSlot = k.key === 'buttons' ? 1 : 0
    const slot = freeSlot(list, fromSlot)
    const fresh = slot >= 0 ? newInput(k.key, ins, model!.boardType) : null
    const add = fresh
      ? () => {
          ;(list as unknown[])[slot] = fresh
          open.add(`${k.type}:${slot}`)
          save('inputs')
        }
      : null
    out.push(ctx!.group(k.title, slots.length, add, ...items))
  }
  out.push(ctx!.hint('With forward, the action is also sent to the leader while following.'))
  const pins = pinsInUse(ins)
  if (pins.length)
    out.push(
      el(
        'div',
        { cls: 'ctlpins' },
        el('h5', { textContent: 'Pins in use' }),
        ...pins.map(([p, who]) =>
          el('div', {}, el('b', { textContent: `GPIO ${p}` }), el('span', { cls: 'muted', textContent: ` ${who}` }))
        )
      )
    )
  showLive()
  return out
}

// ── Placement ──

const PIN_KIND = ['button', 'analog', 'touch', 'rotary'] as const

function existingInputs(): { type: number; slot: number }[] {
  const ins = model!.inputs!
  const out = [{ type: 1, slot: 0 }]
  for (const k of INPUT_KINDS)
    (ins[k.key] as unknown[]).forEach((x, s) => x && !(k.type === 1 && s === 0) && out.push({ type: k.type, slot: s }))
  return out
}

export function placementBlock(): HTMLElement {
  const pl = (model!.placements ??= [])
  const placed = new Set(pl.map((p) => `${p.inputType}:${p.slot}`))
  const unplaced = existingInputs().filter((i) => !placed.has(`${i.type}:${i.slot}`))
  const pick = select(
    unplaced.length
      ? unplaced.map((i) => [`${i.type}:${i.slot}`, inputLabel(i.type, i.slot)])
      : [['', 'No unplaced inputs']],
    unplaced[0] ? `${unplaced[0].type}:${unplaced[0].slot}` : '',
    () => {},
    'Input to place'
  )
  const place = el('button', {
    cls: 'btn xs',
    type: 'button',
    textContent: '+ Place',
    disabled: !unplaced.length || pl.length >= MAX_SLOTS,
  })
  place.addEventListener('click', () => {
    const [t, s] = pick.value.split(':').map(Number)
    if (t === undefined || s === undefined) return
    pl.push({ inputType: t, slot: s, x: 0.5, y: 0.5, z: 0.5 })
    save('placements')
  })
  const mapBtn = el('button', { cls: 'btn xs', type: 'button', textContent: '📍 Position on map' })
  const rows = pl.map((p, k) => {
    const gone = !existingInputs().some((i) => i.type === p.inputType && i.slot === p.slot)
    return el(
      'div',
      { cls: 'ctlplace' },
      el('b', { textContent: inputLabel(p.inputType, p.slot) }),
      ...(gone ? [el('span', { cls: 'warn small', textContent: 'unbound' })] : []),
      labelled(
        'X',
        num(p.x, 0, 1, 0.001, (x) => ((p.x = x), save('placements')))
      ),
      labelled(
        'Y',
        num(p.y, 0, 1, 0.001, (y) => ((p.y = y), save('placements')))
      ),
      trash('Remove this placement', () => {
        pl.splice(k, 1)
        save('placements')
      })
    )
  })
  const dlg = el('dialog', { cls: 'ctldialog' })
  mapBtn.addEventListener('click', () => {
    const pins: Pin[] = pl.map((p) => ({
      id: `${p.inputType}:${p.slot}`,
      kind: PIN_KIND[p.inputType - 1] ?? 'button',
      label: inputLabel(p.inputType, p.slot).replace('Board button', 'B0'),
      x: p.x,
      y: p.y,
    }))
    const close = el('button', { cls: 'btn xs', type: 'button', textContent: '×', title: 'Close' })
    close.addEventListener('click', () => dlg.close())
    dlg.replaceChildren(
      el('div', { cls: 'ctldlghead' }, el('b', { textContent: 'Position inputs' }), close),
      ctx!.mapView(pins, true, () => {
        for (const pin of pins) {
          const p = pl.find((q) => `${q.inputType}:${q.slot}` === pin.id)
          if (p) Object.assign(p, { x: pin.x, y: pin.y })
        }
        save('placements', false)
      }),
      ctx!.hint("Drag a pin to set its X and Y in the pixel map's coordinate space.")
    )
    dlg.addEventListener('close', () => ctx?.rerender(), { once: true })
    dlg.showModal()
  })
  return el(
    'div',
    {},
    el(
      'div',
      { cls: 'ctlrow' },
      pick,
      place,
      el('span', { cls: 'small muted', textContent: `${pl.length} / ${MAX_SLOTS}` }),
      mapBtn
    ),
    ...(rows.length ? [el('div', { cls: 'ctllist' }, ...rows)] : []),
    dlg
  )
}

// ── Remotes ──

export function remotesBlock(): HTMLElement {
  const slots = (model!.remotes ??= [])
  const heard = live.remoteStatus ?? []
  const box = el('div', { cls: 'ctllist' })
  slots.forEach((r, slot) => {
    if (!r) return
    const id = `remote:${slot}`
    const st = heard.find((h) => h.mac === r.mac)
    const d = el('details', {})
    d.open = open.has(id)
    d.addEventListener('toggle', () => (d.open ? open.add(id) : open.delete(id)))
    d.append(
      el(
        'summary',
        {},
        el('b', { textContent: remoteTypeName(r.type) }),
        el('span', { cls: 'muted small', textContent: r.mac }),
        el('span', {
          cls: 'small muted',
          textContent: st ? `${REMOTE_KEYS[st.key] ?? st.key}, ${st.presses} presses` : 'not heard since boot',
        }),
        trash('Remove this remote', () => {
          slots[slot] = null
          save('remotes')
        })
      ),
      remoteKeys(r.type)
    )
    box.append(el('div', { cls: 'ctlitem' }, d))
  })
  const near = heard.find((h) => h.slot === -1)
  const detect = el('div', { cls: 'v4box' })
  if (!near) detect.textContent = 'Press a key on a remote nearby to list it here.'
  else {
    const add = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: '+ Add',
      disabled: slots.filter(Boolean).length >= MAX_REMOTES,
    })
    add.addEventListener('click', () => {
      let at = slots.findIndex((s) => !s)
      if (at < 0) at = slots.length
      slots[at] = { mac: near.mac, type: near.type, flags: 0 }
      // Every key with no binding yet gets firmware 4's default.
      const rows = routes()
      for (let k = 0; k < remoteKeyCount(near.type); k++)
        if (!rows.some((x) => x.source.kind === SRC.remote && x.source.key === k)) rows.push(remoteDefaultRow(k))
      model!.routes!.rows = rows
      save('remotes', false)
      save('routes')
    })
    detect.append(
      el('b', { textContent: remoteTypeName(near.type) }),
      ` ${near.mac} · ${REMOTE_KEYS[near.key] ?? near.key}, ${near.presses} presses `,
      add
    )
  }
  return el(
    'div',
    {},
    box,
    detect,
    ctx!.hint('Click a remote to see its key bindings. Every remote shares one set of bindings.')
  )
}

function remoteKeys(type: number): HTMLElement {
  const box = el('div', { cls: 'ctlmore' })
  for (let k = 0; k < remoteKeyCount(type); k++) {
    const r = routes().find((x) => x.source.kind === SRC.remote && x.source.key === k)
    const name = el('b', { cls: 'ctlkey', textContent: REMOTE_KEYS[k] ?? String(k) })
    if (!r) {
      const add = el('button', { cls: 'btn xs', type: 'button', textContent: '+ Add binding' })
      add.addEventListener('click', () => {
        model!.routes!.rows = [...routes(), remoteDefaultRow(k)]
        save('routes')
      })
      box.append(el('div', { cls: 'ctlbindrow' }, name, add))
      continue
    }
    const editor = bindingRow(r, 'edge', null, () => {
      model!.routes!.rows = routes().filter((x) => x !== r)
      save('routes')
    })
    editor.prepend(name)
    box.append(editor)
  }
  return box
}

// ── OSC custom addresses ──

export function oscAddressesBlock(): HTMLElement {
  const addrs = (model!.routes!.addresses ??= [])
  const msg = el('p', { cls: 'v4hint err' })
  const box = el('input', { type: 'text', placeholder: 'fader/1' })
  box.setAttribute('aria-label', 'New address')
  const add = el('button', { cls: 'btn xs', type: 'button', textContent: '+ Add' })
  const doAdd = () => {
    const name = box.value.trim().replace(/^\/+/, '')
    const problem = addressProblem(
      name,
      addrs.map((a) => a.address)
    )
    msg.textContent = problem
    if (problem) return
    const blank = addrs.findIndex((a) => !a.address)
    const entry = { address: name, type: 'f' }
    if (blank >= 0) addrs[blank] = entry
    else addrs.push(entry)
    open.add(`osc:${blank >= 0 ? blank : addrs.length - 1}`)
    save('routes')
  }
  add.addEventListener('click', doAdd)
  box.addEventListener('keydown', (e) => e.key === 'Enter' && doAdd())
  const list = el('div', { cls: 'ctllist' })
  addrs.forEach((a, k) => {
    if (!a.address) return
    const id = `osc:${k}`
    const n = routes().filter((r) => r.source.kind === SRC.osc && r.source.slot === k).length
    const d = el('details', {})
    d.open = open.has(id)
    d.addEventListener('toggle', () => (d.open ? open.add(id) : open.delete(id)))
    const type = select(
      OSC_TYPES,
      a.type || 'f',
      (t) => {
        a.type = t
        // Bindings that don't fit the new type go back to the default.
        const cls = sourceClass(SRC.osc, 0, t)
        for (const r of routes())
          if (
            r.source.kind === SRC.osc &&
            r.source.slot === k &&
            !actionsFor(cls).some((x) => x === actionOf(r.method.kind)?.action)
          )
            Object.assign(r, defaultRow(r.source, cls))
        save('routes')
      },
      'Type'
    )
    type.addEventListener('click', (e) => e.stopPropagation())
    d.append(
      el(
        'summary',
        {},
        el('code', { textContent: a.address }),
        el('span', { cls: 'muted small', textContent: `${n} binding${n === 1 ? '' : 's'}` }),
        type,
        trash(`Remove ${a.address}`, () => {
          addrs[k] = { address: '', type: '' }
          model!.routes!.rows = routes().filter((r) => !(r.source.kind === SRC.osc && r.source.slot === k))
          save('routes')
        })
      ),
      el(
        'div',
        { cls: 'ctlmore' },
        bindingsBlock({ kind: SRC.osc, slot: k }, sourceClass(SRC.osc, 0, a.type), null, a.type)
      )
    )
    list.append(el('div', { cls: 'ctlitem' }, d))
  })
  return el('div', {}, el('div', { cls: 'ctlrow' }, box, add), msg, list)
}

// ── live readings ──

/** Firmware 4's readings: a button's "down" and "held", an analog or touch input's raw value, a bar and its value,
 * a rotary's count; updated in place (no redraw). */
function showLive(): void {
  const st = live.inputStatus
  if (!st) return
  for (const spot of document.querySelectorAll<HTMLElement>('[data-live]')) {
    const [t, s] = spot.dataset.live!.split(':').map(Number) as [number, number]
    let sig = ''
    let kids: HTMLElement[] = []
    if (t === 1) {
      const b = st.button?.find((x) => x.slot === s)
      if (b) {
        sig = `${b.isDown}${b.isHeld}`
        kids = [
          el('span', { cls: 'tagx' + (b.isDown ? ' on' : ''), textContent: 'down' }),
          el('span', { cls: 'tagx' + (b.isHeld ? ' on' : ''), textContent: 'held' }),
        ]
      }
    } else if (t === 4) {
      const r = st.rotary?.find((x) => x.slot === s)
      if (r) {
        sig = String(r.count)
        kids = [el('span', { textContent: String(r.count) })]
      }
    } else {
      const a = (t === 2 ? st.analog : st.touch)?.find((x) => x.slot === s)
      if (a) {
        sig = `${a.raw.toFixed(2)}|${a.value.toFixed(2)}`
        const bar = el('span', { cls: 'ctlbar' }, el('i', {}))
        ;(bar.firstChild as HTMLElement).style.width = `${Math.round(100 * Math.max(0, Math.min(1, a.value)))}%`
        kids = [
          el('span', { textContent: `raw ${a.raw.toFixed(2)}` }),
          bar,
          el('span', { cls: 'v', textContent: a.value.toFixed(2) }),
        ]
      }
    }
    if (!sig || spot.dataset.sig === sig) continue
    spot.dataset.sig = sig
    spot.replaceChildren(...kids)
  }
}

let pollTimer = 0
/** Ask the Pixelblaze for its live readings while the Controls tab shows (5 times a second, as its page does). */
export function setupLiveReadings(showing: () => boolean): void {
  controlsListeners.push((got) => {
    if (got.address !== connection.device()?.address) return
    if (got.inputStatus) live.inputStatus = got.inputStatus as InputStatus
    if (got.remoteStatus) {
      const before = JSON.stringify((live.remoteStatus ?? []).map((r) => [r.slot, r.mac, r.presses]))
      live.remoteStatus = got.remoteStatus as RemoteStatus[]
      const after = JSON.stringify(live.remoteStatus.map((r) => [r.slot, r.mac, r.presses]))
      if (before !== after) ctx?.rerender() // a remote heard (or a new key press) changes the list
    }
    showLive()
  })
  window.clearInterval(pollTimer)
  let n = 0
  pollTimer = window.setInterval(() => {
    if (!showing() || !model || document.hidden) return
    void api().device_live_send({ getInputStatus: true })
    if (n++ % 5 === 0) void api().device_live_send({ getRemoteStatus: true })
  }, 200)
}

export function setupDeviceControlsEdit(c: EditorCtx): void {
  ctx = c
}

export const controlsState = (): { loading: boolean; error: string; model: ControlsModel | null } => ({
  loading,
  error,
  model,
})
