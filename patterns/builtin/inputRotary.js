// Input test: rotary
// Each placed rotary input draws a dim ring where it sits on the map with a bright dot that starts at 12 o'clock
// and moves one step per detent (20 steps around): clockwise as the knob turns forward, back the other way. Firmware 4: add and place rotary inputs on the
// Controls tab, then turn them (on the Input emulator tab in the emulator). With none placed, the display breathes
// magenta.

var R = 0.1 // the ring's radius (map units)
var STEPS = 20 // detents in one turn of the dot
var pos = array(16)
var t1 = 0
var n = 0
var v = 0
var h = 0

export function beforeRender(delta) {
  t1 = time(0.05)
  n = rotaryCount()
  for (var i = 0; i < n; i++) pos[i] += rotary(i)
}

function shade(x, y) {
  if (n == 0) {
    hsv(0.85, 1, 0.05 + 0.3 * wave(t1))
    return
  }
  v = 0.02
  h = 0.85
  for (var i = 0; i < n; i++) {
    var cx = rotaryX(i)
    var cy = rotaryY(i)
    var a = (pos[i] / STEPS) * PI2 // 0 at 12 o'clock, clockwise (the map's y points up)
    var dot = hypot(x - (cx + R * sin(a)), y - (cy + R * cos(a)))
    var ring = abs(hypot(x - cx, y - cy) - R)
    if (dot < 0.04) {
      v = 1
      h = 0.85
    } else if (ring < 0.015) v = max(v, 0.12)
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
