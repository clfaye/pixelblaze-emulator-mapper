// Input test: analog
// Each placed analog input draws a ring where it sits on the map that fills clockwise with its level (0 to 1),
// yellow turning red as it rises. Firmware 4: add and place analog inputs on the Controls tab, then slide them
// (on the Input emulator tab in the emulator). With none placed, the display breathes yellow.

var R = 0.14 // the ring's outer radius (map units)
var t1 = 0
var n = 0
var h = 0
var v = 0

export function beforeRender(delta) {
  t1 = time(0.05)
  n = analogCount()
}

function shade(x, y) {
  if (n == 0) {
    hsv(0.15, 1, 0.05 + 0.3 * wave(t1))
    return
  }
  h = 0.15
  v = 0.02
  for (var i = 0; i < n; i++) {
    var dx = x - analogX(i)
    var dy = y - analogY(i)
    var d = hypot(dx, dy)
    if (d < R && d > R * 0.45) {
      var a = frac(atan2(dy, dx) / PI2 + 1.25) // 0 at the top, growing clockwise
      var level = analog(i)
      if (a < level) {
        h = 0.15 - 0.15 * level
        v = 1
      } else v = max(v, 0.1)
    }
  }
  hsv(h, 1, v)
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
