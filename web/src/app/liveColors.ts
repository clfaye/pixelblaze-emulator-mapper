// Spreading the Pixelblaze's live preview colours over the app's pixels. Pure, so tested under Node.

/**
 * Fill ``out`` (RGB floats 0..1, one triple per app pixel) from a device preview frame: ``rgb``
 * bytes for ``frameCount`` preview pixels covering ``devicePixels`` LEDs in wiring order (every
 * LED when the counts match; otherwise spread evenly). App pixels past the device's count are dark.
 */
export function expandLive(rgb: Uint8Array, devicePixels: number, out: Float32Array): Float32Array {
  const frameCount = Math.floor(rgb.length / 3)
  const appPixels = Math.floor(out.length / 3)
  const dev = Math.max(1, devicePixels)
  for (let i = 0; i < appPixels; i++) {
    const o = i * 3
    if (i >= dev || frameCount === 0) {
      out[o] = out[o + 1] = out[o + 2] = 0
      continue
    }
    const j = Math.min(frameCount - 1, Math.floor((i * frameCount) / dev))
    out[o] = rgb[j * 3] / 255
    out[o + 1] = rgb[j * 3 + 1] / 255
    out[o + 2] = rgb[j * 3 + 2] / 255
  }
  return out
}

/** Decode a base64 frame from the bridge. */
export function decodeFrame(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
