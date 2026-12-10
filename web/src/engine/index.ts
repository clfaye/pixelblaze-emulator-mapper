/*
  Pixelblaze pattern emulator engine.

  Compiles Pixelblaze pattern source (a JavaScript subset) into a JavaScript closure that runs
  with Pixelblaze's 16.16 fixed-point number format: every number is a signed 32-bit integer
  holding value * 65536. Addition wraps at +/-32768, multiplication and division keep 16
  fractional bits, and bitwise operators work on all 32 bits, like the real device.

  That is firmware 2.x / 3.x ('fw3', the default). With { numberMode: 'fw4' } numbers are 32-bit floats as on
  firmware 4 (Math.fround after every operation) and firmware 4's new built-ins exist (phasors, sound helpers,
  built-in palettes, particles, placed inputs), plus a global speed and a palette override.

  Usage:
    const emu = new PixelblazeEmulator()
    emu.load(source)                 // throws PatternError with a line number on bad code
    emu.setPixelCount(700)
    emu.setMap([[x, y, z], ...])     // optional; 2D or 3D pixel map in any units
    emu.renderFrame(deltaMs)         // returns Float32Array of r, g, b (0..1) per pixel

  No DOM access; safe to use in Node, a worker or the standalone page.
*/

export * from './fixed.ts'
export * from './errors.ts'
export { hsvToRgb } from './color.ts'
export {
  PixelblazeEmulator,
  SPEED_MAX,
  SPEED_MIN,
  type ControlInfo,
  type EmulatorOptions,
  type PixelMap,
} from './emulator.ts'
export {
  BUILTIN_PALETTES,
  type NamedPalette,
  type PaletteSet,
  paletteAt,
  paletteSet,
  setPaletteSet,
} from './palettes.ts'
export { PlacedInputs, type InputKind, type PlacedInput } from './inputs.ts'
