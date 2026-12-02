// Aurora bands
// Green-teal veils that rise and fall in height and bend around the middle of the map.
// For 3D maps (y up), with x, y, z taken as -1..1 around the middle.

var SPEED = 0.9 // animation speed
var t = 0

export function beforeRender(delta) {
  t = (t + (delta / 1000) * SPEED) % 3600
}

export function render3D(index, x, y, z) {
  var X = x * 2 - 1
  var Y = y * 2 - 1
  var Z = z * 2 - 1
  var theta = atan2(Z, X)
  var mu = y
  var band = wave(Y * 2.4 + sin(theta * 3 + t * 0.7) * 0.16 - t * 0.12)
  var veil = smoothstep(0.25, 0.92, band) * (0.5 + 0.5 * wave(theta / PI2 - t * 0.04))
  hsv(0.34 + veil * 0.22 + mu * 0.08, 0.8545, 0.05 + veil * 0.95)
}
