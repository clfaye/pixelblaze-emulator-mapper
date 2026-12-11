// Firmware 4's two small panels in the header, for the picked Pixelblaze:
// - the brightness panel (click the ☀ next to the brightness slider): a number box, then which of Override, Power and
//   Brightness decides the output, the Max brightness limit and the Output that results;
// - the status menu (the ▾ at the right end): status, firmware, frame rate, free pattern memory and storage,
//   expansion boards, group sync, node id, the other Pixelblazes it hears (click one to pick it), and Support
//   Pixelblaze. Read from the device's settings (deviceSettings.ts) and what the live view hears (liveView.ts).

import { type DevicePeer, api } from './bridge.ts'
import { connection } from './connection.ts'
import { pickPixelblaze } from './deviceBar.ts'
import { deviceSettingValue } from './deviceSettings.ts'
import { $, el } from './dom.ts'
import { liveDeviceStats } from './liveView.ts'
import { onTargetChange, target } from './target.ts'
import { brightnessRows } from './brightnessText.ts'

/** A size as firmware 4's status menu writes it ("10.00 KB"). */
const size = (b: number): string =>
  b < 1024 ? `${b} Bytes` : b < 1048576 ? `${(b / 1024).toFixed(2)} KB` : `${(b / 1048576).toFixed(2)} MB`
const EXPANSION: [number, string][] = [
  [1, 'Sensor board'],
  [2, '6-axis'],
]

let openPanel: HTMLElement | null = null

function closePanels(): void {
  openPanel?.remove()
  openPanel = null
}

function popover(anchor: HTMLElement, cls: string): HTMLElement {
  closePanels()
  const box = el('div', { cls: 'hdrpanel ' + cls })
  box.setAttribute('role', 'dialog')
  const r = anchor.getBoundingClientRect()
  box.style.top = `${r.bottom + 6}px`
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - 260, r.left - 40))}px`
  document.body.append(box)
  openPanel = box
  return box
}

function showBrightness(anchor: HTMLElement): void {
  const slider = $<HTMLInputElement>('pbBrightness')
  const box = popover(anchor, 'brightpanel')
  const num = el('input', {
    type: 'number',
    min: '0',
    max: '100',
    step: '1',
    value: String(Math.round(Number(slider.value) * 100)),
  })
  num.setAttribute('aria-label', 'Brightness, percent')
  const grid = el('div', { cls: 'hdrgrid' })
  const draw = () => {
    const o = deviceSettingValue('brightnessOverride')
    const rows = brightnessRows(
      Number(slider.value),
      typeof o === 'number' ? o : null,
      deviceSettingValue('power') !== 0,
      Number(deviceSettingValue('maxBrightness') ?? 100)
    )
    grid.replaceChildren(
      ...rows.flatMap((x) => [
        el('span', { cls: 'dot' + (x.decides ? ' on' : x.active && x.label !== 'Output' ? '' : ' none') }),
        el('span', { cls: x.decides || x.label === 'Output' ? 'strong' : '', textContent: x.label }),
        el('span', { cls: 'r' + (x.decides || x.label === 'Output' ? ' strong' : ''), textContent: x.value }),
      ])
    )
  }
  num.addEventListener('input', () => {
    const v = Math.max(0, Math.min(100, Number(num.value)))
    if (!Number.isFinite(v)) return
    slider.value = String(v / 100)
    slider.dispatchEvent(new Event('input'))
    draw()
  })
  num.addEventListener('change', () => slider.dispatchEvent(new Event('change')))
  box.append(num, grid)
  draw()
  num.focus()
}

function row(label: string, value: string | HTMLElement): HTMLElement[] {
  return [el('dt', { textContent: label }), typeof value === 'string' ? el('dd', { textContent: value }) : value]
}

function showStatus(anchor: HTMLElement): void {
  const dev = connection.device()
  if (!dev) return
  const box = popover(anchor, 'statuspanel')
  box.style.left = `${Math.max(8, window.innerWidth - 280)}px`
  const s = liveDeviceStats()
  const exp = s.exp ?? 0
  const leader = Number(deviceSettingValue('leaderId') ?? 0)
  const peers = el('dd', { textContent: 'Looking…' })
  const list = el(
    'dl',
    { cls: 'hdrdl' },
    ...row('Status', connection.error() ? `Problem: ${connection.error()}` : 'Connected'),
    ...row('Firmware', `v${dev.firmware}`),
    ...row('FPS', s.fps !== undefined ? s.fps.toFixed(2) : '--'),
    // As firmware 4 shows them: the status message's mem and storageSize, each as "free".
    ...row('Memory', s.mem !== undefined ? `${size(s.mem)} free` : '--'),
    ...row('Storage', s.storageSize !== undefined ? `${size(s.storageSize)} free` : '--'),
    ...row(
      'Expansion',
      EXPANSION.filter(([bit]) => exp & bit)
        .map(([, n]) => n)
        .join(', ') || 'None'
    ),
    ...row('Group', leader ? `Following ${leader}` : 'Solo'),
    ...row('Node ID', String(deviceSettingValue('nodeId') ?? 0)),
    ...row('Peers', peers)
  )
  const support = el('details', { cls: 'hdrsupport' })
  support.append(
    el('summary', { textContent: '♥ Support Pixelblaze' }),
    el('p', {
      cls: 'small',
      textContent: 'Pixelblaze v4 is a free upgrade for all of your v3 hardware! Ways to help:',
    }),
    link('https://shop.electromage.com', 'Buy Pixelblaze hardware'),
    link('https://www.paypal.com/donate/?hosted_button_id=RKZH7J5ESKZ8W', 'Donate via PayPal')
  )
  box.append(list, support)
  void api()
    .device_peers(dev.address)
    .then((got: DevicePeer[]) => {
      peers.replaceChildren()
      if (!got.length) peers.textContent = 'None heard'
      for (const p of got) {
        const b = el('button', { cls: 'linkbtn', type: 'button', textContent: p.name || p.address })
        b.title = `Pick ${p.name || p.address} (${p.address}) in the menu at the top left`
        b.addEventListener('click', () => {
          closePanels()
          void pickPixelblaze(p.address)
        })
        peers.append(b)
      }
    })
    .catch(() => (peers.textContent = '--'))
}

function link(href: string, text: string): HTMLElement {
  const a = el('a', { href, textContent: text })
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return el('div', { cls: 'small' }, a)
}

export function setupHeaderPanels(): void {
  const bulb = document.querySelector<HTMLElement>('#pbNowBar .bulb, .nowbar .bulb')
  if (bulb) {
    bulb.classList.add('clickable')
    bulb.setAttribute('role', 'button')
    bulb.tabIndex = 0
    bulb.removeAttribute('aria-hidden')
    bulb.setAttribute('aria-label', 'Brightness details')
    bulb.title = 'Brightness details: what decides how bright the LEDs are'
    const open = (e: Event) => {
      e.stopPropagation()
      if (openPanel?.classList.contains('brightpanel')) return closePanels()
      if (target() === 'pixelblaze' && connection.usable()) showBrightness(bulb)
    }
    bulb.addEventListener('click', open)
    bulb.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') open(e)
    })
  }
  const right = document.querySelector<HTMLElement>('.navright')
  if (right) {
    const btn = el('button', { cls: 'statusbtn', type: 'button', textContent: '▾' })
    btn.title = 'Status: firmware, memory, storage, group sync and other Pixelblazes'
    btn.setAttribute('aria-label', 'Pixelblaze status')
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      if (openPanel?.classList.contains('statuspanel')) return closePanels()
      showStatus(btn)
    })
    right.append(btn)
    const show = () => (btn.hidden = !(target() === 'pixelblaze' && connection.usable()))
    onTargetChange(show)
    connection.onChange(show)
    show()
  }
  document.addEventListener('click', (e) => {
    if (openPanel && !e.composedPath().includes(openPanel)) closePanels()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePanels()
  })
  onTargetChange(closePanels)
}
