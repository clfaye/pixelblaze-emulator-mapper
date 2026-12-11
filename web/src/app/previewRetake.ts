// Firmware 4's click on the Edit tab's Preview picture: take it again from what the LEDs show now. A preview is a
// strip picture, 100 pixels wide (the pixels squeezed or stretched to fit) and 150 rows, one row per frame, as the
// app's other previews (thumbs.ts) are.

const COLS = 100
const ROWS = 150

/** Record ``ROWS`` frames of ``colors`` (RGB 0..1 per pixel), one every ``everyMs``, into a JPEG data URL. */
export function captureStrip(colors: () => Float32Array | null, everyMs = 33): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = COLS
  canvas.height = ROWS
  const g = canvas.getContext('2d')!
  const img = g.createImageData(COLS, ROWS)
  let row = 0
  return new Promise((resolve) => {
    const take = () => {
      const c = colors()
      if (c && c.length >= 3) {
        const n = Math.floor(c.length / 3)
        for (let x = 0; x < COLS; x++) {
          const i = Math.min(n - 1, Math.floor((x * n) / COLS)) * 3
          const o = (row * COLS + x) * 4
          img.data[o] = Math.round(255 * Math.max(0, Math.min(1, c[i]!)))
          img.data[o + 1] = Math.round(255 * Math.max(0, Math.min(1, c[i + 1]!)))
          img.data[o + 2] = Math.round(255 * Math.max(0, Math.min(1, c[i + 2]!)))
          img.data[o + 3] = 255
        }
        row++
      }
      if (row < ROWS) window.setTimeout(take, everyMs)
      else {
        g.putImageData(img, 0, 0)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      }
    }
    take()
  })
}
