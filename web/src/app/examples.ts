// Small original example patterns for the emulator (each runs on a real Pixelblaze too).

export interface ExamplePattern {
  name: string
  layout: 'strip' | 'matrix' | 'cube' | 'any'
  source: string
}

export const EXAMPLES: ExamplePattern[] = [
  {
    name: 'Rainbow sweep',
    layout: 'strip',
    source: `// A rainbow that scrolls along the strip.
export var speed = 0.5
export function sliderSpeed(v) { speed = v }

export function beforeRender(delta) {
  t1 = time(0.02 + (1 - speed) * 0.2)
}

export function render(index) {
  hsv(t1 + index / pixelCount, 1, 1)
}
`,
  },
  {
    name: 'Twinkles',
    layout: 'any',
    source: `// Random sparkles that fade out.
var level = array(pixelCount)
var hues = array(pixelCount)
export var density = 0.3
export function sliderDensity(v) { density = v }
export var hue = 0.6
export function hsvPickerColor(h, s, v) { hue = h }

export function beforeRender(delta) {
  fade = delta / 600
  for (i = 0; i < pixelCount; i++) {
    level[i] = max(0, level[i] - fade)
    if (random(1) < density * delta / 1000) {
      level[i] = 1
      hues[i] = hue + random(0.15)
    }
  }
}

export function render(index) {
  v = level[index]
  hsv(hues[index], 1 - v * 0.6, v * v)
}
`,
  },
  {
    name: 'Plasma (2D)',
    layout: 'matrix',
    source: `// Classic plasma: overlapping sine waves in x and y.
export var scale = 0.5
export function sliderScale(v) { scale = v }

export function beforeRender(delta) {
  t1 = time(0.05)
  t2 = time(0.08)
  k = 1 + scale * 6
}

export function render2D(index, x, y) {
  v = wave(x * k + t1) + wave(y * k - t2) + wave((x + y) * k * 0.5 + t1)
  hsv(v / 3 + t2, 1, 1)
}

// Fallback for a plain strip
export function render(index) {
  render2D(index, index / pixelCount, 0)
}
`,
  },
  {
    name: 'Pulsing sphere (3D)',
    layout: 'cube',
    source: `// A glowing shell that grows from the center of the map.
export var thickness = 0.3
export function sliderThickness(v) { thickness = v }

export function beforeRender(delta) {
  r = time(0.03)
  hue = time(0.2)
}

export function render3D(index, x, y, z) {
  d = hypot3(x - 0.5, y - 0.5, z - 0.5) * 1.6
  v = 1 - abs(d - r) / (0.02 + thickness * 0.3)
  hsv(hue + d * 0.3, 1, clamp(v, 0, 1))
}

export function render2D(index, x, y) { render3D(index, x, y, 0.5) }
export function render(index) { render3D(index, index / pixelCount, 0.5, 0.5) }
`,
  },
  {
    name: 'Spinning plane (3D)',
    layout: 'cube',
    source: `// A bright plane rotating through the lights, using map transforms.
export var width = 0.4
export function sliderWidth(v) { width = v }

export function beforeRender(delta) {
  resetTransform()
  translate3D(-0.5, -0.5, -0.5)
  rotateY(time(0.06) * PI2)
  rotateX(time(0.09) * PI2)
  hue = time(0.15)
}

export function render3D(index, x, y, z) {
  v = 1 - abs(z) / (0.03 + width * 0.25)
  hsv(hue + x * 0.4, 1, clamp(v, 0, 1))
}

export function render2D(index, x, y) { render3D(index, x, y, 0) }
`,
  },
  {
    name: 'Fire (Perlin)',
    layout: 'matrix',
    source: `// Perlin-noise flames rising up the map (y = 0 is the top, like Pixelblaze).
export var heat = 0.6
export function sliderHeat(v) { heat = v }
setPalette([
  0,    0, 0, 0,
  0.4,  0.8, 0.1, 0,
  0.75, 1, 0.6, 0,
  1,    1, 1, 0.6
])

export function beforeRender(delta) {
  t1 = time(0.04) * 64
}

export function render2D(index, x, y) {
  n = perlinFbm(x * 3, y * 3 + t1, t1 * 0.25, 2, 0.5, 3) * 0.5 + 0.5
  v = clamp(n * (0.4 + heat) * y * 1.6, 0, 1)
  paint(v, v)
}

export function render(index) { render2D(index, 0.5, index / pixelCount) }
`,
  },
]
