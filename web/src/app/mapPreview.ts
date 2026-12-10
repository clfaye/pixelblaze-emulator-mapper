// Mapper preview drawn the way the Pixelblaze web UI draws its own (fw 3.70), reimplemented from
// measurements of that page: a 266-unit square canvas, world-unit coordinates (0..65535 per axis),
// a scrolling rainbow along the strip with a travelling highlight, gamma 1/2.2 on colors, flat
// gradient dots for 2D maps, and for 3D maps additive dots sized by perspective (scaled 0.8 about
// the world center, focal length 384). The device's camera (rotate X then Z, makeProjector) tumbles
// a y-up map when dragged, so the preview uses an orbit camera about the vertical axis instead.

const VIEW = 266
const FOCAL = 384
const GAMMA = new Uint8Array(256)
for (let i = 0; i < 256; i++) GAMMA[i] = Math.round(255 * Math.pow(i / 255, 1 / 2.2))

/** The preview's look, as firmware 4's "Preview settings" adjust it (previewSettings.ts); the defaults are the
 * device's own. Shared by every map preview in the app. */
export const PREVIEW_DEFAULTS = {
  huePeriodMs: 3600, // the rainbow's hue cycle
  unlit: 64, // grey level (0..255, drawn as is) of a point the colour frame doesn't reach
  dotScale2d: 425,
  dotMid2dStop: 0.4,
  dotMid2dAlpha: 0.8,
  modelScale: 0.8,
  dotScale3d: 512,
  dotMid3dStop: 0.15,
  dotMid3dAlpha: 0.25,
  focalLength: FOCAL,
  scalePow: 1.5,
  spinXPeriodMs: 20000, // the slow nod (tilt back and forth) while it spins
  spinZPeriodMs: 25000, // a full turn about the vertical axis
  dragRadPerPx: 0.01,
}
export type PreviewSettings = typeof PREVIEW_DEFAULTS
export const PREVIEW: PreviewSettings = { ...PREVIEW_DEFAULTS }

/**
 * The auto-spin's camera at a moment: a full turn about the vertical axis every Spin Z period, and a nod of the
 * tilt (pitch) about 0.3 rad, one back-and-forth every Spin X period, as firmware 4's preview tilts while it spins.
 */
export function spinAngles(now: number, spinZPeriodMs: number, spinXPeriodMs: number): [number, number] {
  const z = Math.max(1, spinZPeriodMs),
    x = Math.max(1, spinXPeriodMs)
  return [(2 * Math.PI * (now % z)) / z, 0.3 + Math.sin((2 * Math.PI * (now % x)) / x) / 6]
}

/**
 * The colour of point ``i`` from a frame of r, g, b values (0..1) as an rgb triple: gamma-corrected like the
 * device's preview, or, for a point past the end of the frame (a map longer than the strip), the Unlit level as is
 * (firmware 4 draws those rgba(unlit, unlit, unlit)).
 */
export function framePointRgb(frame: ArrayLike<number>, i: number, unlit: number): [number, number, number] {
  if (i * 3 + 2 >= frame.length) {
    const u = Math.max(0, Math.min(255, Math.round(unlit)))
    return [u, u, u]
  }
  const g = (v: number) => GAMMA[Math.max(0, Math.min(255, Math.floor(v * 255)))]!
  return [g(frame[i * 3]!), g(frame[i * 3 + 1]!), g(frame[i * 3 + 2]!)]
}

type Mat = number[] // 16 values; a point maps as x*m0 + y*m4 + z*m8 + m12 (translation in m12..m14)

const translate = (x: number, y: number, z: number): Mat => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]
const scale = (s: number): Mat => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]
const rotX = (a: number): Mat => {
  const c = Math.cos(a),
    s = Math.sin(a)
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0, 0, 0, 0, 1]
}
const rotZ = (a: number): Mat => {
  const c = Math.cos(a),
    s = Math.sin(a)
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
}
function apply(m: Mat, x: number, y: number, z: number): [number, number, number] {
  return [
    x * m[0] + y * m[4] + z * m[8] + m[12],
    x * m[1] + y * m[5] + z * m[9] + m[13],
    x * m[2] + y * m[6] + z * m[10] + m[14],
  ]
}
/** a then b in the device's chaining: each row of b is transformed by a. */
function chain(a: Mat, b: Mat): Mat {
  const out: number[] = []
  for (let r = 0; r < 4; r++) {
    const x = b[r * 4],
      y = b[r * 4 + 1],
      z = b[r * 4 + 2],
      w = b[r * 4 + 3]
    out.push(
      x * a[0] + y * a[4] + z * a[8] + w * a[12],
      x * a[1] + y * a[5] + z * a[9] + w * a[13],
      x * a[2] + y * a[6] + z * a[10] + w * a[14],
      x * a[3] + y * a[7] + z * a[11] + w * a[15]
    )
  }
  return out
}

/** The device's 3D preview projection: world*256 coords -> [screenX, screenY, perspective] in a 266 view. */
export function makeProjector(
  rotateX: number,
  rotateZ: number,
  roll = 0
): (x: number, y: number, z: number) => [number, number, number] {
  // roll (ours, 0 on the device) turns the picture in the screen plane after the device's two
  // rotations; only the Left/Right view buttons need it to stand a side view upright.
  const m = [
    translate(128, 128, 128),
    rotZ(roll),
    rotX(rotateX),
    rotZ(rotateZ),
    scale(0.8),
    translate(-128, -128, -128),
  ].reduce(chain)
  return (x, y, z) => {
    const e = apply(m, x, y, z)
    const t = FOCAL / (e[2] + FOCAL)
    return [(e[0] - 128) * t + 128, (e[1] - 128) * t + 128, t]
  }
}

/**
 * Orbit camera for y-up maps (x right, y up, z toward the front): turn the map by `yaw` about its
 * vertical axis, then tip it by `pitch` about the screen's horizontal axis (positive: the top comes
 * toward you). yaw 0, pitch 0 is the Front view. Same output and perspective as makeProjector.
 */
export function makeOrbitProjector(
  yaw: number,
  pitch: number,
  modelScale = 0.8,
  focal = FOCAL
): (x: number, y: number, z: number) => [number, number, number] {
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch)
  return (x, y, z) => {
    const vx = x - 128,
      vy = y - 128,
      vz = z - 128
    // about y (yaw), then about x (pitch)
    const ax = vx * cy + vz * sy,
      az = -vx * sy + vz * cy
    const by = vy * cp - az * sp,
      bz = vy * sp + az * cp
    // screen: x right, y down; depth grows away from the viewer
    const e0 = 128 + modelScale * ax,
      e1 = 128 - modelScale * by,
      e2 = 128 - modelScale * bz
    const t = focal / (e2 + focal)
    return [(e0 - 128) * t + 128, (e1 - 128) * t + 128, t]
  }
}

function hsv(h: number, s: number, v: number): [number, number, number] {
  h = h - Math.floor(h)
  const i = Math.floor(h * 6),
    f = h * 6 - i
  const p = v * (1 - s),
    q = v * (1 - f * s),
    t = v * (1 - (1 - f) * s)
  switch (i % 6) {
    case 0:
      return [v, t, p]
    case 1:
      return [q, v, p]
    case 2:
      return [p, v, t]
    case 3:
      return [p, q, v]
    case 4:
      return [t, p, v]
    default:
      return [v, p, q]
  }
}

export class MapPreview {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  // Orbit camera (see makeOrbitProjector): spins slowly on its own until you press on the preview.
  // Dragging left/right turns the map about its vertical axis, up/down tips it toward or away from
  // you, like grabbing it (0.01 rad per pixel); double-click starts the spin again.
  yaw = 0.35
  pitch = 0.3
  autoSpin = true

  /** Axis-aligned views as [yaw, pitch]. Pixelblaze 3D axes: x right, y up, z toward the front. */
  static VIEWS: Record<string, [number, number]> = {
    front: [0, 0],
    back: [Math.PI, 0],
    top: [0, 0.5 * Math.PI],
    bottom: [0, -0.5 * Math.PI],
    right: [-0.5 * Math.PI, 0],
    left: [0.5 * Math.PI, 0],
  }

  /** The view button last chosen, until the user drags or starts the spin. */
  view: string | null = null

  setView(name: string): void {
    const v = MapPreview.VIEWS[name]
    if (!v) return
    this.autoSpin = false
    this.view = name
    ;[this.yaw, this.pitch] = v
  }

  spin(): void {
    this.autoSpin = true
    this.view = null
  }
  private dragging = false
  private lastX = 0
  private lastY = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true
      this.autoSpin = false
      this.lastX = e.clientX
      this.lastY = e.clientY
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return
      if (e.clientX !== this.lastX || e.clientY !== this.lastY) this.view = null
      const k = PREVIEW.dragRadPerPx
      this.yaw += k * (e.clientX - this.lastX)
      this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + k * (e.clientY - this.lastY)))
      this.lastX = e.clientX
      this.lastY = e.clientY
    })
    const end = () => (this.dragging = false)
    canvas.addEventListener('pointerup', end)
    canvas.addEventListener('pointercancel', end)
    canvas.addEventListener('dblclick', () => this.spin())
  }

  /** Auto-spin: a full turn about the vertical axis every Spin Z period, nodding every Spin X period. */
  private updateSpin(now: number): void {
    if (!this.autoSpin) return
    ;[this.yaw, this.pitch] = spinAngles(now, PREVIEW.spinZPeriodMs, PREVIEW.spinXPeriodMs)
  }

  /**
   * world: per point [x, y, z] in world units (0..1, as the emulator normalizes them);
   * dims: 2 or 3; ratio: smallest/largest raw extent across the map's axes.
   */
  draw(world: Float64Array, count: number, dims: number, ratio: number, now: number, pattern?: Float32Array): void {
    const c = this.canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const size = Math.max(1, Math.round(c.clientWidth * dpr))
    if (c.width !== size || c.height !== size) {
      c.width = size
      c.height = size
    }
    const ctx = this.ctx
    ctx.setTransform(size / VIEW, 0, 0, size / VIEW, 0, 0)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = 'rgb(0,0,0)'
    ctx.fillRect(0, 0, VIEW, VIEW)
    if (!count || dims < 2) return
    // Rainbow along the map, one hue cycle per 3.6 s, as the device's Mapper does; or, when given,
    // the running pattern's colors (no travelling pulse then, as the device does for live data).
    const color = pattern
      ? (i: number, alpha: number) => {
          const [r, g, b] = framePointRgb(pattern, i, PREVIEW.unlit)
          return `rgba(${r},${g},${b},${alpha})`
        }
      : (i: number, alpha: number) => {
          const [r, g, b] = hsv(now / PREVIEW.huePeriodMs + i / count, 1, 1)
          return `rgba(${GAMMA[Math.round(r * 255)]},${GAMMA[Math.round(g * 255)]},${GAMMA[Math.round(b * 255)]},${alpha})`
        }
    const pulseOn = !pattern
    const raw = (i: number, d: number) => Math.round(world[i * 3 + d] * 65536) / 256 // 0..256
    if (dims === 2) {
      const p = (Math.sqrt(ratio) * PREVIEW.dotScale2d) / Math.sqrt(count)
      for (let i = 0; i < count; i++) {
        const x = raw(i, 0) + 5,
          y = raw(i, 1) + 5
        const pulse = !pulseOn
          ? 0
          : Math.pow((1 + Math.sin(now / (count + 500) - (i / count) * Math.PI * 2)) / 2, count)
        const grad = ctx.createRadialGradient(x, y, (pulse * p) / 4, x, y, p / 2)
        grad.addColorStop(0, color(i, 1))
        grad.addColorStop(PREVIEW.dotMid2dStop, color(i, PREVIEW.dotMid2dAlpha))
        grad.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = grad
        ctx.fillRect(x - p / 2, y - p / 2, p, p)
      }
      if (this.labels) this.drawLabels(count, (i) => [raw(i, 0) + 5, raw(i, 1) + 5])
      return
    }
    const p = ((Math.sqrt(ratio) * PREVIEW.dotScale3d) / Math.sqrt(count)) * 1.5
    this.updateSpin(now)
    const project = makeOrbitProjector(this.yaw, this.pitch, PREVIEW.modelScale, PREVIEW.focalLength)
    const line = (a: [number, number, number], b: [number, number, number], style: string, label?: string) => {
      const pa = project(...a),
        pb = project(...b)
      ctx.lineWidth = 1
      ctx.strokeStyle = style
      ctx.beginPath()
      ctx.moveTo(pa[0], pa[1])
      ctx.lineTo(pb[0], pb[1])
      ctx.stroke()
      if (label) {
        const pl = project(b[0] * 1.1, b[1] * 1.1, b[2] * 1.1)
        ctx.fillStyle = style
        // Same font string as the device; "sans" isn't a generic family, so browsers fall back to
        // their default (usually serif) font, which is what the device page shows.
        ctx.font = 'bold 12pt sans'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label, pl[0], pl[1])
      }
    }
    line([0, 0, 0], [128, 0, 0], 'red', 'x')
    line([0, 0, 0], [0, 128, 0], 'green', 'y')
    line([0, 0, 0], [0, 0, 128], 'blue', 'z')
    line([128, 128, 120], [128, 128, 136], '#444')
    line([128, 120, 128], [128, 136, 128], '#444')
    line([120, 128, 128], [136, 128, 128], '#444')
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < count; i++) {
      const [x, y, tRaw] = project(raw(i, 0), raw(i, 1), raw(i, 2))
      const t = Math.pow(tRaw, PREVIEW.scalePow)
      const pulse = !pulseOn
        ? 0
        : Math.pow((1 + Math.sin(now / (10 * count + 1500) - (i / count) * Math.PI * 2)) / 2, count)
      const grad = ctx.createRadialGradient(x, y, ((pulse * p) / 4) * t, x, y, (p / 2) * t)
      grad.addColorStop(0, color(i, 1))
      grad.addColorStop(PREVIEW.dotMid3dStop, color(i, PREVIEW.dotMid3dAlpha))
      grad.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = grad
      ctx.fillRect(x - (p / 2) * t, y - (p / 2) * t, p * t, p * t)
    }
    ctx.globalCompositeOperation = 'source-over'
    if (this.labels)
      this.drawLabels(count, (i) => {
        const [x, y] = project(raw(i, 0), raw(i, 1), raw(i, 2))
        return [x, y]
      })
  }

  /** Number labels on the first and last LED and every 10% between, so the strip's run can be followed. */
  labels = true

  private drawLabels(count: number, at: (i: number) => [number, number]): void {
    const ctx = this.ctx
    const marks = new Set<number>([0, count - 1])
    for (let k = 1; k < 10; k++) marks.add(Math.round((count * k) / 10))
    ctx.font = 'bold 7px sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    for (const i of [...marks].sort((a, b) => a - b)) {
      if (i < 0 || i >= count) continue
      const [x, y] = at(i)
      const end = i === 0 || i === count - 1
      ctx.strokeStyle = end ? '#ffd24a' : 'rgba(255,255,255,0.85)'
      ctx.lineWidth = 0.8
      ctx.beginPath()
      ctx.arc(x, y, end ? 3.2 : 2.4, 0, Math.PI * 2)
      ctx.stroke()
      // pattern index (0-based, as `index` in render functions)
      const text = String(i)
      ctx.lineWidth = 2.2
      ctx.strokeStyle = 'rgba(0,0,0,0.9)'
      ctx.strokeText(text, x + 4, y - 4)
      ctx.fillStyle = end ? '#ffd24a' : '#ffffff'
      ctx.fillText(text, x + 4, y - 4)
    }
  }
}
