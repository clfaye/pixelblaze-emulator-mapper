// Axis sweep test: checks that a 3D map is the right way round.
// A bright plane with a short tail sweeps through the map in one direction, over and over.
// Pick the direction and colour below (left and right as seen from the front):
//   AXIS 0: back to front   (z: 0 -> 1, z points toward the front)
//   AXIS 1: bottom to top   (y: 0 -> 1, y points up)
//   AXIS 2: right to left   (x: 1 -> 0, x points right)
//   AXIS 3: left to right   (x: 0 -> 1)
//   COLOR 0 red, 1 green, 2 blue
// If the sweep runs the wrong way on the real LEDs, that axis of the map is flipped.

var AXIS = 0 // back to front
var COLOR = 0 // red
var SWEEP = 3 // seconds per sweep
var WIDTH = 0.08 // thickness of the bright plane (fraction of the map)
var TAIL = 0.25 // length of the dim tail behind it

var t = 0
var pos = 0

export function beforeRender(delta) {
  t = (t + delta / 1000) % SWEEP
  // start a little before 0 and end a little after 1, so each sweep enters and leaves cleanly
  pos = -WIDTH + (t / SWEEP) * (1 + WIDTH + TAIL)
}

function show(v) {
  var d = pos - v // > 0: the plane has passed this pixel
  var b = 0
  if (d >= -WIDTH && d <= 0) b = 1 // the plane itself
  else if (d > 0 && d < TAIL) b = 0.35 * (1 - d / TAIL) // fading tail
  if (COLOR == 0) rgb(b, 0, 0)
  else if (COLOR == 1) rgb(0, b, 0)
  else rgb(0, 0, b)
}

export function render3D(index, x, y, z) {
  if (AXIS == 0) show(z)
  else if (AXIS == 1) show(y)
  else if (AXIS == 2) show(1 - x)
  else show(x)
}

// Without a 3D map: sweep along the strip so the pattern still shows something.
export function render(index) {
  show(index / pixelCount)
}
