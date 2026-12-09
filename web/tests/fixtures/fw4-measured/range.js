export var a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18
export function beforeRender(d) {
  var big = 32767
  a1 = big + 1
  a2 = 200 * 200
  a3 = 16777216 + 1
  a4 = 1 / 65536 / 4
  a5 = 0.1 + 0.2
  a6 = 1 / 3
  a7 = -7 % 3
  a8 = mod(-1, 3)
  a9 = mod(5, -3)
  a10 = round(2.5)
  a11 = round(-2.5)
  a12 = frac(-5.5)
  a13 = trunc(-1.75)
  a14 = floor(-1.25)
  var arr = array(2.9)
  a15 = arr.length
  arr[1] = 42
  a16 = arr[1.7]
  a17 = 30000 * 30000 * 30000 * 30000
  a18 = 1000000 * 0.001
}
export function render(i) { hsv(0, 0, 0) }
