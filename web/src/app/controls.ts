// Pattern controls (sliders, pickers...) shared by the Patterns, Edit and Mapper tabs, and Vars Watch.

import type { ControlInfo } from '../engine/index.ts'
import { $, el } from './dom.ts'
import { emu, rt } from './runtime.ts'
import { save, state } from './state.ts'
import { schedulePreview } from './thumbs.ts'

export const outputs: { info: ControlInfo; el: HTMLElement }[] = []
export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}
export function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) =>
        Math.round(Math.max(0, Math.min(1, v)) * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  )
}
export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b),
    d = mx - mn
  let h = 0
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6
    else if (mx === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h /= 6
    if (h < 0) h += 1
  }
  return [h, mx ? d / mx : 0, mx]
}
export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h * 6) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return rgbToHex(f(5), f(3), f(1))
}

export function controlKey(): string {
  return rt.editorLive ? 'editor' : (state.activeId ?? 'none')
}

export function buildControls(boxId: string): void {
  const box = $(boxId)
  box.innerHTML = ''
  const list = emu.controls
  if (!list.length) {
    box.append(
      el('p', {
        cls: 'muted small',
        innerHTML: 'No controls. Export functions like <code>sliderSpeed(v)</code> to add some.',
      })
    )
    return
  }
  const key = controlKey()
  const saved = (state.controls[key] ??= {})
  for (const c of list) {
    const row = el('label', { cls: 'control' })
    row.append(el('span', { textContent: c.label, title: c.name }))
    const val = el('span', { cls: 'val' })
    const send = (...args: number[]) => {
      saved[c.name] = args
      save()
      if (key !== 'editor') schedulePreview(key) // the preview uses these settings
      try {
        emu.callControl(c.name, ...args)
      } catch (e) {
        rt.runtimeError = (e as Error).message
      }
      // keep the other copies of this control in sync
      syncControlInputs(c.name, args)
    }
    const prev = saved[c.name]
    if (c.kind === 'slider') {
      const input = el('input', { type: 'range', min: '0', max: '1', step: '0.001', value: String(prev?.[0] ?? 0) })
      input.dataset.ctl = c.name
      val.textContent = (prev?.[0] ?? 0).toFixed(2)
      input.addEventListener('input', () => send(Number(input.value)))
      row.append(input, val)
    } else if (c.kind === 'hsvPicker' || c.kind === 'rgbPicker') {
      const start = prev
        ? c.kind === 'hsvPicker'
          ? hsvToHex(prev[0], prev[1], prev[2])
          : rgbToHex(prev[0], prev[1], prev[2])
        : '#ff0000'
      const input = el('input', { type: 'color', value: start })
      input.dataset.ctl = c.name
      input.addEventListener('input', () => {
        const rgb = hexToRgb(input.value)
        send(...(c.kind === 'hsvPicker' ? rgbToHsv(...rgb) : rgb))
      })
      row.append(input, val)
    } else if (c.kind === 'toggle') {
      const input = el('input', { type: 'checkbox', checked: (prev?.[0] ?? 0) > 0 })
      input.dataset.ctl = c.name
      input.addEventListener('change', () => send(input.checked ? 1 : 0))
      row.append(input, val)
    } else if (c.kind === 'inputNumber') {
      const input = el('input', { type: 'number', step: 'any', value: String(prev?.[0] ?? 0) })
      input.dataset.ctl = c.name
      input.addEventListener('change', () => send(Number(input.value) || 0))
      row.append(input, val)
    } else if (c.kind === 'trigger') {
      const b = el('button', { cls: 'btn xs', type: 'button', textContent: 'Trigger' })
      b.addEventListener('click', (ev) => {
        ev.preventDefault()
        send()
      })
      row.append(b, val)
    } else {
      const out = c.kind === 'gauge' ? el('div', { cls: 'gauge' }, el('div')) : el('span', { cls: 'val' })
      outputs.push({ info: c, el: out })
      row.append(out, c.kind === 'gauge' ? val : el('span'))
      if (c.kind === 'gauge') outputs.push({ info: { ...c, kind: 'showNumber' }, el: val })
    }
    box.append(row)
  }
}
export function syncControlInputs(name: string, args: number[]): void {
  for (const input of document.querySelectorAll<HTMLInputElement>(`input[data-ctl="${CSS.escape(name)}"]`)) {
    if (input.type === 'range') {
      input.value = String(args[0])
      const v = input.parentElement?.querySelector('.val')
      if (v) v.textContent = args[0].toFixed(2)
    } else if (input.type === 'checkbox') input.checked = args[0] > 0
    else if (input.type === 'number') input.value = String(args[0])
  }
}
export function rebuildAllControls(): void {
  outputs.length = 0
  buildControls('patternControls')
  buildControls('editControls')
  buildControls('mapControls')
  $('patternControlsCard').hidden = !emu.controls.length
}

export function varsTable(): string {
  const names = emu.exportedVars
  if (!names.length)
    return '<p class="muted small">No exported variables. Use <code>export var</code> to watch one.</p>'
  const fmt = (v: number) => (Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(4))
  const rows = names.map((n) => {
    const v = emu.getVar(n)
    const text = Array.isArray(v)
      ? `[${v.length}] ${v.slice(0, 8).map(fmt).join(', ')}${v.length > 8 ? ', …' : ''}`
      : fmt(v ?? 0)
    return `<tr><td>${n}</td><td>${text}</td></tr>`
  })
  return `<table class="vars"><tr><th>Name</th><th>Value</th></tr>${rows.join('')}</table>`
}
$('varsToggle').addEventListener('click', () => {
  rt.varsEnabled = !rt.varsEnabled
  $('varsToggle').textContent = rt.varsEnabled ? 'Enabled' : 'Enable'
  $('varsToggle').className = 'btn xs ' + (rt.varsEnabled ? 'success' : '')
  if (!rt.varsEnabled) $('vars').innerHTML = ''
})
export function updateReadouts(): void {
  for (const o of outputs) {
    let v = 0
    try {
      v = emu.callControl(o.info.name)
    } catch {
      /* ignore */
    }
    if (o.el.classList.contains('gauge'))
      (o.el.firstElementChild as HTMLElement).style.width = `${Math.max(0, Math.min(1, v)) * 100}%`
    else o.el.textContent = Math.abs(v) >= 1000 ? v.toFixed(1) : v.toFixed(3)
  }
  if (rt.currentTab === 'edit' && rt.varsEnabled) $('vars').innerHTML = varsTable()
}
