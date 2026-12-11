// Sensor test: analog inputs
// The sensor board's five analog inputs (A0 to A4, 0 to 3.3 V as 0 to 1) as five coloured bars side by side along
// x, each lit up to its level in y (on a strip: five segments as bright as their levels). With no sensor board
// the display stays dark except a slow red blink. Works on firmware 3 and 4.

export var analogInputs = array(5)
export var light = -1 // only to tell whether a sensor board is connected
var t1 = 0

export function beforeRender(delta) {
  t1 = time(0.03)
}

function bar(x, y) {
  if (light == -1) {
    hsv(0, 1, t1 < 0.5 ? 0.3 : 0)
    return
  }
  var col = clamp(floor(x * 5), 0, 4)
  var level = analogInputs[col]
  hsv(col / 5, 1, y < level ? 1 : 0.04)
}

export function render3D(index, x, y, z) {
  bar(x, y)
}
export function render2D(index, x, y) {
  bar(x, y)
}
export function render(index) {
  if (light == -1) {
    hsv(0, 1, t1 < 0.5 ? 0.3 : 0)
    return
  }
  var col = clamp(floor((index / pixelCount) * 5), 0, 4)
  hsv(col / 5, 1, 0.04 + 0.96 * analogInputs[col])
}
