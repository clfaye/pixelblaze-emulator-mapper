// Sensor test: six-axis (Pico+)
// The Pico+'s built-in sensor: a ball rolls where gravity pulls it (as a bubble level), the colours turn as the
// board rotates about z (the gyro, degrees per second), and a shake flashes the whole display white. With no
// six-axis sensor (a V3 Standard or a Pico), sixAxis stays 0 and the display blinks red. Firmware 4.

export var sixAxis = array(6)
var hue = 0
var flash = 0
var found = 0
var bx = 0
var by = 0
var t1 = 0

export function beforeRender(delta) {
  t1 = time(0.03)
  found = sixAxis[0] != 0 || sixAxis[1] != 0 || sixAxis[2] != 0
  if (!found) return
  hue = frac(hue + (sixAxis[5] * delta) / 1000 / 360 + 1)
  var g = sqrt(sixAxis[0] * sixAxis[0] + sixAxis[1] * sixAxis[1] + sixAxis[2] * sixAxis[2])
  if (abs(g - 1) > 0.6) flash = 1
  flash = max(0, flash - delta / 300)
  bx = 0.5 + 0.4 * clamp(sixAxis[0], -1, 1)
  by = 0.5 + 0.4 * clamp(sixAxis[1], -1, 1)
}

function shade(x, y) {
  if (!found) {
    hsv(0, 1, t1 < 0.5 ? 0.4 : 0)
    return
  }
  var d = hypot(x - bx, y - by)
  var v = d < 0.12 ? 1 - d / 0.12 : 0.05
  hsv(frac(hue + x * 0.3), 1 - flash, max(v, flash))
}

export function render3D(index, x, y, z) {
  shade(x, y)
}
export function render2D(index, x, y) {
  shade(x, y)
}
export function render(index) {
  shade(index / pixelCount, 0.5)
}
