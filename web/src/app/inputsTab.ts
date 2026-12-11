// The Input emulator tab (the emulator only, the last tab; our addition), with the running pattern beside it: everything a Pixelblaze could sense, simulated, so patterns and
// bindings can be tried without the hardware. The board (Standard, Pico, Pico+), the sensor board's readings, a
// Pico+'s six-axis sensor, the placed inputs (set up on the Controls tab), the input pins, a WiZmote, OSC and DMX.
// The readings go to the emulator (emuHardware.ts); remote keys, OSC messages and DMX channels run firmware 4's
// actions (emuActions.ts). The desktop app can also listen for real OSC and DMX on the network (off by default).

import { api, isDesktop, message } from './bridge.ts'
import { inputOnBoardChannel, inputOnPin, liveInputs } from './controlsTab.ts'
import { $, el } from './dom.ts'
import { actionsFor, runAction } from './emuActions.ts'
import { emuMode } from './emuFirmware.ts'
import { applyHardware, hw, persistHardware, setShake } from './hardwareStore.ts'
import { mapPanel, widgetFor } from './inputWidgets.ts'
import {
  type BoardModel,
  REMOTE_KEY_NAMES,
  analogPin,
  defaultRemote,
  dmxActions,
  dmxChannelNames,
  inputOnlyPin,
  pinsOf,
  touchPin,
} from './emuHardware.ts'
import { jumpTo, sequencerRunning, step } from './patternsTab.ts'
import { emu, rt } from './runtime.ts'
import { state } from './state.ts'
import { showTab } from './tabs.ts'
import { onTargetChange, target } from './target.ts'
import { type SubTabs, field, hint, section, subTabs } from './v4sections.ts'

let shake: number[] | null = null
let shakeUntil = 0
let tabs: SubTabs | null = null
let dmxLast: number[] | null = null
const dmxValues: number[] = new Array<number>(30).fill(0)
const log: string[] = []
let oscTestHeard = false

const persist = persistHardware
const apply = applyHardware

function note(text: string): void {
  log.unshift(`${new Date().toLocaleTimeString()}  ${text}`)
  log.length = Math.min(log.length, 8)
  const box = document.getElementById('inpLog')
  if (box) box.textContent = log.join('\n')
}

/** Run an action and say what happened in the log. */
function act(from: string, method: string, args: number[] = [], ints: boolean[] = []): void {
  const why = runAction(method, args, ints)
  note(
    `${from}: ${method}${args.length ? ' ' + args.map((v) => +v.toFixed(3)).join(' ') : ''}${why ? ` (${why})` : ''}`
  )
}

// ── what the playing pattern reads (only that stands out; the rest is dimmed but still works) ──

interface Uses {
  light: boolean
  accel: boolean
  analogInputs: boolean
  six: boolean
  kinds: Record<'button' | 'analog' | 'touch' | 'rotary', boolean>
  /** How many of each control the pattern has (sliders, numbers, toggles, triggers, colours). */
  controls: Record<'slider' | 'toggle' | 'trigger' | 'color', number>
}

function uses(): Uses {
  const vars = new Set(emu.exportedVars)
  const code = emu.sourceCode.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  const calls = (re: RegExp) => re.test(code)
  const n = (kinds: string[]) => emu.controls.filter((c) => kinds.includes(c.kind)).length
  return {
    light: vars.has('light'),
    accel: vars.has('accelerometer'),
    analogInputs: vars.has('analogInputs'),
    six: vars.has('sixAxis'),
    kinds: {
      button: calls(/\bbutton(Count|IsDown|IsHeld|ClickedEvent|HoldEvent|X|Y)\s*\(/),
      analog: calls(/\banalog(Count|X|Y)?\s*\(/),
      touch: calls(/\btouch(Count|X|Y)?\s*\(/),
      rotary: calls(/\brotary(Count|X|Y)?\s*\(/),
    },
    controls: {
      slider: n(['slider']),
      toggle: n(['toggle']),
      trigger: n(['trigger']),
      color: n(['hsvPicker', 'rgbPicker']),
    },
  }
}

const UNUSED = 'The playing pattern doesn’t read this (it still works, for patterns that do)'

/** Dim a part the playing pattern doesn't read. */
function dim<T extends HTMLElement>(e: T, used: boolean): T {
  if (!used) {
    e.classList.add('inp-unused')
    e.title = UNUSED
  }
  return e
}

/** One line on what the playing pattern reads, at the top of the tab. */
function readsLine(): HTMLElement {
  const u = uses()
  const parts = [
    u.light && 'light',
    u.accel && 'the accelerometer',
    u.analogInputs && 'the analog inputs',
    u.six && 'the six-axis sensor',
    ...(['button', 'analog', 'touch', 'rotary'] as const).filter((k) => u.kinds[k]).map((k) => `${k} inputs`),
    pinsOf(hw.model).some((p) => emu.pinStates.has(p) || emu.pinReadsSeen.has(p)) && 'pins',
    u.controls.slider + u.controls.toggle + u.controls.trigger + u.controls.color > 0 &&
      'its own controls (OSC, DMX, remote)',
  ].filter(Boolean)
  return hint(
    parts.length
      ? `The playing pattern reads ${parts.join(', ')}. Those stand out below; the rest is dimmed.`
      : 'The playing pattern reads none of these inputs: everything below is dimmed, but still works.'
  )
}

// ── small builders ──

function slider(
  value: number,
  min: number,
  max: number,
  stepBy: number,
  onInput: (v: number) => void,
  fmt?: (v: number) => string
): HTMLElement {
  const r = el('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(stepBy),
    value: String(value),
  })
  const out = el('span', { cls: 'inp-val', textContent: fmt ? fmt(value) : String(value) })
  r.addEventListener('input', () => {
    const v = Number(r.value)
    out.textContent = fmt ? fmt(v) : String(v)
    onInput(v)
  })
  r.addEventListener('change', () => persist())
  return el('span', { cls: 'inp-slider' }, r, out)
}

function row(label: string, control: HTMLElement, help = ''): HTMLElement {
  const r = el('div', { cls: 'inp-row' }, el('span', { cls: 'inp-name', textContent: label }), control)
  if (help) r.append(el('span', { cls: 'small muted', textContent: help }))
  return r
}

function select<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void): HTMLSelectElement {
  const s = el('select')
  for (const [v, t] of options) s.append(el('option', { value: v, textContent: t }))
  s.value = value
  s.addEventListener('change', () => onChange(s.value as T))
  return s
}

const g = (v: number) => `${v >= 0 ? ' ' : ''}${v.toFixed(2)} g`

// ── sections ──

function boardSection(): HTMLElement {
  const model = select<BoardModel>(
    hw.model,
    [
      ['standard', 'Pixelblaze V3 Standard'],
      ['pico', 'Pixelblaze V3 Pico'],
      ['picoplus', 'Pixelblaze Pico+ (with the six-axis sensor)'],
    ],
    (v) => {
      hw.model = v
      apply()
      render()
    }
  )
  const fw =
    emuMode() === 'fw4'
      ? ''
      : 'The emulator is in Firmware 3 mode: buttons, analog, touch, rotary, the six-axis sensor, OSC, DMX and remotes are firmware 4 features. The sensor board and pins work in both.'
  return section(
    'Board',
    'Board',
    field('Board', model, 'Which pins there are, and whether a six-axis sensor is built in (Pico+).'),
    readsLine(),
    ...(fw ? [hint(fw, 'warn')] : []),
    el('pre', { cls: 'inp-log small', id: 'inpLog', textContent: log.join('\n') || 'What the inputs do shows here.' })
  )
}

function sensorSection(): HTMLElement {
  const mode = select(
    hw.sensorBoard,
    [
      ['auto', 'Connected while listening to the PC’s audio'],
      ['on', 'Connected'],
      ['off', 'Not connected'],
    ],
    (v) => {
      hw.sensorBoard = v
      apply()
    }
  )
  const u = uses()
  const axis = (i: number, name: string) =>
    sensorRow(u.accel, `Accelerometer ${name}`, 'the accelerometer var', () =>
      slider(
        hw.accelG[i]!,
        -3,
        3,
        0.01,
        (v) => {
          hw.accelG[i] = v
          apply(false)
        },
        g
      )
    )
  return section(
    'Sensor board',
    'Sensor board',
    field(
      'Sensor board',
      mode,
      'Patterns read the sound (from the PC), light, accelerometer and analog inputs only while one is connected; otherwise their own starting values stay, as with no board.'
    ),
    sensorRow(
      u.light,
      'Light',
      'the light var',
      () =>
        slider(hw.light, 0, 1, 0.01, (v) => {
          hw.light = v
          apply(false)
        }),
      '0 dark, 0.06 an office, 0.9 daylight'
    ),
    axis(0, 'x'),
    axis(1, 'y'),
    axis(2, 'z'),
    ...(u.accel
      ? [hint('The accelerometer var reads about 0.020 per g (lying flat: 1 g on z), as the board does.')]
      : []),
    ...[0, 1, 2, 3, 4].map((i) => {
      // A channel an analog input is wired to (Controls tab) is driven by that input.
      const inp = inputOnBoardChannel(i)
      if (inp)
        return dim(
          row(`Analog A${i}`, el('span', { cls: 'inp-live' }, widgetFor(inp)), `${inp.name}’s channel (Controls tab)`),
          u.analogInputs || u.kinds.analog
        )
      return sensorRow(u.analogInputs, `Analog A${i}`, 'the analogInputs array', () =>
        slider(
          hw.analog[i]!,
          0,
          1,
          0.01,
          (v) => {
            hw.analog[i] = v
            apply(false)
          },
          (v) => `${v.toFixed(2)} (${(v * 3.3).toFixed(2)} V)`
        )
      )
    })
  )
}

/** A sensor-board reading, as a pin row: its control when the playing pattern reads it; otherwise no control, dimmed,
 * saying it isn't used (the value set before stays for patterns that do read it). */
function sensorRow(used: boolean, label: string, via: string, control: () => HTMLElement, help = ''): HTMLElement {
  if (used) return row(label, control(), `${help ? `${help}; ` : ''}read by ${via}`)
  return dim(row(label, el('span', { cls: 'inp-live' }), 'Not used by the playing pattern'), false)
}

function sixAxisSection(): HTMLElement {
  const preset = (label: string, accel: number[]) => {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: label })
    b.addEventListener('click', () => {
      hw.six = [...accel, 0, 0, 0]
      apply()
      render()
    })
    return b
  }
  const shakeBtn = el('button', { cls: 'btn xs', type: 'button', textContent: 'Shake' })
  shakeBtn.title = 'A second of shaking: fast changes on every axis'
  shakeBtn.addEventListener('click', () => {
    shakeUntil = performance.now() + 1000
    if (!shake) runShake()
  })
  const axes = ['x', 'y', 'z']
  const u = uses()
  // A Pico+ with no sensor board connected also fills the accelerometer var from it.
  const accelUsed = u.six || (u.accel && hw.model === 'picoplus' && hw.sensorBoard !== 'on')
  const via = u.six ? 'the sixAxis array' : 'the accelerometer var'
  return section(
    'Six-axis',
    'Six-axis sensor (Pico+)',
    hint(
      'Patterns read it as sixAxis: acceleration x, y, z in g, then rotation x, y, z in degrees per second. With no sensor board connected, a Pico+ also fills the accelerometer var from it.'
    ),
    ...(accelUsed
      ? [
          el(
            'div',
            { cls: 'v4btns' },
            preset('Flat', [0, 0, 1]),
            preset('On its side', [1, 0, 0]),
            preset('Standing up', [0, 1, 0]),
            preset('Upside down', [0, 0, -1]),
            shakeBtn
          ),
        ]
      : []),
    ...axes.map((a, i) =>
      sensorRow(accelUsed, `Acceleration ${a}`, via, () =>
        slider(
          hw.six[i]!,
          -4,
          4,
          0.01,
          (v) => {
            hw.six[i] = v
            apply(false)
          },
          g
        )
      )
    ),
    ...axes.map((a, i) =>
      sensorRow(u.six, `Rotation ${a}`, 'the sixAxis array', () =>
        slider(
          hw.six[i + 3]!,
          -720,
          720,
          1,
          (v) => {
            hw.six[i + 3] = v
            apply(false)
          },
          (v) => `${v.toFixed(0)} °/s`
        )
      )
    )
  )
}

function runShake(): void {
  if (performance.now() > shakeUntil) {
    shake = null
    setShake(null)
    return
  }
  const r = (k: number) => (Math.random() * 2 - 1) * k
  shake = [r(2.5), r(2.5), r(2.5), r(400), r(400), r(400)]
  setShake(shake)
  window.setTimeout(runShake, 30)
}

function placedSection(): HTMLElement {
  const inputs = liveInputs()
  const go = el('button', { cls: 'btn xs', type: 'button', textContent: 'Set them up on the Controls tab' })
  go.addEventListener('click', () => showTab('controls'))
  const u = uses()
  const cards = inputs.map((i) =>
    dim(
      el(
        'div',
        { cls: 'iw-card' },
        widgetFor(i),
        el('div', { cls: 'iw-name', textContent: i.name }),
        el('div', { cls: 'small muted', textContent: i.reads }),
        el('div', { cls: 'small muted', textContent: i.wiredTo ? `on ${i.wiredTo}` : 'no pin on this board' }),
        ...(i.action ? [el('div', { cls: 'small muted', textContent: i.action })] : [])
      ),
      u.kinds[i.kind] || !!i.action
    )
  )
  const placed = inputs.some((i) => i.where)
  return section(
    'Placed inputs',
    'Buttons, analog, touch and rotary',
    ...(cards.length ? [el('div', { cls: 'iw-cards' }, ...cards)] : [hint('None yet.')]),
    hint(
      'Hold a button down to hold it; drag a fader or slide up on a touch pad for its level (it stays there; slide down to 0 to let go); drag round a knob or scroll on it to turn it.'
    ),
    ...(placed
      ? [
          mapPanel(liveInputs),
          hint(
            'The LEDs seen from the front with the placed inputs: press a button there, drag an analog or touch input up and down, scroll on a rotary.'
          ),
        ]
      : []),
    hint('Add inputs, place them on the map and pick what they do on the Controls tab.'),
    el('div', { cls: 'v4btns' }, go)
  )
}

/** Readings drawn in place every quarter second (pin levels, output lights), so the tab isn't rebuilt for them. */
const liveText: (() => void)[] = []

/** How the playing pattern uses a pin: the mode it set (pinMode) and the read functions it calls. */
function pinUse(pin: number): { mode: number | null; reads: ReadonlySet<string> } {
  return { mode: emu.pinStates.get(pin)?.mode ?? null, reads: emu.pinReadsSeen.get(pin) ?? new Set() }
}

function pinsSection(): HTMLElement {
  const all = pinsOf(hw.model)
  const showAll = (document.getElementById('inpAllPins') as HTMLInputElement | null)?.checked ?? false
  const usedByPattern = (p: number) => {
    const u = pinUse(p)
    return u.mode !== null || u.reads.size > 0
  }
  const list = all.filter((p) => showAll || usedByPattern(p) || inputOnPin(p))
  const box = el('input', { type: 'checkbox', id: 'inpAllPins', checked: showAll })
  box.addEventListener('change', () => render())
  const rows = list.map((pin) => pinRow(pin, usedByPattern(pin)))
  return section(
    'Pins',
    'Pins (GPIO)',
    ...(rows.length ? rows : [hint('The playing pattern doesn’t use any pins, and no input is wired to one.')]),
    el('label', { cls: 'v4check' }, box, ' Show every pin of this board'),
    hint(
      'Each pin shows what the playing pattern does with it, and only the control that fits. A pin an input is wired to (Controls tab) is driven by that input.'
    )
  )
}

function pinRow(pin: number, used: boolean): HTMLElement {
  const u = pinUse(pin)
  const wired = (hw.pins[pin] ??= {})
  const inp = inputOnPin(pin)
  const name = `Pin ${pin}`
  const reading = el('span', { cls: 'small' })
  const controls: HTMLElement[] = []
  let role: string
  const pull = u.mode === null ? '' : u.mode & 4 ? ' with pull-up' : u.mode & 8 ? ' with pull-down' : ''
  if (u.mode !== null && u.mode & 2) {
    role = `Output${u.mode & 16 ? ' (open drain)' : ''}, written by the pattern`
    const led = el('span', { cls: 'inp-led' })
    controls.push(led)
    liveText.push(() => {
      const on = !!emu.pinStates.get(pin)?.level
      led.classList.toggle('on', on)
      reading.textContent = on ? 'HIGH now' : 'LOW now'
    })
  } else if (inp) {
    const reads = [...u.reads].map((r) => `${r}Read`).join(', ')
    role = `${inp.name}’s pin (Controls tab)${reads ? `; the pattern also reads it with ${reads}` : ''}`
    controls.push(widgetFor(inp))
    liveText.push(() => {
      const v = emu.hardware.pins.get(pin)
      reading.textContent =
        inp.kind === 'button'
          ? `reads ${v?.digital ? 'HIGH' : 'LOW'}`
          : inp.kind === 'rotary'
            ? ''
            : `level ${inp.level().toFixed(2)}`
    })
  } else if (used && (u.reads.has('analog') || (u.mode !== null && (u.mode & 192) === 192))) {
    role = 'Analog input, read by analogRead'
    controls.push(
      slider(wired.analog ?? 0, 0, 1, 0.01, (v) => {
        wired.analog = v
        apply(false)
      })
    )
    liveText.push(
      () =>
        (reading.textContent = `reads ${(wired.analog ?? 0).toFixed(2)} (${((wired.analog ?? 0) * 3.3).toFixed(2)} V)`)
    )
  } else if (used && u.reads.has('touch')) {
    role = 'Touch, read by touchRead'
    controls.push(
      slider(wired.touch ?? 0, 0, 1, 0.01, (v) => {
        wired.touch = v
        apply(false)
      })
    )
    liveText.push(() => (reading.textContent = `reads ${(wired.touch ?? 0).toFixed(2)}`))
  } else if (used) {
    role = `Digital input${pull}, read by digitalRead`
    // A button between the pin and ground (pull-up) or 3.3 V (otherwise): held, it pulls the pin the other way.
    const toGround = !!(u.mode !== null && u.mode & 4)
    const b = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: toGround ? 'Hold: connect to ground' : 'Hold: connect to 3.3 V',
    })
    b.title = 'Like a button wired to the pin: held down, it pulls the pin; let go, the pin goes back'
    const down = (e: PointerEvent) => {
      try {
        b.setPointerCapture(e.pointerId)
      } catch {
        /* not a live pointer */
      }
      wired.digital = toGround ? 0 : 1
      b.classList.add('active')
      apply(false)
    }
    const up = () => {
      delete wired.digital
      b.classList.remove('active')
      apply(false)
    }
    b.addEventListener('pointerdown', down)
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    controls.push(b)
    liveText.push(() => {
      const st = emu.pinStates.get(pin)
      const level = wired.digital !== undefined ? wired.digital : st && st.mode & 4 ? 1 : 0
      reading.textContent = `reads ${level ? 'HIGH' : 'LOW'}${wired.digital === undefined && pull ? ` (from its ${pull.slice(6)})` : ''}`
    })
  } else {
    const can = [
      analogPin(pin) ? 'analog' : '',
      touchPin(pin) ? 'touch' : '',
      inputOnlyPin(pin) ? 'input only' : 'digital',
    ]
      .filter(Boolean)
      .join(', ')
    role = `Not used by the playing pattern (${can})`
  }
  const r = el(
    'div',
    { cls: 'inp-row inp-pin' + (used || inp ? '' : ' inp-unused') },
    el('span', { cls: 'inp-name', textContent: name }),
    el('span', { cls: 'inp-live' }, ...controls),
    el('span', { cls: 'small muted', textContent: role }),
    reading
  )
  return r
}

function remoteSection(): HTMLElement {
  const presses = actionsFor('press')
  const levels = actionsFor('level')
  const steps = actionsFor('steps')
  const keys = REMOTE_KEY_NAMES.map((name, k) => {
    const bind = hw.remote[k]!
    const pick = el('select')
    pick.setAttribute('aria-label', `What the ${name} key does`)
    const group = (label: string, list: { method: string; label: string }[]) => {
      const og = el('optgroup')
      og.label = label
      for (const a of list) og.append(el('option', { value: a.method, textContent: a.label }))
      pick.append(og)
    }
    group('Press', presses)
    group('Set to the value', levels)
    group('Step by the value', steps)
    pick.value = bind.method
    const value = el('input', {
      type: 'number',
      step: '0.05',
      value: bind.value === undefined ? '' : String(bind.value),
      cls: 'inp-num',
    })
    value.placeholder = 'value'
    value.hidden = presses.some((a) => a.method === bind.method)
    pick.addEventListener('change', () => {
      bind.method = pick.value
      value.hidden = presses.some((a) => a.method === bind.method)
      if (value.hidden) delete bind.value
      persist()
    })
    value.addEventListener('change', () => {
      bind.value = value.value === '' ? undefined : Number(value.value)
      persist()
    })
    return dim(
      el('div', { cls: 'inp-row' }, el('span', { cls: 'inp-name', textContent: `Key ${name}` }), pick, value),
      controlUsed(bind.method)
    )
  })
  const press = (k: number) => {
    const bind = hw.remote[k]!
    act(`Remote ${REMOTE_KEY_NAMES[k]}`, bind.method, bind.value === undefined ? [] : [bind.value], [false])
  }
  const reset = el('button', { cls: 'btn xs', type: 'button', textContent: 'Firmware 4’s defaults' })
  reset.addEventListener('click', () => {
    hw.remote = defaultRemote()
    persist()
    render()
  })
  return section(
    'Remote',
    'Remote (WiZmote)',
    hint('Press a key to do what it’s bound to. Patterns can’t read a remote directly, only through what its keys do.'),
    el('div', { cls: 'inp-remote' }, remoteDrawing(press), el('div', { cls: 'inp-remote-keys' }, ...keys)),
    el('div', { cls: 'v4btns' }, reset)
  )
}

/** A WiZmote-style remote (our own drawing): On and Off, the moon (night light), minus and plus, then 1 to 4. A key
 * flashes when pressed and runs its binding (``press`` gets its number, 0 to 8, in REMOTE_KEY_NAMES' order). */
function remoteDrawing(press: (k: number) => void): HTMLElement {
  const NS = 'http://www.w3.org/2000/svg'
  const node = (tag: string, attrs: Record<string, string | number>, text = '') => {
    const e = document.createElementNS(NS, tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
    if (text) e.textContent = text
    return e
  }
  const s = node('svg', { viewBox: '0 0 140 300', width: 140, height: 300, class: 'inp-wizmote' })
  s.append(
    node('rect', { x: 8, y: 8, width: 124, height: 284, rx: 34, fill: '#eef0f3', stroke: '#9aa1ab', 'stroke-width': 2 })
  )
  // key number, x, y, label, colour
  const layout: [number, number, number, string, string][] = [
    [0, 45, 52, 'ON', '#2fa84f'],
    [1, 95, 52, 'OFF', '#d23c3c'],
    [2, 70, 100, '☾', '#556'],
    [3, 45, 148, '−', '#556'],
    [4, 95, 148, '+', '#556'],
    [5, 45, 198, '1', '#556'],
    [6, 95, 198, '2', '#556'],
    [7, 45, 246, '3', '#556'],
    [8, 95, 246, '4', '#556'],
  ]
  for (const [k, x, y, label, color] of layout) {
    const g = node('g', {
      class: 'inp-wkey',
      tabindex: 0,
      role: 'button',
      'aria-label': `Remote key ${REMOTE_KEY_NAMES[k]}`,
    })
    const cap = node('circle', { cx: x, cy: y, r: 19, fill: '#ffffff', stroke: color, 'stroke-width': 2.5 })
    const txt = node(
      'text',
      {
        x,
        y: y + 1,
        'text-anchor': 'middle',
        'dominant-baseline': 'middle',
        fill: color,
        'font-size': label.length > 1 ? 11 : 18,
        'font-weight': 700,
      },
      label
    )
    g.append(cap, txt)
    const fire = () => {
      cap.setAttribute('fill', color)
      txt.setAttribute('fill', '#ffffff')
      window.setTimeout(() => {
        cap.setAttribute('fill', '#ffffff')
        txt.setAttribute('fill', color)
      }, 180)
      press(k)
    }
    g.addEventListener('click', fire)
    g.addEventListener('keydown', (e) => {
      const key = (e as KeyboardEvent).key
      if (key === ' ' || key === 'Enter') {
        e.preventDefault()
        fire()
      }
    })
    s.append(g)
  }
  return s as unknown as HTMLElement
}

function oscSection(): HTMLElement {
  const address = el('input', { type: 'text', value: 'seq/next', cls: 'inp-addr' })
  address.setAttribute('aria-label', 'OSC address')
  const values = el('input', { type: 'text', placeholder: 'values, e.g. 0.5 or 1 0 0', cls: 'inp-addr' })
  values.setAttribute('aria-label', 'Values')
  const send = el('button', { cls: 'btn xs', type: 'button', textContent: 'Send' })
  const fire = () => {
    const words = values.value.trim() ? values.value.trim().split(/[\s,]+/) : []
    const nums = words.map(Number)
    if (nums.some((v) => !Number.isFinite(v))) return note('OSC: the values must be numbers.')
    act(
      'OSC',
      address.value.trim(),
      nums,
      words.map((w) => /^-?\d+$/.test(w))
    )
  }
  send.addEventListener('click', fire)
  for (const i of [address, values]) i.addEventListener('keydown', (e) => e.key === 'Enter' && fire())
  const listen: HTMLElement[] = []
  if (isDesktop()) {
    const port = el('input', { type: 'number', min: '1', max: '65535', value: String(hw.osc.port), cls: 'inp-num' })
    const on = el('input', { type: 'checkbox', checked: hw.osc.listen })
    const status = el('span', { cls: 'small muted', id: 'inpOscStatus' })
    const change = () => {
      hw.osc = { port: Math.min(65535, Math.max(1, Number(port.value) || 8000)), listen: on.checked }
      persist()
      void listenNow()
    }
    port.addEventListener('change', change)
    on.addEventListener('change', change)
    const test = el('button', { cls: 'btn xs', type: 'button', textContent: 'Test the listener' })
    test.title = 'Send one OSC message to this PC’s port over the network, as a controller would'
    test.addEventListener('click', () => {
      if (!hw.osc.listen) return note('OSC: switch listening on first.')
      void api()
        .inputs_test_osc(hw.osc.port)
        .catch((e: unknown) => note(`OSC test: ${message(e)}`))
      window.setTimeout(() => {
        if (!oscTestHeard) note(`OSC test: nothing arrived on port ${hw.osc.port}. Another program may hold the port.`)
        oscTestHeard = false
      }, 1500)
    })
    listen.push(
      row('UDP port', port),
      el('label', { cls: 'v4check' }, on, ' Listen for OSC from other devices on the network'),
      el('div', { cls: 'v4btns' }, test),
      status,
      hint(
        'So a controller app (TouchOSC, Open Stage Control …) can drive the emulator: send to this PC’s address and port. Windows may ask to allow the app on the network the first time.'
      )
    )
  }
  return section(
    'OSC',
    'OSC',
    el('h5', { textContent: 'Virtual controller' }),
    oscController(),
    el('h5', { textContent: 'Any address' }),
    row('Address', address),
    row('Values', el('span', { cls: 'inp-live' }, values, send)),
    oscCard(),
    ...listen
  )
}

/** Like a controller app's page: faders for the pattern's first four sliders, its toggles and triggers, the
 * sequencer and a colour. Each move sends that OSC message (it shows in the log at the top). */
/** Is the control an address or a DMX channel targets in the playing pattern? (Others are only dimmed.) */
function controlUsed(address: string): boolean {
  const m = /^(slider|toggle|trigger|color)\/(\d+)/.exec(address)
  if (!m) return true // power, brightness, speed, sequencer, palette: always
  return Number(m[2]) < uses().controls[m[1] as 'slider' | 'toggle' | 'trigger' | 'color']
}

function oscController(): HTMLElement {
  const fader = (n: number) => {
    const r = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: '0', cls: 'osc-fader' })
    r.setAttribute('aria-label', `Slider ${n + 1}`)
    r.addEventListener('input', () => act('OSC', `slider/${n}/set`, [Number(r.value)], [false]))
    return dim(
      el('label', { cls: 'osc-col' }, r, el('span', { cls: 'small', textContent: `Slider ${n + 1}` })),
      controlUsed(`slider/${n}`)
    )
  }
  const button = (label: string, address: string) => {
    const b = el('button', { cls: 'btn xs', type: 'button', textContent: label })
    b.title = address
    b.addEventListener('click', () => act('OSC', address))
    return dim(b, controlUsed(address))
  }
  const color = dim(el('input', { type: 'color', value: '#ff0000' }), controlUsed('color/0'))
  color.title = 'color/0/rgb: the pattern’s first colour picker'
  color.addEventListener('input', () => {
    const v = color.value
    const rgb = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    act('OSC', 'color/0/rgb', rgb, [false, false, false])
  })
  return el(
    'div',
    { cls: 'osc-pad' },
    el('div', { cls: 'osc-faders' }, ...[0, 1, 2, 3].map(fader)),
    el(
      'div',
      { cls: 'osc-buttons' },
      button('Toggle 1', 'toggle/0/toggle'),
      button('Toggle 2', 'toggle/1/toggle'),
      button('Trigger 1', 'trigger/0'),
      button('Trigger 2', 'trigger/1'),
      button('◀ Previous', 'seq/prev'),
      button('Next ▶', 'seq/next'),
      button('Palette next', 'palette/next'),
      button('Power', 'power/toggle'),
      el('label', { cls: 'osc-color' }, color, el('span', { cls: 'small', textContent: ' Colour 1' }))
    )
  )
}

/** Firmware 4's OSC addresses, as a reference (its OSC page). */
function oscCard(): HTMLElement {
  const rows: [string, string][] = [
    ['power/on, power/off, power/toggle, power/on_visible', 'Power; on_visible also lifts a brightness of 0 to 0.1'],
    ['power/set 0..1', 'On at 0.5 or more'],
    ['brightness/set 0..1, brightness/step ±', 'Brightness'],
    ['speed/set 0..1, speed/step ±', '0.5 is 1×, 0 is 0.2×, 1 is 5× (firmware 4)'],
    ['seq/next, seq/prev, seq/step ±n', 'Sequencer'],
    ['seq/pos n (or 0..1)', 'Playlist entry n from 0, or a share of the list'],
    ['seq/mode 0|1|2, seq/run/set 0|1, seq/run/toggle', 'Off, shuffle, playlist; pause or play'],
    ['palette/off, palette/cycle, palette/next', 'Palette override (firmware 4)'],
    ['palette/set n, palette/step ±n', 'The nth enabled palette'],
    ['slider/N/set 0..1, slider/N/step ±', 'The pattern’s Nth slider, from 0'],
    ['number/N/set v, number/N/step ±', 'Its Nth number input'],
    ['toggle/N/set 0|1, toggle/N/toggle', 'Its Nth toggle'],
    ['trigger/N', 'Its Nth trigger'],
    ['color/N/rgb r g b, color/N/hsv h s v', 'Its Nth colour picker, 0..1 each'],
  ]
  const t = el('table', { cls: 'osc-card' })
  for (const [a, b] of rows)
    t.append(el('tr', {}, el('td', {}, el('code', { textContent: a })), el('td', { textContent: b })))
  return el(
    'details',
    { cls: 'osc-ref' },
    el('summary', { textContent: 'Address card' }),
    t,
    hint(
      'A controller sends them with a leading slash (/slider/0/set). Controls count from 0 in the order the pattern exports them; one that doesn’t exist is ignored, as on a Pixelblaze.'
    )
  )
}

function dmxSection(): HTMLElement {
  const names = dmxChannelNames(hw.dmx.bits)
  const bits = select<'8' | '16'>(
    String(hw.dmx.bits) as '8' | '16',
    [
      ['8', '8-bit (18 channels)'],
      ['16', '16-bit (30 channels)'],
    ],
    (v) => {
      hw.dmx.bits = v === '16' ? 16 : 8
      dmxLast = null
      dmxValues.fill(0)
      persist()
      render()
    }
  )
  // What each channel targets, to dim the pattern's controls it doesn't have ("Color 1 R" -> color/0 ...).
  const target = (n: string) => {
    const m = /^(Color|Slider|Toggle|Trigger) (\d)/.exec(n)
    return m ? `${m[1]!.toLowerCase()}/${Number(m[2]) - 1}` : ''
  }
  const sliders = names.map((n, i) =>
    dim(
      row(
        `${hw.dmx.start + i}: ${n}`,
        slider(dmxValues[i] ?? 0, 0, 255, 1, (v) => {
          dmxValues[i] = v
          dmxApply(dmxValues.slice(0, names.length), 'DMX')
        })
      ),
      controlUsed(target(n))
    )
  )
  const listen: HTMLElement[] = []
  if (isDesktop()) {
    const proto = select(
      hw.dmx.protocol,
      [
        ['artnet', 'Art-Net'],
        ['sacn', 'E1.31 (sACN)'],
      ],
      (v) => {
        hw.dmx.protocol = v
        persist()
        void listenNow()
      }
    )
    const universe = el('input', {
      type: 'number',
      min: '0',
      max: '32767',
      value: String(hw.dmx.universe),
      cls: 'inp-num',
    })
    const start = el('input', { type: 'number', min: '1', max: '512', value: String(hw.dmx.start), cls: 'inp-num' })
    const on = el('input', { type: 'checkbox', checked: hw.dmx.listen })
    const change = () => {
      hw.dmx.universe = Math.max(0, Math.trunc(Number(universe.value) || 0))
      hw.dmx.start = Math.min(512, Math.max(1, Math.trunc(Number(start.value) || 1)))
      hw.dmx.listen = on.checked
      persist()
      void listenNow()
      render()
    }
    for (const i of [universe, start, on]) i.addEventListener('change', change)
    listen.push(
      row('Protocol', proto),
      row('Universe', universe, 'Art-Net counts from 0, sACN from 1'),
      row('Start channel', start),
      el('label', { cls: 'v4check' }, on, ' Listen for DMX from a lighting console on the network'),
      el('span', { cls: 'small muted', id: 'inpDmxStatus' })
    )
  }
  const zero = el('button', { cls: 'btn xs', type: 'button', textContent: 'Set all to 0' })
  zero.addEventListener('click', () => {
    dmxValues.fill(0)
    dmxApply(dmxValues.slice(0, names.length), 'DMX')
    render()
  })
  return section(
    'DMX',
    'DMX',
    field('Personality', bits),
    hint(
      'Slide a channel as a lighting console would: Dimmer sets the brightness; Pattern 0 leaves the sequencer alone and n plays playlist entry n; Palette 0 is the pattern’s own colours and n the nth enabled palette; Speed 128 is 1×; colours go to the pattern’s first two colour pickers, sliders to its first four sliders; toggles are on from 128; a trigger fires when its channel leaves 0.'
    ),
    ...listen,
    ...sliders,
    el('div', { cls: 'v4btns' }, zero)
  )
}

/** New DMX values (the sliders, or the network): do what changed. */
function dmxApply(values: number[], from: string): void {
  for (const a of dmxActions(dmxLast, values, hw.dmx.bits)) act(from, a.method, a.args, a.ints)
  dmxLast = [...values]
}

// ── listening on the network (desktop app) ──

async function listenNow(): Promise<void> {
  if (!isDesktop()) return
  try {
    const st = await api().inputs_listen({
      osc: hw.osc.listen && target() === 'emulator' ? hw.osc.port : 0,
      dmx: hw.dmx.listen && target() === 'emulator' ? hw.dmx.protocol : '',
      universe: hw.dmx.universe,
    })
    const o = document.getElementById('inpOscStatus')
    if (o) o.textContent = st.osc
    const d = document.getElementById('inpDmxStatus')
    if (d) d.textContent = st.dmx
  } catch (e) {
    note(`Listening: ${message(e)}`)
  }
}

// ── the tab ──

function render(): void {
  const body = document.getElementById('inpBody')
  if (!body) return
  liveText.length = 0
  const y = window.scrollY
  body.replaceChildren(
    boardSection(),
    placedSection(),
    sensorSection(),
    ...(hw.model === 'picoplus' ? [sixAxisSection()] : []),
    pinsSection(),
    remoteSection(),
    oscSection(),
    dmxSection()
  )
  window.scrollTo({ top: y })
  tabs?.refresh()
}

export function setupInputsTab(): void {
  apply(false)
  // The pattern sequencer functions (sequencerNext(), playlistGetPosition() …) work the app's sequencer.
  emu.sequencer = {
    next: () => step(1),
    mode: () => ({ off: 0, shuffle: 1, playlist: 2 })[state.seqMode] ?? 0,
    position: () => rt.playlistPos,
    setPosition: (n) => {
      if (n >= 0 && n < state.playlist.length) jumpTo(n)
    },
    length: () => state.playlist.length,
  }
  const page = $('tab-inputs')
  tabs = subTabs(page, $('inpSubtabs'))
  const btn = $('inputsTabBtn')
  const follow = () => {
    // A real Pixelblaze has its own inputs: the tab is the emulator's only.
    btn.hidden = target() !== 'emulator'
    if (btn.hidden && !page.hidden) showTab('patterns')
    void listenNow()
  }
  onTargetChange(follow)
  follow()
  new MutationObserver(() => {
    if (page.hidden) return
    // The emulator's only: opened with a Pixelblaze picked (a remembered tab after a restart), go to Patterns.
    if (target() !== 'emulator') return showTab('patterns')
    render()
  }).observe(page, { attributes: true, attributeFilter: ['hidden'] })
  // Pins the pattern sets up show when it runs: draw again when they change while the tab is open.
  let pinSig = ''
  window.setInterval(() => {
    if (page.hidden) return
    for (const fn of liveText) fn()
    const sig =
      [...emu.pinStates].map(([p, st]) => `${p}:${st.mode}`).join(',') +
      '|' +
      [...emu.pinReadsSeen].map(([p, r]) => `${p}:${[...r].join('+')}`).join(',') +
      `|${emu.sourceCode.length}:${emu.exportedVars.join(',')}|${sequencerRunning()}`
    if (sig !== pinSig) {
      pinSig = sig
      if (!document.activeElement?.closest('#inpBody input, #inpBody select')) render()
    }
  }, 250)
  // OSC and DMX from the network (audio.py's neighbour, inputs.py) arrive here.
  window.pbInputs = {
    osc(address: string, args: number[], ints: boolean[]) {
      if (address === '/pbmapper/test') {
        oscTestHeard = true
        return note('OSC test: a message arrived over the network. The listener works.')
      }
      if (target() === 'emulator') act('OSC (network)', address, args, ints)
    },
    dmx(channels: number[]) {
      if (target() !== 'emulator') return
      const n = dmxChannelNames(hw.dmx.bits).length
      const mine = channels.slice(hw.dmx.start - 1, hw.dmx.start - 1 + n)
      while (mine.length < n) mine.push(0)
      dmxApply(mine, 'DMX (network)')
    },
  }
  void listenNow()
}
