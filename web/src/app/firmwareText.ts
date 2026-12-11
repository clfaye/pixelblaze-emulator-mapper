// Plain words about a Pixelblaze's firmware. No page here, so it can be tested on its own.

import type { DeviceInfo } from './bridge.ts'

/** Code the older firmware's compiler can't read, by the name it gives ("Unsupported type ArrayExpression"). */
const OLDER_SYNTAX: Record<string, string> = {
  ArrayExpression: 'a list written as [a, b, …] (make it with array(n) and set each value instead)',
  ArrowFunctionExpression: 'an arrow function (=>) (write function name(…) { … } instead)',
  TemplateLiteral: 'a `template string`',
}

/** The device compiler's complaint in plain words: on older firmware, an unknown name is a newer built-in it lacks,
 * and unsupported code is something it can't read yet. */
export function compileProblem(error: string, dev: { firmware: string; supported: boolean }): string {
  if (!dev.supported) {
    const sym = /Undefined symbol (\w+)/.exec(error)?.[1]
    // A long SHOUTED_NAME isn't a function anyone forgot: authors write one on purpose so a pattern won't compile
    // where it doesn't work (the "Music Sequencer - for V3 ONLY" pattern has BY_REMOVING_THESE_INVALID_LINES…).
    if (sym && /^[A-Z0-9_]{16,}$/.test(sym))
      return `This pattern stops itself from running on firmware ${dev.firmware}: its author put in the line ${sym}, which isn't code, so it won't compile here. Read the notes at the top of the pattern.`
    if (sym)
      return `This pattern uses ${sym}, which firmware ${dev.firmware} doesn't have (it came later). Change the pattern, or use a Pixelblaze 3.`
    const kind = /Unsupported type (\w+)/.exec(error)?.[1]
    if (kind)
      return `This pattern uses ${OLDER_SYNTAX[kind] ?? `code written a newer way (${kind})`}, which firmware ${dev.firmware} can't read. Change the pattern, or use a Pixelblaze 3.`
    const args = /operation arguments for (\w+)/.exec(error)?.[1]
    if (args)
      return `This pattern calls ${args} the newer way; on firmware ${dev.firmware} it takes a different number of values. Change the pattern, or use a Pixelblaze 3.`
  }
  return `The Pixelblaze's compiler said: ${error}`
}

/** What this app can do with it, in one line ('' for everything). */
export function whatWorks(d: DeviceInfo): string {
  if (d.supported) return ''
  if (d.error) return `It announced itself at ${d.address} but this app couldn't reach it (${d.error}).`
  if (d.level === 'basic')
    return `Firmware ${d.firmware}: its preview, patterns (play, edit, save, copy, delete), playlist, map, controls, settings and firmware update work here. Changing its WiFi and whole-device backups need firmware 3.5 or later (a Pixelblaze 3).`
  return `Firmware ${d.firmware}: this app can't connect to it (it needs firmware 2.0 or later). Use its own page at http://${d.address}.`
}
