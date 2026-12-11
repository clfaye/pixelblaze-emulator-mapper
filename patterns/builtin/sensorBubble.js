// Sensor test: bubble level (accelerometer)
// A bright ball sits where gravity pulls it: in the middle lying flat, rolling towards whichever side the board
// tilts. Its colour shows z: blue flat, green on its side, red upside down. Reads the sensor board's accelerometer
// (about 0.020 per g) or a Pico+'s six-axis sensor. With neither, the display blinks red. Works on firmware 3 and 4.

export var accelerometer = array(3)
export var sixAxis = array(6)
var gx = 0
var gy = 0
var gz = 0
var found = 0
var bx = 0
var by = 0
var t1 = 0

export function beforeRender(delta) {
  t1 = time(0.03)
  if (sixAxis[0] != 0 || sixAxis[1] != 0 || sixAxis[2] != 0) {
    gx = sixAxis[0]
    gy = sixAxis[1]
    gz = sixAxis[2]
    found = 1
  } else if (accelerometer[0] != 0 || accelerometer[1] != 0 || accelerometer[2] != 0) {
    gx = accelerometer[0] / 0.0202
    gy = accelerometer[1] / 0.0202
    gz = accelerometer[2] / 0.0202
    found = 1
  } else found = 0
  bx = 0.5 + 0.4 * clamp(gx, -1, 1)
  by = 0.5 + 0.4 * clamp(gy, -1, 1)
}

function shade(x, y) {
  if (!found) {
    hsv(0, 1, t1 < 0.5 ? 0.4 : 0)
    return
  }
  var d = hypot(x - bx, y - by)
  hsv(0.66 * (clamp(gz, -1, 1) + 1) / 2, 1, d < 0.12 ? 1 - d / 0.12 : 0.03)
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
