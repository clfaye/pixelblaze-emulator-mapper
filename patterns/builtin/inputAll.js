// Input test: all four
// Buttons (white while pressed, orange held, green on a click), analog inputs (a yellow ring filling with the
// level), touch inputs (a cyan glow) and rotaries (a magenta dot stepping clockwise round a ring from 12 o'clock), each drawn where it's
// placed on the map. Firmware 4: add and place inputs on the Controls tab, then use them (on the Input emulator tab
// in the emulator). With nothing placed, the display breathes white.

var flash = array(16)
var pos = array(16)
var nb = 0
var na = 0
var nt = 0
var nr = 0
var t1 = 0
var h = 0
var s = 0
var v = 0

export function beforeRender(delta) {
  t1 = time(0.05)
  nb = buttonCount()
  na = analogCount()
  nt = touchCount()
  nr = rotaryCount()
  for (var i = 0; i < 16; i++) {
    flash[i] = max(0, flash[i] - delta / 400)
    if (i < nb && buttonClickedEvent(i)) flash[i] = 1
    if (i < nr) pos[i] += rotary(i)
  }
}

function lift(hue, sat, val) {
  if (val > v) {
    h = hue
    s = sat
    v = val
  }
}

function shade(x, y) {
  if (nb + na + nt + nr == 0) {
    hsv(0, 0, 0.03 + 0.2 * wave(t1))
    return
  }
  h = 0
  s = 0
  v = 0.015
  for (var i = 0; i < nb; i++) {
    var d = hypot(x - buttonX(i), y - buttonY(i))
    if (d < 0.1) {
      var k = 1 - d / 0.1
      if (flash[i] > 0) lift(0.33, 1, flash[i] * k)
      else if (buttonIsHeld(i)) lift(0.08, 1, k)
      else if (buttonIsDown(i)) lift(0, 0, k)
      else lift(0.66, 1, 0.25 * k)
    }
  }
  for (i = 0; i < na; i++) {
    var dx = x - analogX(i)
    var dy = y - analogY(i)
    var da = hypot(dx, dy)
    if (da < 0.12 && da > 0.055) {
      if (frac(atan2(dy, dx) / PI2 + 1.25) < analog(i)) lift(0.15 - 0.15 * analog(i), 1, 1)
      else lift(0.15, 1, 0.1)
    }
  }
  for (i = 0; i < nt; i++) {
    var r = 0.15 * (0.15 + 0.85 * touch(i))
    var dt = hypot(x - touchX(i), y - touchY(i))
    if (dt < r) lift(0.5, 0.6, touch(i) * (1 - dt / r))
  }
  for (i = 0; i < nr; i++) {
    var a = (pos[i] / 20) * PI2 // 0 at 12 o'clock, clockwise (the map's y points up)
    var cx = rotaryX(i)
    var cy = rotaryY(i)
    if (hypot(x - (cx + 0.08 * sin(a)), y - (cy + 0.08 * cos(a))) < 0.035) lift(0.85, 1, 1)
    else if (abs(hypot(x - cx, y - cy) - 0.08) < 0.012) lift(0.85, 1, 0.12)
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
