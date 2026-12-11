// Sensor test: light
// The sensor board's light sensor sets the brightness: a warm white whose level follows light (0 dark, about 0.06
// in an office, 0.9 in daylight), with a brighter bar along x (or the strip) up to the same level. With no sensor
// board, light stays at -1 and the display blinks red. Works on firmware 3 and 4.

export var light = -1
var t1 = 0

export function beforeRender(delta) {
  t1 = time(0.03)
}

function shade(x) {
  if (light == -1) {
    hsv(0, 1, t1 < 0.5 ? 0.4 : 0)
    return
  }
  hsv(0.1, 0.5, x < light ? 0.2 + 0.8 * light : 0.6 * light)
}

export function render3D(index, x, y, z) {
  shade(x)
}
export function render2D(index, x, y) {
  shade(x)
}
export function render(index) {
  shade(index / pixelCount)
}
