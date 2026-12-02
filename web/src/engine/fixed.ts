// Pixelblaze's 16.16 fixed-point numbers: conversions and the device's exact arithmetic.

export const ONE = 65536
export const INT_MAX = 0x7fffffff
export const INT_MIN = -0x80000000

/** Float -> 16.16 raw, truncating toward zero like a C cast, wrapping like int32. */
export function toFixed(f: number): number {
  if (!Number.isFinite(f)) return f > 0 ? INT_MAX : f < 0 ? INT_MIN : 0
  const v = Math.trunc(f * ONE)
  return Number(BigInt.asIntN(32, BigInt(v)))
}

/** 16.16 raw -> float. */
export function fromFixed(r: number): number {
  return typeof r === 'number' ? r / ONE : 0
}

/**
 * Number-literal conversion, matched against a real Pixelblaze 3 (fw 3.70): the compiler
 * truncates value * 65536 toward zero and then clears the lowest bit (so 0.1 -> 6552, 0.7 ->
 * 45874, -0.1 -> -6554). A leading minus sign is folded into the literal before converting.
 */
export function literalToFixed(f: number): number {
  const v = Number(BigInt.asIntN(32, BigInt(Math.trunc(f * ONE))))
  return v & ~1
}

/** Multiplication keeps 16 fraction bits, rounding down (floor), and wraps like int32. */
export function fmul(a: number, b: number): number {
  const ah = a >> 16
  const al = a & 0xffff
  return (ah * b + Math.floor((al * b) / ONE)) | 0
}

/** Division truncates toward zero and wraps; dividing by zero gives 0 (as on the device). */
export function fdiv(a: number, b: number): number {
  if (b === 0) return 0
  return Number(BigInt.asIntN(32, BigInt(Math.trunc((a * ONE) / b))))
}

export function fmod(a: number, b: number): number {
  if (b === 0) return 0
  return (a % b) | 0
}
