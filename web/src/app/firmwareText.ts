// Plain words about a Pixelblaze's firmware. No page here, so it can be tested on its own.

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
