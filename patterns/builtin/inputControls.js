// Input test: controls (OSC, DMX, the remote)
// The pattern's own controls, drawn so any change shows: the left half takes Color 1, the right half Color 2
// (dimmed); four white bars along x rise with Sliders 1 to 4; the top edge lights green on the left for Toggle 1
// and on the right for Toggle 2; Trigger 1 flashes everything white and Trigger 2 magenta. Drive them from the
// pattern's controls, OSC (slider/0/set, toggle/0/toggle, trigger/0, color/0/hsv ...), DMX or remote keys.
// Firmware 3 and 4.

var s1 = 0.2
var s2 = 0.4
var s3 = 0.6
var s4 = 0.8
var t1on = 0
var t2on = 0
var c1 = array(3)
var c2 = array(3)
var flashW = 0
var flashM = 0
c1[0] = 0
c1[1] = 1
c1[2] = 1
c2[0] = 0.66
c2[1] = 1
c2[2] = 1

export function sliderOne(v) {
  s1 = v
}
export function sliderTwo(v) {
  s2 = v
}
export function sliderThree(v) {
  s3 = v
}
export function sliderFour(v) {
  s4 = v
}
export function toggleOne(v) {
  t1on = v
}
export function toggleTwo(v) {
  t2on = v
}
export function triggerOne() {
  flashW = 1
}
export function triggerTwo() {
  flashM = 1
}
export function hsvPickerColorOne(h, s, v) {
  c1[0] = h
  c1[1] = s
  c1[2] = v
}
export function hsvPickerColorTwo(h, s, v) {
  c2[0] = h
  c2[1] = s
  c2[2] = v
}

export function beforeRender(delta) {
  flashW = max(0, flashW - delta / 300)
  flashM = max(0, flashM - delta / 300)
}

function shade(x, y) {
  if (flashW > 0) {
    hsv(0, 0, flashW)
    return
  }
  if (flashM > 0) {
    hsv(0.83, 1, flashM)
    return
  }
  if (y > 0.92) {
    if (x < 0.5 && t1on) {
      hsv(0.33, 1, 1)
      return
    }
    if (x >= 0.5 && t2on) {
      hsv(0.33, 1, 1)
      return
    }
  }
  var col = clamp(floor(x * 4), 0, 3)
  var level = col == 0 ? s1 : col == 1 ? s2 : col == 2 ? s3 : s4
  var inBar = abs(frac(x * 4) - 0.5) < 0.15 && y < level
  if (inBar) hsv(0, 0, 0.9)
  else if (x < 0.5) hsv(c1[0], c1[1], c1[2] * 0.6)
  else hsv(c2[0], c2[1], c2[2] * 0.3)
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
