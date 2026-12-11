// Firmware 4's argument counts for built-in functions, as its own compiler checks them (copied from the compiler in
// firmware 4.0's web page): most take an exact number; the phasors take 1 to 3, the beat phasors 0 to 2, and a few take
// "at least" some number. A call with the wrong number doesn't compile on the Pixelblaze, so it doesn't here either
// (firmware 4 mode). Firmware 3's compiler is different and not checked this way.

type Sig = { arity: number } | { min: number; max: number } | { atLeast: number }

const exact = (names: Record<string, number>): Record<string, Sig> =>
  Object.fromEntries(Object.entries(names).map(([n, a]) => [n, { arity: a }]))

/** Built-ins (its messages read "'random' expects 1 argument(s), got 0"). */
const BUILTINS: Record<string, Sig> = {
  ...exact({
    abs: 1,
    floor: 1,
    ceil: 1,
    trunc: 1,
    round: 1,
    frac: 1,
    min: 2,
    max: 2,
    clamp: 3,
    sqrt: 1,
    sin: 1,
    cos: 1,
    tan: 1,
    asin: 1,
    acos: 1,
    atan: 1,
    atan2: 2,
    exp: 1,
    log: 1,
    log2: 1,
    pow: 2,
    hypot: 2,
    hypot3: 3,
    mod: 2,
    mix: 3,
    smoothstep: 3,
    bezierQuadratic: 4,
    bezierCubic: 5,
    random: 1,
    wave: 1,
    square: 2,
    triangle: 1,
    time: 1,
    array: 1,
    arrayLength: 1,
    arrayForEach: 2,
    arrayMapTo: 3,
    arrayMutate: 2,
    arrayReduce: 3,
    arraySum: 1,
    arraySort: 1,
    arraySortBy: 2,
  }),
  phasorHz: { min: 1, max: 3 },
  phasorBpm: { min: 1, max: 3 },
  phasorSec: { min: 1, max: 3 },
  phasorMin: { min: 1, max: 3 },
  phasorHr: { min: 1, max: 3 },
  arrayReplaceAt: { atLeast: 2 },
  arrayReplace: { atLeast: 1 },
  // the beat phasors ("custom phasors")
  phasorBeat: { min: 0, max: 2 },
  beat: { min: 0, max: 2 },
  phasorBar: { min: 0, max: 2 },
}

/** Imports (its messages read "import 'scale' expects 2 argument(s), got 1"). */
const IMPORTS: Record<string, Sig> = {
  ...exact({
    hsv: 3,
    time: 1,
    analogRead: 1,
    pinMode: 2,
    digitalWrite: 2,
    digitalRead: 1,
    rgb: 3,
    touchRead: 1,
    touchCount: 0,
    touch: 1,
    touchX: 1,
    touchY: 1,
    analogCount: 0,
    analog: 1,
    analogX: 1,
    analogY: 1,
    buttonCount: 0,
    buttonIsDown: 1,
    buttonIsHeld: 1,
    buttonClickedEvent: 1,
    buttonHoldEvent: 1,
    buttonX: 1,
    buttonY: 1,
    rotaryCount: 0,
    rotary: 1,
    rotaryX: 1,
    rotaryY: 1,
    hsv24: 3,
    clockYear: 0,
    clockMonth: 0,
    clockDay: 0,
    clockHour: 0,
    clockMinute: 0,
    clockSecond: 0,
    clockWeekday: 0,
    resetTransform: 0,
    transform: 16,
    translate: 2,
    scale: 2,
    rotateX: 1,
    rotateY: 1,
    rotateZ: 1,
    rotate: 1,
    translate3D: 3,
    scale3D: 3,
    setPalette: 1,
    paletteCount: 0,
    agc: 0,
    tempo: 0,
    beatConfidence: 0,
    setPaletteFrom: 1,
    pixelMapDimensions: 0,
    has2DMap: 0,
    has3DMap: 0,
    mapPixels: 1,
    perlin: 4,
    perlinRidge: 7,
    perlinFbm: 6,
    perlinTurbulence: 6,
    prngSeed: 1,
    prng: 1,
    setPerlinWrap: 3,
    nodeId: 0,
    sequencerNext: 0,
    sequencerGetMode: 0,
    playlistGetPosition: 0,
    playlistSetPosition: 1,
    playlistGetLength: 0,
    particlesCreate: 2,
    particlesX: 1,
    particlesY: 1,
    particlesZ: 1,
    particlesRadius: 1,
    particlesBuild: 1,
  }),
  paint: { atLeast: 1 },
  particlesQuery: { atLeast: 3 },
  particlesProximity: { atLeast: 2 },
  particlesDensity: { atLeast: 3 },
}

/** The array methods' built-ins (a.forEach(fn) is arrayForEach(a, fn): the array counts as an argument). */
export const METHOD_BUILTINS: Record<string, string> = {
  forEach: 'arrayForEach',
  mapTo: 'arrayMapTo',
  mutate: 'arrayMutate',
  reduce: 'arrayReduce',
  sum: 'arraySum',
  sort: 'arraySort',
  sortBy: 'arraySortBy',
  replaceAt: 'arrayReplaceAt',
  replace: 'arrayReplace',
}

const fits = (s: Sig, n: number): boolean =>
  'arity' in s ? n === s.arity : 'atLeast' in s ? n >= s.atLeast : n >= s.min && n <= s.max
const wanted = (s: Sig): string =>
  'arity' in s ? String(s.arity) : 'atLeast' in s ? `at least ${s.atLeast}` : `${s.min} to ${s.max}`

/** Firmware 4's complaint about a call to ``name`` with ``count`` arguments ('' when it's fine or not a built-in). */
export function arityProblem(name: string, count: number): string {
  if (count > 20) return `call with ${count} arguments (limit 20)`
  const b = BUILTINS[name]
  if (b) return fits(b, count) ? '' : `'${name}' expects ${wanted(b)} argument(s), got ${count}`
  const i = IMPORTS[name]
  if (i) return fits(i, count) ? '' : `import '${name}' expects ${wanted(i)} argument(s), got ${count}`
  return ''
}
