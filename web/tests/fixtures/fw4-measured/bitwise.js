export var b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11, b12, b13, b14, b15, b16
export function beforeRender(d) {
  b1 = 0.5 | 0.25
  b2 = 5.7 & 3
  b3 = 6 ^ 3.9
  b4 = ~0.5
  b5 = ~-0.5
  b6 = -1.5 | 0
  b7 = -0.5 & 255
  b8 = 16777215 & 15790320
  b9 = 16777217 | 0
  b10 = 1.5 << 2
  b11 = -1 >> 1
  b12 = 3 >> 2
  b13 = 1 << 1.9
  b14 = -3 >> 1
  var s = prngSeed(5)
  b15 = prngSeed(7)
  b16 = 3000000000 | 0
}
export function render(i) { hsv(0, 0, 0) }
