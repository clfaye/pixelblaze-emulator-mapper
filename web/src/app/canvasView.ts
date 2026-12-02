// Canvas renderer for emulated pixels: strip rows (1D), flat map (2D), or an orbit view (3D).
// No dependencies, so the standalone page stays a single file that works offline.

export interface ViewOptions {
  view: '1d' | '2d' | '3d'
  dotScale: number // 0.3 .. 2
  gamma: boolean // brighten dim values to look more like LEDs than a monitor
  showOff: boolean // draw unlit pixels as faint dots
  axes?: boolean // draw labelled x / y / z axes (Mapper preview)
}

export class CanvasView {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  yaw = 0.6
  pitch = 0.35
  zoom = 1
  private points = new Float64Array(0) // normalized 0..1 x, y, z per pixel
  private count = 0
  private dragging = false
  private lastX = 0
  private lastY = 0
  private lut = new Uint8Array(256)

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D is not available')
    this.ctx = ctx
    canvas.addEventListener('pointerdown', (e) => {
      this.dragging = true
      this.lastX = e.clientX
      this.lastY = e.clientY
      canvas.setPointerCapture(e.pointerId)
    })
    canvas.addEventListener('pointermove', (e) => {
      if (!this.dragging) return
      this.yaw += (e.clientX - this.lastX) * 0.01
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + (e.clientY - this.lastY) * 0.01))
      this.lastX = e.clientX
      this.lastY = e.clientY
    })
    const end = () => {
      this.dragging = false
    }
    canvas.addEventListener('pointerup', end)
    canvas.addEventListener('pointercancel', end)
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        this.zoom = Math.max(0.3, Math.min(5, this.zoom * Math.exp(-e.deltaY * 0.001)))
      },
      { passive: false }
    )
    this.setGamma(true)
  }

  setGamma(on: boolean): void {
    for (let i = 0; i < 256; i++) this.lut[i] = Math.round(255 * Math.pow(i / 255, on ? 1 / 2.2 : 1))
  }

  /** Raw map points in any units (or null for a strip); normalized here for display only. */
  setPoints(map: number[][] | null, count: number): void {
    this.count = count
    const pts = new Float64Array(count * 3)
    if (map) {
      const lo = [Infinity, Infinity, Infinity]
      const hi = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < Math.min(count, map.length); i++)
        for (let d = 0; d < 3; d++) {
          const v = map[i][d] ?? 0
          lo[d] = Math.min(lo[d], v)
          hi[d] = Math.max(hi[d], v)
        }
      const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-9)
      for (let i = 0; i < Math.min(count, map.length); i++)
        for (let d = 0; d < 3; d++) {
          const mid = (lo[d] + hi[d]) / 2
          pts[i * 3 + d] = ((map[i][d] ?? 0) - mid) / span
        }
      // Half extents in display units, for drawing axes from the map's minimum corner.
      this.half = [0, 1, 2].map((d) => (Number.isFinite(hi[d] - lo[d]) ? (hi[d] - lo[d]) / 2 / span : 0))
    } else {
      this.half = [0, 0, 0]
    }
    this.points = pts
  }

  private half = [0, 0, 0]

  draw(colors: Float32Array, opts: ViewOptions): void {
    const c = this.canvas
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = Math.max(1, Math.round(c.clientWidth * dpr))
    const h = Math.max(1, Math.round(c.clientHeight * dpr))
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
    }
    const ctx = this.ctx
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#07080a'
    ctx.fillRect(0, 0, w, h)
    const n = this.count
    if (!n) return
    // Screen positions + depth
    const sx = new Float64Array(n)
    const sy = new Float64Array(n)
    const depth = new Float64Array(n)
    let radius: number
    let project: ((x: number, y: number, z: number) => [number, number]) | null = null
    if (opts.view === '1d') {
      const cols = Math.max(1, Math.ceil(Math.sqrt((n * w) / h)))
      const rows = Math.ceil(n / cols)
      const cell = Math.min(w / cols, h / rows)
      const ox = (w - cell * cols) / 2
      const oy = (h - cell * rows) / 2
      for (let i = 0; i < n; i++) {
        sx[i] = ox + ((i % cols) + 0.5) * cell
        sy[i] = oy + (Math.floor(i / cols) + 0.5) * cell
      }
      radius = cell * 0.36
    } else {
      // Leave room around the map for the axes when they're drawn (Mapper preview).
      const size = Math.min(w, h) * (opts.axes ? 0.66 : 0.86) * this.zoom
      const P = this.points
      const cy = Math.cos(this.yaw),
        syw = Math.sin(this.yaw)
      const cp = Math.cos(this.pitch),
        sp = Math.sin(this.pitch)
      const is3d = opts.view === '3d'
      let lastDepth = 0
      project = (x: number, y: number, z: number): [number, number] => {
        if (!is3d) return [w / 2 + x * size, h / 2 + y * size]
        // Like the device's 3D preview: x right, y up, z toward the viewer (2D maps, above, stay y-down).
        const yu = y
        const zv = -z
        const x1 = x * cy + zv * syw
        const z1 = -x * syw + zv * cy
        const y1 = yu * cp - z1 * sp
        const z2 = yu * sp + z1 * cp
        const persp = 2.6 / (2.6 + z2)
        lastDepth = z2
        return [w / 2 + x1 * size * persp, h / 2 - y1 * size * persp]
      }
      for (let i = 0; i < n; i++) {
        const [px, py] = project(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])
        sx[i] = px
        sy[i] = py
        depth[i] = lastDepth
      }
      // Dot size from typical spacing
      const area = (size * size) / Math.max(1, n)
      radius = Math.max(1.5, Math.min(size * 0.05, Math.sqrt(area) * (opts.view === '3d' ? 0.22 : 0.38)))
    }
    radius *= opts.dotScale
    const order = Array.from({ length: n }, (_, i) => i)
    if (opts.view === '3d') order.sort((a, b) => depth[b] - depth[a])
    const lut = this.lut
    if (opts.showOff) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)'
      for (const i of order) {
        ctx.beginPath()
        ctx.arc(sx[i], sy[i], radius * 0.6, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.globalCompositeOperation = 'lighter'
    for (const i of order) {
      const r = lut[Math.min(255, Math.floor(colors[i * 3] * 255))]
      const g = lut[Math.min(255, Math.floor(colors[i * 3 + 1] * 255))]
      const b = lut[Math.min(255, Math.floor(colors[i * 3 + 2] * 255))]
      if (r + g + b < 3) continue
      ctx.fillStyle = `rgba(${r},${g},${b},0.22)`
      ctx.beginPath()
      ctx.arc(sx[i], sy[i], radius * 2.1, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.beginPath()
      ctx.arc(sx[i], sy[i], radius, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    if (opts.axes && project) this.drawAxes(project, opts.view === '3d', dpr)
  }

  /** x (red), y (green, pointing down as in Pixelblaze maps) and z (blue) from the map's minimum corner. */
  private drawAxes(project: (x: number, y: number, z: number) => [number, number], is3d: boolean, dpr: number): void {
    const ctx = this.ctx
    const [hx, hy, hz] = this.half
    const o: [number, number, number] = [-hx, -hy, is3d ? -hz : 0]
    const len = Math.max(hx, hy, hz) * 2 * 0.55 || 0.3
    // Thin, deep primaries with serif labels, like the device's Mapper preview.
    const axes: [string, string, [number, number, number]][] = [
      ['x', '#d00000', [o[0] + len, o[1], o[2]]],
      ['y', '#008a00', [o[0], o[1] + len, o[2]]],
    ]
    if (is3d) axes.push(['z', '#1a1aff', [o[0], o[1], o[2] + len]])
    const [ox, oy] = project(...o)
    ctx.lineWidth = 1 * dpr
    ctx.font = `bold ${15 * dpr}px Georgia, "Times New Roman", serif`
    // small "+" at the world center
    const [cx, cy] = project(0, 0, 0)
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'
    ctx.beginPath()
    ctx.moveTo(cx - 4 * dpr, cy)
    ctx.lineTo(cx + 4 * dpr, cy)
    ctx.moveTo(cx, cy - 4 * dpr)
    ctx.lineTo(cx, cy + 4 * dpr)
    ctx.stroke()
    for (const [label, color, end] of axes) {
      const [ex, ey] = project(...end)
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.moveTo(ox, oy)
      ctx.lineTo(ex, ey)
      ctx.stroke()
      ctx.fillStyle = color
      ctx.fillText(label, ex + 3 * dpr, ey + 4 * dpr)
    }
  }
}
