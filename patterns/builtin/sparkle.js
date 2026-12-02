// Deep sparkle
// Each pixel twinkles in a random colour that changes 18 times a second, with a short afterglow
// from the previous step. The randomness comes from the Pixelblaze's seeded random generator.

var SPEED = 0.9 // animation speed
var t = 0
var step = 0
var hues = array(pixelCount)

prngSeed(4321)
for (var i = 0; i < pixelCount; i++) hues[i] = 0.62 + prng(0.14)

export function beforeRender(delta) {
  t = (t + (delta / 1000) * SPEED) % 3600
  step = floor(t * 18) % 4096
}

// A random 0..1 for this pixel at step s (the seed's fraction holds the pixel).
function hash(index, s) {
  prngSeed(s + index / 512 + 0.0001)
  prng(1)
  prng(1)
  return prng(1)
}

export function render(index) {
  var twinkle = pow(hash(index, step), 18)
  var afterglow = pow(hash(index, step - 1), 32) * 0.35
  hsv(hues[index], 0.6409, min(1, 0.025 + twinkle + afterglow))
}
