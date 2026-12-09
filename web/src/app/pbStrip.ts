// The Pixelblaze's row in the top bar, above the emulator's (desktop app, when connected): its LEDs as a 1D strip,
// the pattern it plays, and its own brightness. The brightness changes live on the live view's connection and is
// not saved (no flash write while the live view streams; a saved change during the stream once left a Pixelblaze
// frozen), so after a power cut the Pixelblaze comes back at its saved brightness (Settings).

import { api, message } from './bridge.ts'
import { connection } from './connection.ts'
import { $ } from './dom.ts'
import { deviceSettingValue, setDeviceSettingValue } from './deviceSettings.ts'
import { keptSource } from './devicePatterns.ts'
import { liveDeviceStats, liveFrame } from './liveView.ts'
import { nowStats, storageLine } from './deviceStatsText.ts'

export { nowStats }
import { kindsOf } from './patternsTab.ts'
import { editorOpen, editorSource } from './pbEditor.ts'

const canvas = $<HTMLCanvasElement>('pbStrip1d')
const ctx = canvas.getContext('2d')!
let img: ImageData | null = null
let dragging = false
let sendTimer = 0
let shownFor = ''
let nameFor = '' // "id|name" the name and its 1D / 2D / 3D tags were shown for

/** The name of what the Pixelblaze plays, with the same 1D / 2D / 3D / Sound tags as the library (worked out from
 * its code: the Pixelblaze doesn't keep them). */
async function showName(id: string, name: string): Promise<void> {
  const key = `${id}|${name}`
  if (key === nameFor) return
  nameFor = key
  $('pbNowName').textContent = name
  const box = $('pbNowTags') // at the left end, where the emulator's row has its 1D button
  box.textContent = ''
  const open = editorOpen()
  const source = open && open.runId === id ? editorSource() : await keptSource(id).catch(() => undefined)
  if (nameFor !== key || !source) return
  for (const k of kindsOf(source)) {
    const tag = document.createElement('span')
    tag.className = 'tag kind k' + k
    tag.textContent = k
    box.append(tag)
  }
}

let statsAt = 0

/** Draw the Pixelblaze strip (each frame, while the strip shows). */
export function drawPbStrip(): void {
  const bar = $('pbNowBar')
  const on = connection.usable()
  if (bar.hidden === on) bar.hidden = !on
  if (!on) return
  const live = liveFrame()
  const dev = connection.device()!
  if (performance.now() - statsAt > 1000) {
    statsAt = performance.now()
    const st = liveDeviceStats()
    $('pbNowStats').textContent = nowStats(st)
    $('pbNowStats').title = st.uptime
      ? `Up ${Math.floor(st.uptime / 3_600_000)} h ${Math.floor(st.uptime / 60_000) % 60} min`
      : ''
    $('devStorage').textContent = storageLine(st)
  }
  void showName(dev.activeProgramId ?? '', dev.activeProgramName ?? '')
  if (!live) return
  const n = Math.max(1, live.colors.length / 3)
  if (canvas.width !== n || !img) {
    canvas.width = n
    canvas.height = 1
    img = ctx.createImageData(n, 1)
  }
  const d = img.data
  const c = live.colors
  for (let i = 0; i < n; i++) {
    d[i * 4] = Math.min(255, c[i * 3]! * 255)
    d[i * 4 + 1] = Math.min(255, c[i * 3 + 1]! * 255)
    d[i * 4 + 2] = Math.min(255, c[i * 3 + 2]! * 255)
    d[i * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  // Firmware 4 has a power switch apart from the brightness.
  const power = $('pbPower')
  const fw4 = dev.level === 'v4'
  if (power.hidden === fw4) power.hidden = !fw4
  if (fw4) {
    const on = deviceSettingValue('power') !== 0
    if (power.getAttribute('aria-pressed') !== String(on)) {
      power.setAttribute('aria-pressed', String(on))
      power.classList.toggle('off', !on)
    }
  }
  // The slider follows the Pixelblaze's brightness (read with its settings) unless it's being moved.
  const b = deviceSettingValue('brightness')
  const slider = $<HTMLInputElement>('pbBrightness')
  if (!dragging && typeof b === 'number' && (shownFor !== dev.address || Number(slider.value) !== b)) {
    slider.value = String(b)
    shownFor = dev.address
  }
}

async function sendBrightness(v: number): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  try {
    if (!(await api().device_live_send({ brightness: v }))) await api().device_brightness_now(dev.address, v)
  } catch (e) {
    $('pbBrightness').title = message(e)
  }
}

async function togglePower(): Promise<void> {
  const dev = connection.device()
  if (!dev) return
  const on = deviceSettingValue('power') === 0 // off now: turn it on
  setDeviceSettingValue('power', on ? 1 : 0)
  try {
    if (!(await api().device_live_send({ power: on ? 1 : 0 }))) await api().device_power(dev.address, on)
  } catch (e) {
    $('pbPower').title = message(e)
  }
}

export function setupPbStrip(): void {
  $('pbPower').addEventListener('click', () => void togglePower())
  const slider = $<HTMLInputElement>('pbBrightness')
  slider.addEventListener('pointerdown', () => (dragging = true))
  slider.addEventListener('input', () => {
    dragging = true
    if (sendTimer) return
    sendTimer = window.setTimeout(() => {
      sendTimer = 0
      void sendBrightness(Number(slider.value))
    }, 100) // at most ten a second while dragging
  })
  slider.addEventListener('change', () => {
    clearTimeout(sendTimer)
    sendTimer = 0
    void sendBrightness(Number(slider.value))
    setDeviceSettingValue('brightness', Number(slider.value))
    dragging = false
  })
}
