// Input test: pins
// Three input pins a Pixelblaze V3 Standard and a Pico+ both have, shown in three segments along x (or the strip):
// 1. pin 26, a digital input with a pull-up (a button to ground): green while HIGH, red while LOW (pressed);
// 2. pin 33 read as analog: amber, as bright as its level;
// 3. pin 13 read as touch: cyan, as bright as its level.
// It only reads pins, so it's safe to run whatever is wired to the board. (Output test - Pin 25 tests an output.)
// Works on firmware 3 and 4.

var d26 = 0
var a33 = 0
var t13 = 0

pinMode(26, INPUT_PULLUP)
pinMode(33, ANALOG)

export function beforeRender(delta) {
  d26 = digitalRead(26)
  a33 = analogRead(33)
  t13 = touchRead(13)
}

function shade(x) {
  var seg = clamp(floor(x * 3), 0, 2)
  if (seg == 0) hsv(d26 ? 0.33 : 0, 1, 0.8)
  else if (seg == 1) hsv(0.1, 1, 0.03 + 0.97 * a33)
  else hsv(0.5, 1, 0.03 + 0.97 * t13)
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
