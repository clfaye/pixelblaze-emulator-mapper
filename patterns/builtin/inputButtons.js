// Input test: buttons
// Each placed button glows where it sits on the map: dim blue while up, white while pressed, orange once it
// counts as held, and a green flash on a click. Firmware 4: add and place buttons on the Controls tab, then press
// them (on the Input emulator tab in the emulator). With no buttons placed, the display breathes red.
// On a strip with no map, positions are read along the strip.

var R = 0.12 // how far each button's glow reaches (map units)
var flash = array(16)
var t1 = 0
var n = 0
var h = 0
var s = 0
var v = 0

export function beforeRender(delta) {
  t1 = time(0.05)
  n = buttonCount()
  for (var i = 0; i < 16; i++) {
    flash[i] = max(0, flash[i] - delta / 400)
    if (i < n && buttonClickedEvent(i)) flash[i] = 1
  }
}

function shade(x, y) {
  if (n == 0) {
    hsv(0, 1, 0.05 + 0.3 * wave(t1))
    return
  }
  h = 0.66
  s = 1
  v = 0.02
  for (var i = 0; i < n; i++) {
    var d = hypot(x - buttonX(i), y - buttonY(i))
    if (d < R) {
      var k = 1 - d / R
      if (flash[i] > 0) {
        h = 0.33
        s = 1
        v = flash[i] * k
      } else if (buttonIsHeld(i)) {
        h = 0.08
        s = 1
        v = k
      } else if (buttonIsDown(i)) {
        h = 0
        s = 0
        v = k
      } else {
        v = max(v, 0.25 * k)
      }
    }
  }
  hsv(h, s, v)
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
