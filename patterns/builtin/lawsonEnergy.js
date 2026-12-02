// 3D audio (Lawson) - Energy
// A port of the visualization in Scott Lawson's audio-reactive-led-strip
// (https://github.com/scottlawsonbc/audio-reactive-led-strip), MIT License, Copyright (c) 2016 Scott Lawson:
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
//   associated documentation files (the "Software"), to deal in the Software without restriction,
//   including without limitation the rights to use, copy, modify, merge, publish, distribute,
//   sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions: The above copyright notice and this
//   permission notice shall be included in all copies or substantial portions of the Software.
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
//   NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
//   NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT
//   OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// A virtual strip, symmetric and brightest in the middle, draped over the map from top to
// bottom (the middle of the strip is the middle of the map). Strip pixels slider: 12
// to 240 pixels; 60 until the slider is first moved (60 is at about 0.21).
// Energy: red, green and blue bars grow from the middle towards the top and bottom with the loudness
// of the low, middle and high thirds of the bands, softened with a wide blur.
// Needs a sensor board (or the app's PC audio); with no sound the LEDs are dark.
// The other two effects are "3D audio (Lawson) - …" patterns of their own.
//
// Kept from Lawson's original: the 60-a-second update, squaring, gain normalisation of the
// Gaussian-blurred spectrum (0.01 / 0.99), per-band smoothing (0.5 / 0.99) and the effect with all
// its filter constants.
// Difference: the original makes its own 24 mel bands (200 Hz - 12 kHz) from microphone audio;
// here the input is the sensor board's 26 bands from about 195 Hz to 10 kHz (frequencyData[6..31]).
// For 3D maps (y up): the strip runs along y.

export var frequencyData = array(32)

var MAXN = 240
var MAXH = 120
var N = 60 // strip pixels, top to bottom
var H = 30 // half strip (the effect works on one half, then mirrors it)
var B = 26 // bands used
var FIRST = 6 // first frequencyData band used (~195 Hz)
var SCALE = 16 // band magnitudes are small: scaled up before squaring so fixed point keeps them

var mel = array(B)
var blur = array(B)
var sm = array(B) // mel_smoothing
var melGain = 0.1
var gainV = array(B) // gain
var p = array(3 * MAXH)
var pf = array(3 * MAXH) // p_filt
var tmp = array(MAXH)
var lim = array(3)
var k4 = array(33) // Gaussian sigma 4 (radius 16)
var out = array(3 * MAXN) // r, g, b strips, 0..255
var k1 = array(9) // Gaussian sigma 1 (radius 4)
var acc = 0

function fill(a, n, v) {
  for (var i = 0; i < n; i++) a[i] = v
}
// lawsonSetup: every filter starts again (also when the strip length changes)
function reset() {
  melGain = 0.1
  fill(sm, B, 0.1)
  fill(gainV, B, 0.01)
  fill(p, 3 * H, 1)
  fill(pf, 3 * H, 1)
  fill(out, 3 * MAXN, 0)
}
reset()

// Strip pixels (top to bottom): 12 .. 240, even
export function sliderStripPixels(v) {
  var n = 12 + round(v * 114) * 2
  if (n != N) {
    N = n
    H = n / 2
    reset()
  }
}

function kernel(k, sigma, r) {
  var s = 0
  for (var j = -r; j <= r; j++) {
    k[j + r] = exp(-0.5 * (j / sigma) * (j / sigma))
    s += k[j + r]
  }
  for (j = 0; j <= 2 * r; j++) k[j] /= s
}
kernel(k1, 1, 4)
kernel(k4, 4, 16)

// scipy gaussian_filter1d, mode 'reflect': src[so .. so+n) -> dst[0 .. n)
function gauss(src, so, n, dst, k, r) {
  var period = 2 * n
  for (var i = 0; i < n; i++) {
    var a = 0
    for (var j = -r; j <= r; j++) {
      var q = i + j
      q = ((q % period) + period) % period
      if (q >= n) q = period - q - 1
      a += k[j + r] * src[so + q]
    }
    dst[i] = a
  }
}

// dsp.ExpFilter on one element: rise when going up, decay when going down
function expf(v, i, x, decay, rise) {
  var a = x - v[i] > 0 ? rise : decay
  v[i] = a * x + (1 - a) * v[i]
}

// one half-strip value k (0 = middle) into both mirrored strip pixels, clipped and truncated
function put(c, k, v) {
  v = clamp(trunc(v), 0, 255)
  out[c * N + H - 1 - k] = v
  out[c * N + H + k] = v
}

function energy() {
  var t3 = floor(B / 3)
  fill(lim, 3, 0)
  for (var b = 0; b < B; b++) {
    expf(gainV, b, sm[b], 0.001, 0.99)
    var v = min(1000, (sm[b] / max(gainV[b], 0.0001)) * (H - 1))
    var c = b < t3 ? 0 : b < 2 * t3 ? 1 : 2
    if (v > 0) lim[c] += pow(v, 0.9)
  }
  lim[0] = trunc(lim[0] / t3)
  lim[1] = trunc(lim[1] / t3)
  lim[2] = trunc(lim[2] / (B - 2 * t3))
  for (c = 0; c < 3; c++) {
    var o = c * H
    for (var k = 0; k < H; k++) {
      expf(pf, o + k, k < lim[c] ? 255 : 0, 0.1, 0.99)
      p[o + k] = round(pf[o + k])
    }
    gauss(p, o, H, tmp, k4, 16)
    for (k = 0; k < H; k++) {
      p[o + k] = tmp[k]
      put(c, k, tmp[k])
    }
  }
}

// one frame of Lawson's microphone_update()
function step() {
  var total = 0
  for (var b = 0; b < B; b++) {
    var m = frequencyData[FIRST + b]
    total += m
    m *= SCALE
    mel[b] = m * m
  }
  if (total <= 0) {
    fill(out, 3 * N, 0) // no sound: all pixels off
    return
  }
  gauss(mel, 0, B, blur, k1, 4)
  var mx = 0
  for (b = 0; b < B; b++) mx = max(mx, blur[b])
  var a = mx - melGain > 0 ? 0.99 : 0.01
  melGain = a * mx + (1 - a) * melGain
  var g = max(melGain, 0.0001)
  for (b = 0; b < B; b++) expf(sm, b, mel[b] / g, 0.5, 0.99)
  energy()
}

export function beforeRender(delta) {
  acc += delta / 1000
  if (acc >= 0.95 / 60) {
    // his loop runs 60 times a second, whatever the frame rate (at most once per frame here)
    acc = max(0, min(acc - 1 / 60, 1 / 60))
    step()
  }
}

export function render3D(index, x, y, z) {
  var lat = asin(clamp(y * 2 - 1, -1, 1)) // +PI/2 at the top
  var u = ((PI / 2 - lat) / PI) * (N - 1)
  var i0 = clamp(floor(u), 0, N - 2)
  var f = clamp(u - i0, 0, 1)
  rgb(
    (out[i0] * (1 - f) + out[i0 + 1] * f) / 255,
    (out[N + i0] * (1 - f) + out[N + i0 + 1] * f) / 255,
    (out[2 * N + i0] * (1 - f) + out[2 * N + i0 + 1] * f) / 255
  )
}
