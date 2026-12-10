// The words for a pixel count that doesn't match the map (pixelWarning.ts shows them). No page here, so it can be
// tested on its own.

/** What to say when ``mapPoints`` and ``pixels`` differ (null: they agree, or there is no 2D/3D map). */
export function pixelMismatch(mapPoints: number, pixels: number): string | null {
  if (!mapPoints || mapPoints === pixels) return null
  const n = (v: number) => v.toLocaleString('en-US')
  return mapPoints > pixels
    ? `The map has ${n(mapPoints)} points but the emulator has ${n(pixels)} pixels: only the first ${n(pixels)} light up (the rest show grey, at Preview settings’ Unlit level).`
    : `The emulator has ${n(pixels)} pixels but the map has only ${n(mapPoints)} points: pixels after ${n(mapPoints)} have no place on the map.`
}
