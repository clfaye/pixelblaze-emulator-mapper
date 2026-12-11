// Drawn controls for the Input emulator (our own drawings, SVG): a round push-button that lights while pressed, a
// fader for an analog input, a touch pad that glows with its level, and a knob with detent ticks that turns by
// dragging or with the mouse wheel. Plus a map panel: the LEDs as the pattern lights them, seen from the front, with
// each placed input where it sits; press, drag or turn them there too.

import type { LiveInput } from './controlsTab.ts'
import { el } from './dom.ts'
import { emu } from './runtime.ts'

const NS = 'http://www.w3.org/2000/svg'
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}

/** Keep the pointer while dragging (a pointer that isn't a real one, as from a script, can't be kept: fine). */
function capture(target: Element, id: number): void {
  try {
    target.setPointerCapture(id)
  } catch {
    /* not a live pointer */
  }
}

/** Keep a widget drawn as its input changes (pressed from the map panel, a binding, a level set elsewhere). */
const redraws = new Set<() => void>()
let loop = 0
function keepDrawn(draw: () => void, root: Element): void {
  const fn = () => {
    if (!root.isConnected) return void redraws.delete(fn)
    draw()
  }
  redraws.add(fn)
  if (!loop) {
    const tick = () => {
      for (const f of redraws) f()
      loop = redraws.size ? requestAnimationFrame(tick) : 0
    }
    loop = requestAnimationFrame(tick)
  }
}

/** A round push-button: hold the mouse (or a finger) on it to hold the button; Space or Enter too. */
export function pushButton(inp: LiveInput): HTMLElement {
  const s = svg('svg', { viewBox: '0 0 64 64', width: 56, height: 56, class: 'iw iw-button' })
  const ring = svg('circle', { cx: 32, cy: 32, r: 28, fill: '#2a2f38', stroke: '#555', 'stroke-width': 2 })
  const cap = svg('circle', { cx: 32, cy: 32, r: 20, fill: '#3b4250' })
  s.append(ring, cap)
  s.setAttribute('tabindex', '0')
  s.setAttribute('role', 'button')
  s.setAttribute('aria-label', `${inp.name}: hold to press`)
  const down = (e: Event) => {
    e.preventDefault()
    inp.press()
  }
  const up = () => inp.release()
  s.addEventListener('pointerdown', (e) => {
    capture(s, e.pointerId)
    down(e)
  })
  s.addEventListener('pointerup', up)
  s.addEventListener('pointercancel', up)
  s.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) down(e)
  })
  s.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') up()
  })
  keepDrawn(() => {
    const on = inp.isDown()
    cap.setAttribute('fill', on ? '#ffffff' : '#3b4250')
    cap.setAttribute('r', on ? '18' : '20')
    ring.setAttribute('stroke', on ? '#9b99ff' : '#555')
  }, s)
  return s as unknown as HTMLElement
}

/** Drag along a track (vertical or across) to set a level 0..1; arrow keys step it. */
function dragLevel(target: Element, inp: LiveInput, from: (e: PointerEvent, box: DOMRect) => number): void {
  let dragging = false
  const set = (e: PointerEvent) => {
    const box = target.getBoundingClientRect()
    inp.setLevel(from(e, box))
  }
  target.addEventListener('pointerdown', (e) => {
    const pe = e as PointerEvent
    dragging = true
    capture(target, pe.pointerId)
    set(pe)
  })
  target.addEventListener('pointermove', (e) => dragging && set(e as PointerEvent))
  const end = () => (dragging = false)
  target.addEventListener('pointerup', end)
  target.addEventListener('pointercancel', end)
  target.setAttribute('tabindex', '0')
  // The mouse wheel steps it, as on the knob: up raises the level.
  target.addEventListener('wheel', (e) => {
    e.preventDefault()
    inp.setLevel(inp.level() + ((e as WheelEvent).deltaY < 0 ? 0.05 : -0.05))
  })
  target.addEventListener('keydown', (e) => {
    const k = (e as KeyboardEvent).key
    const d = k === 'ArrowUp' || k === 'ArrowRight' ? 0.05 : k === 'ArrowDown' || k === 'ArrowLeft' ? -0.05 : 0
    if (d) {
      e.preventDefault()
      inp.setLevel(inp.level() + d)
    }
  })
}

/** A fader: a vertical track with a cap; drag it, click the track or scroll on it to set the level. */
export function fader(inp: LiveInput): HTMLElement {
  const s = svg('svg', { viewBox: '0 0 40 120', width: 30, height: 90, class: 'iw iw-fader' })
  const track = svg('rect', { x: 17, y: 8, width: 6, height: 104, rx: 3, fill: '#2a2f38' })
  const fill = svg('rect', { x: 17, y: 112, width: 6, height: 0, rx: 3, fill: '#00d390' })
  const capEl = svg('rect', { x: 6, y: 0, width: 28, height: 12, rx: 3, fill: '#c9ced6', stroke: '#555' })
  s.append(track, fill, capEl)
  s.setAttribute('role', 'slider')
  s.setAttribute('aria-label', inp.name)
  dragLevel(s, inp, (e, box) => 1 - (e.clientY - box.top - (8 * box.height) / 120) / ((104 * box.height) / 120))
  keepDrawn(() => {
    const v = inp.level()
    const y = 8 + (1 - v) * 104
    fill.setAttribute('y', String(y))
    fill.setAttribute('height', String(112 - y))
    capEl.setAttribute('y', String(y - 6))
    s.setAttribute('aria-valuenow', v.toFixed(2))
  }, s)
  return s as unknown as HTMLElement
}

/** A touch pad: press and slide up for a firmer touch (or scroll on it); the level stays when you let go, as on the
 * fader and the map marker. It glows with its level. */
export function touchPad(inp: LiveInput): HTMLElement {
  const s = svg('svg', { viewBox: '0 0 80 80', width: 64, height: 64, class: 'iw iw-touch' })
  const pad = svg('rect', {
    x: 4,
    y: 4,
    width: 72,
    height: 72,
    rx: 14,
    fill: '#1d2a2f',
    stroke: '#555',
    'stroke-width': 2,
  })
  const glow = svg('circle', { cx: 40, cy: 40, r: 6, fill: '#fcb700', opacity: 0 })
  s.append(pad, glow)
  s.setAttribute('role', 'slider')
  s.setAttribute('aria-label', `${inp.name}: press and slide up for a firmer touch, down to let go`)
  dragLevel(s, inp, (e, box) => 1 - (e.clientY - box.top) / box.height)
  keepDrawn(() => {
    const v = inp.level()
    glow.setAttribute('r', String(6 + 28 * v))
    glow.setAttribute('opacity', String(0.15 + 0.85 * v))
    pad.setAttribute('stroke', v > 0 ? '#fcb700' : '#555')
  }, s)
  return s as unknown as HTMLElement
}

/** A knob with 20 detent ticks: drag round it, or use the mouse wheel; each tick is one detent. */
export function knob(inp: LiveInput): HTMLElement {
  const s = svg('svg', { viewBox: '0 0 80 80', width: 64, height: 64, class: 'iw iw-knob' })
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2
    s.append(
      svg('line', {
        x1: 40 + 34 * Math.sin(a),
        y1: 40 - 34 * Math.cos(a),
        x2: 40 + 38 * Math.sin(a),
        y2: 40 - 38 * Math.cos(a),
        stroke: '#666',
        'stroke-width': 2,
      })
    )
  }
  const body = svg('circle', { cx: 40, cy: 40, r: 28, fill: '#2a2f38', stroke: '#ff627d', 'stroke-width': 2 })
  const mark = svg('line', {
    x1: 40,
    y1: 40,
    x2: 40,
    y2: 16,
    stroke: '#ff627d',
    'stroke-width': 4,
    'stroke-linecap': 'round',
  })
  s.append(body, mark)
  s.setAttribute('tabindex', '0')
  s.setAttribute('role', 'slider')
  s.setAttribute('aria-label', `${inp.name}: drag round or scroll to turn`)
  let angle = 0 // degrees shown
  const turn = (d: number) => {
    if (!d) return
    angle += d * 18
    mark.setAttribute('transform', `rotate(${angle} 40 40)`)
    inp.turn(d)
  }
  let last: number | null = null
  let acc = 0
  const at = (e: PointerEvent) => {
    const b = s.getBoundingClientRect()
    return (Math.atan2(e.clientX - (b.left + b.width / 2), -(e.clientY - (b.top + b.height / 2))) * 180) / Math.PI
  }
  s.addEventListener('pointerdown', (e) => {
    capture(s, e.pointerId)
    last = at(e)
    acc = 0
  })
  s.addEventListener('pointermove', (e) => {
    if (last === null) return
    const now = at(e)
    let d = now - last
    if (d > 180) d -= 360
    if (d < -180) d += 360
    last = now
    acc += d
    const steps = Math.trunc(acc / 18)
    if (steps) {
      acc -= steps * 18
      turn(steps)
    }
  })
  const end = () => (last = null)
  s.addEventListener('pointerup', end)
  s.addEventListener('pointercancel', end)
  s.addEventListener('wheel', (e) => {
    e.preventDefault()
    turn(e.deltaY < 0 ? 1 : -1)
  })
  s.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') turn(1)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') turn(-1)
    else return
    e.preventDefault()
  })
  return s as unknown as HTMLElement
}

/** The drawn control for an input. */
export function widgetFor(inp: LiveInput): HTMLElement {
  if (inp.kind === 'button') return pushButton(inp)
  if (inp.kind === 'rotary') return knob(inp)
  if (inp.kind === 'touch') return touchPad(inp)
  return fader(inp)
}

const COLORS: Record<string, string> = { button: '#605dff', analog: '#00d390', touch: '#fcb700', rotary: '#ff627d' }

/**
 * The map panel: the emulator's LEDs in the pattern's colours seen from the front (x right, y up), with each placed
 * input where it sits. Press a button there, drag an analog or touch marker up and down, turn a rotary with the wheel.
 */
export function mapPanel(inputs: () => LiveInput[]): HTMLElement {
  const c = el('canvas', { cls: 'iw-map' })
  c.setAttribute('aria-label', 'The LEDs and the placed inputs: press, drag or scroll them')
  const pad = 16
  const geo = () => {
    const w = c.clientWidth
    const h = c.clientHeight
    return { w, h, X: (x: number) => pad + x * (w - 2 * pad), Y: (y: number) => pad + (1 - y) * (h - 2 * pad) }
  }
  const hit = (e: PointerEvent | WheelEvent): LiveInput | undefined => {
    const b = c.getBoundingClientRect()
    const { X, Y } = geo()
    const px = e.clientX - b.left
    const py = e.clientY - b.top
    return inputs().find((i) => i.where && Math.hypot(px - X(i.where.x), py - Y(i.where.y)) < 14)
  }
  let held: { inp: LiveInput; y0: number; v0: number } | null = null
  c.addEventListener('pointerdown', (e) => {
    const inp = hit(e)
    if (!inp) return
    capture(c, e.pointerId)
    held = { inp, y0: e.clientY, v0: inp.level() }
    if (inp.kind === 'button') inp.press()
  })
  c.addEventListener('pointermove', (e) => {
    c.style.cursor = hit(e) ? 'pointer' : 'default'
    if (!held || (held.inp.kind !== 'analog' && held.inp.kind !== 'touch')) return
    held.inp.setLevel(held.v0 + (held.y0 - e.clientY) / 120)
  })
  const end = () => {
    if (held?.inp.kind === 'button') held.inp.release()
    held = null
  }
  c.addEventListener('pointerup', end)
  c.addEventListener('pointercancel', end)
  c.addEventListener('wheel', (e) => {
    const inp = hit(e)
    if (!inp) return
    e.preventDefault()
    const d = e.deltaY < 0 ? 1 : -1
    if (inp.kind === 'rotary') inp.turn(d)
    else if (inp.kind !== 'button') inp.setLevel(inp.level() + d * 0.05)
  })
  const draw = () => {
    if (!c.isConnected) return
    requestAnimationFrame(draw)
    if (!c.offsetParent) return
    const { w, h, X, Y } = geo()
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(w * dpr)) c.width = Math.round(w * dpr)
    if (c.height !== Math.round(h * dpr)) c.height = Math.round(h * dpr)
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#0c0e11'
    g.fillRect(0, 0, w, h)
    const nm = emu.normMap
    const cols = emu.colors
    const count = Math.min(emu.pixelCount, Math.floor(nm.length / 3))
    for (let k = 0; k < count; k++) {
      const r = cols[k * 3]!
      const gg = cols[k * 3 + 1]!
      const b = cols[k * 3 + 2]!
      g.fillStyle = `rgb(${Math.round(25 + 230 * r)},${Math.round(25 + 230 * gg)},${Math.round(25 + 230 * b)})`
      g.fillRect(X(nm[k * 3]!) - 1.5, Y(nm[k * 3 + 1]!) - 1.5, 3, 3)
    }
    g.font = '600 10px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    for (const i of inputs()) {
      if (!i.where) continue
      const x = X(i.where.x)
      const y = Y(i.where.y)
      g.lineWidth = 3
      g.strokeStyle = COLORS[i.kind]!
      g.fillStyle = i.kind === 'button' && i.isDown() ? '#ffffff' : '#1b1f25'
      g.beginPath()
      g.arc(x, y, 11, 0, Math.PI * 2)
      g.fill()
      g.stroke()
      if (i.kind === 'rotary') {
        // The dot where the pattern's dot is: clockwise from 12 o'clock, 20 detents round.
        const a = (i.turns() / 20) * Math.PI * 2
        g.fillStyle = '#ffffff'
        g.beginPath()
        g.arc(x + 11 * Math.sin(a), y - 11 * Math.cos(a), 3, 0, Math.PI * 2)
        g.fill()
      }
      if (i.kind === 'analog' || i.kind === 'touch') {
        g.strokeStyle = '#ffffff'
        g.beginPath()
        g.arc(x, y, 11, -Math.PI / 2, -Math.PI / 2 + i.level() * Math.PI * 2)
        g.stroke()
      }
      g.fillStyle = i.kind === 'button' && i.isDown() ? '#000' : '#fff'
      g.fillText(i.name.replace(/^(\w)\w* /, '$1'), x, y)
    }
  }
  requestAnimationFrame(draw)
  return c
}
