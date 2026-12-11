// What kind of pattern a source is: 1D, 2D and/or 3D (which render functions it exports) and
// whether it listens to the sound sensor. Pure, so it is tested under Node.

export type Kind = '1D' | '2D' | '3D' | 'Sound'
export const KINDS: Kind[] = ['1D', '2D', '3D', 'Sound']

/** Drop comments so a commented-out render2D doesn't count. Strings are left alone (good enough here). */
const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')

const exportsFn = (code: string, name: string): boolean =>
  new RegExp(`export\\s+(?:function\\s+${name}\\s*\\(|(?:var|let|const)\\s+${name}\\s*=)`).test(code)

// The sensor board's sound variables (see the Pixelblaze expression docs).
const SOUND = /\b(?:frequencyData|energyAverage|maxFrequency|maxFrequencyMagnitude)\b/

export function patternKinds(source: string): Kind[] {
  const code = stripComments(source)
  const kinds: Kind[] = []
  if (exportsFn(code, 'render')) kinds.push('1D')
  if (exportsFn(code, 'render2D')) kinds.push('2D')
  if (exportsFn(code, 'render3D')) kinds.push('3D')
  if (SOUND.test(code)) kinds.push('Sound')
  return kinds
}

/** Does a pattern with these kinds show under this filter? ('All' shows everything.) */
export const matchesKind = (kinds: Kind[], filter: Kind | 'All'): boolean => filter === 'All' || kinds.includes(filter)

/** Patterns for testing a setup rather than for show: the Input emulator's tests, axis and map checks, test patterns,
 * colour and white tests, the mapper's scan loop, pin finders. From the name, so a pattern of the user's joins by
 * having "test" in its name. */
const TESTING = /\btests?\b|\btesting\b|diagnostic|calibrat|scan loop|axis sweep|map coverage|wiggle finder|pin finder/i

export const isTesting = (name: string): boolean => TESTING.test(name)
