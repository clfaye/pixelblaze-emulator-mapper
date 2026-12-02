// Three-body noise plasma (fast)
// Three coloured ripples spread from three emitters that wander through the map; a noise field bends
// the ripple edges. The noise is worked out once instead of every frame: a version that asks for 6 perlinFbm values (4 octaves each) per pixel
// per frame, about 17,000 noise evaluations a frame on 700 LEDs: 6 frames a second on a Pixelblaze 3.
// Here each pixel gets two noise values once, on the first frame; every frame each ripple bends by
// its own turning mix of the two (cos/sin of its phase), so the edges still wobble and drift, and
// the bend amount still wanders. What's lost: the noise no longer slides
// through space or changes scale; it morphs in place.
// Speed, measured on a Pixelblaze 3 with 700 WS2812 LEDs: noise every frame 6 fps, no noise at all
// 17 fps, this one 25 fps. Most of the gain is from the per-pixel code
// using plain variables instead of a loop over arrays. 47 fps is the ceiling there: sending 700 pixels
// down one WS2812 data line takes about 21 ms.
// Made for 3D maps (positions 0..1 across the map).

var SPEED = 0.9 // animation speed
var NOISE = 0.36 // perlinFbm(…, 2, 0.5, 4) scaled to about -0.5 .. 0.5
var SCALE = 0.75 // noise scale
var t = 0

var ex = array(3)
var ey = array(3)
var ez = array(3)
var ph = array(3)
var cr = array(3)
var cg = array(3)
var cb = array(3)
var wc = array(3) // this frame's mix of the two baked noise values, per ripple
var ws = array(3)
var seeds = [1.1, 2.7, 4.3]
// The same values as plain variables, for the per-pixel code (array lookups and loops are slow there).
var x0 = 0, y0 = 0, z0 = 0, p0 = 0, r0 = 0, g0 = 0, b0 = 0, c0 = 0, s0 = 0
var x1 = 0, y1 = 0, z1 = 0, p1 = 0, r1 = 0, g1 = 0, b1 = 0, c1 = 0, s1 = 0
var x2 = 0, y2 = 0, z2 = 0, p2 = 0, r2 = 0, g2 = 0, b2 = 0, c2 = 0, s2 = 0
var hr = 0
var hg = 0
var hb = 0

var nA = array(pixelCount) // baked noise, filled on the first frame
var nB = array(pixelCount)
var baked = 0

// The warp amount wanders slowly between limits.
var warpTravel = 1.46
var amountVel = -0.035
var amountTargetVel = -0.035
var amountRetarget = 3.5
var warpAmount = 0

function fract(v) {
  return v - floor(v)
}

function hsvToRgb(h, s, v) {
  h = fract(h)
  s = clamp(s, 0, 1)
  v = clamp(v, 0, 1)
  var i = floor(h * 6)
  var f = h * 6 - i
  var p = v * (1 - s)
  var q = v * (1 - f * s)
  var u = v * (1 - (1 - f) * s)
  if (i == 0) {
    hr = v
    hg = u
    hb = p
  } else if (i == 1) {
    hr = q
    hg = v
    hb = p
  } else if (i == 2) {
    hr = p
    hg = v
    hb = u
  } else if (i == 3) {
    hr = p
    hg = q
    hb = v
  } else if (i == 4) {
    hr = u
    hg = p
    hb = v
  } else {
    hr = v
    hg = p
    hb = q
  }
}

function setEmitter(n, ox, oy, oz, phase, hue, sat) {
  ex[n] = ox
  ey[n] = oy
  ez[n] = oz
  ph[n] = phase
  hsvToRgb(hue, sat, 1)
  cr[n] = hr
  cg[n] = hg
  cb[n] = hb
  wc[n] = cos(phase * PI2 + seeds[n])
  ws[n] = sin(phase * PI2 + seeds[n])
}

function updateWarp(dt) {
  var speed = max(0.35, SPEED)
  amountRetarget -= dt * speed
  if (amountRetarget <= 0) {
    amountTargetVel = (random(2) - 1) * 0.12 * speed
    amountRetarget = 2 + random(4)
  }
  amountVel += (amountTargetVel - amountVel) * (1 - exp(-dt * 0.9))
  warpTravel += amountVel * dt
  if (warpTravel < 0) {
    warpTravel = 0
    amountVel = abs(amountVel) * 0.35
    amountTargetVel = abs(amountTargetVel)
  } else if (warpTravel > 6) {
    warpTravel = 6
    amountVel = -abs(amountVel) * 0.35
    amountTargetVel = -abs(amountTargetVel)
  }
}

function bake(index, x, y, z) {
  nA[index] = perlinFbm(x * SCALE + 13, y * SCALE + 17, z * SCALE + 19, 2, 0.5, 4)
  nB[index] = perlinFbm(x * SCALE + 50, y * SCALE + 28, z * SCALE + 42, 2, 0.5, 4)
}

export function beforeRender(delta) {
  if (!baked) {
    mapPixels(bake) // once: every pixel's two noise values
    baked = 1
  }
  var dt = min(0.05, delta / 1000)
  t = (t + (delta / 1000) * SPEED) % 3600
  updateWarp(dt)
  warpAmount = warpTravel * 0.16 * NOISE
  var s = t * 0.175
  var hue1 = fract(s * 0.5)
  var hue2 = hue1 + 1 / 3 + sin(s * PI2 * 0.09) * (20 / 360)
  var hue3 = hue1 - 1 / 3 + sin(s * PI2 * 0.07 + 1.9) * (20 / 360)
  setEmitter(0, wave(s * 0.5), wave(s * 0.53), wave(s * 0.47), fract(s * 0.04), hue1, 0.82 + wave(s * 0.11 + 0.21) * 0.18)
  setEmitter(1, wave(s * 0.63), wave(s * 0.6), wave(s * 0.57), fract(s * 0.06), hue2, 0.82 + wave(s * 0.13 + 0.67) * 0.18)
  setEmitter(2, wave(s * 0.7), wave(s * 0.65), wave(s * 0.68), fract(s * 0.05), hue3, 0.82 + wave(s * 0.1 + 0.43) * 0.18)
  x0 = ex[0]; y0 = ey[0]; z0 = ez[0]; p0 = ph[0]; r0 = cr[0]; g0 = cg[0]; b0 = cb[0]; c0 = wc[0] * warpAmount; s0 = ws[0] * warpAmount
  x1 = ex[1]; y1 = ey[1]; z1 = ez[1]; p1 = ph[1]; r1 = cr[1]; g1 = cg[1]; b1 = cb[1]; c1 = wc[1] * warpAmount; s1 = ws[1] * warpAmount
  x2 = ex[2]; y2 = ey[2]; z2 = ez[2]; p2 = ph[2]; r2 = cr[2]; g2 = cg[2]; b2 = cb[2]; c2 = wc[2] * warpAmount; s2 = ws[2] * warpAmount
}

export function render3D(index, x, y, z) {
  var a = nA[index]
  var b = nB[index]
  var v0 = wave(p0 + hypot3(x - x0, y - y0, z - z0) + a * c0 + b * s0)
  var v1 = wave(p1 + hypot3(x - x1, y - y1, z - z1) + a * c1 + b * s1)
  var v2 = wave(p2 + hypot3(x - x2, y - y2, z - z2) + a * c2 + b * s2)
  v0 = v0 * v0
  v1 = v1 * v1
  v2 = v2 * v2
  rgb(min(1, r0 * v0 + r1 * v1 + r2 * v2), min(1, g0 * v0 + g1 * v1 + g2 * v2), min(1, b0 * v0 + b1 * v1 + b2 * v2))
}
