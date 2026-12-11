// Input test: touch
// Each placed touch input glows cyan where it sits on the map, wider and brighter the harder it's touched
// (its level, 0 to 1). Firmware 4: add and place touch inputs on the Controls tab, then slide them (on the Input
// emulator tab in the emulator). With none placed, the display breathes cyan.

var R = 0.2 // the glow's largest radius (map units)
var t1 = 0
var n = 0
var v = 0

export function beforeRender(delta) {
  t1 = time(0.05)
  n = touchCount()
}

function shade(x, y) {
  if (n == 0) {
    hsv(0.5, 1, 0.05 + 0.3 * wave(t1))
    return
  }
  v = 0.02
  for (var i = 0; i < n; i++) {
    var level = touch(i)
    var r = R * (0.15 + 0.85 * level)
    var d = hypot(x - touchX(i), y - touchY(i))
    if (d < r) v = max(v, level * (1 - d / r))
    else if (d < R) v = max(v, 0.06)
  }
  hsv(0.5, 1 - 0.5 * v, v)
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
