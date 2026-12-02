// Perlin noise, as Pixelblaze's perlin*() built-ins use it.

export class Perlin {
  perm = new Uint8Array(512)
  wrap = [256, 256, 256]
  constructor(seed = 0) {
    this.reseed(seed)
  }
  reseed(seed: number): void {
    const p = new Uint8Array(256)
    for (let i = 0; i < 256; i++) p[i] = i
    let s = (seed | 0) ^ 0x9e3779b9
    for (let i = 255; i > 0; i--) {
      s ^= s << 13
      s ^= s >>> 17
      s ^= s << 5
      const j = (s >>> 0) % (i + 1)
      const t = p[i]
      p[i] = p[j]
      p[j] = t
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255]
  }
  static fade(t: number): number {
    return t * t * t * (t * (t * 6 - 15) + 10)
  }
  static grad(h: number, x: number, y: number, z: number): number {
    const g = h & 15
    const u = g < 8 ? x : y
    const v = g < 4 ? y : g === 12 || g === 14 ? x : z
    return ((g & 1) === 0 ? u : -u) + ((g & 2) === 0 ? v : -v)
  }
  noise(x: number, y: number, z: number, seed: number): number {
    const P = this.perm
    const wx = this.wrap[0],
      wy = this.wrap[1],
      wz = this.wrap[2]
    const fx = Math.floor(x),
      fy = Math.floor(y),
      fz = Math.floor(z)
    x -= fx
    y -= fy
    z -= fz
    const sd = seed & 255
    const X0 = (((fx % wx) + wx) % wx) & 255,
      X1 = ((((fx + 1) % wx) + wx) % wx) & 255
    const Y0 = (((fy % wy) + wy) % wy) & 255,
      Y1 = ((((fy + 1) % wy) + wy) % wy) & 255
    const Z0 = ((((fz + sd) % wz) + wz) % wz) & 255,
      Z1 = ((((fz + 1 + sd) % wz) + wz) % wz) & 255
    const u = Perlin.fade(x),
      v = Perlin.fade(y),
      w = Perlin.fade(z)
    const h = (a: number, b: number, c: number) => P[P[P[a] + b] + c]
    const lerp = (t: number, a: number, b: number) => a + t * (b - a)
    return lerp(
      w,
      lerp(
        v,
        lerp(u, Perlin.grad(h(X0, Y0, Z0), x, y, z), Perlin.grad(h(X1, Y0, Z0), x - 1, y, z)),
        lerp(u, Perlin.grad(h(X0, Y1, Z0), x, y - 1, z), Perlin.grad(h(X1, Y1, Z0), x - 1, y - 1, z))
      ),
      lerp(
        v,
        lerp(u, Perlin.grad(h(X0, Y0, Z1), x, y, z - 1), Perlin.grad(h(X1, Y0, Z1), x - 1, y, z - 1)),
        lerp(u, Perlin.grad(h(X0, Y1, Z1), x, y - 1, z - 1), Perlin.grad(h(X1, Y1, Z1), x - 1, y - 1, z - 1))
      )
    )
  }
}
