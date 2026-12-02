// Errors reported to the pattern author, with the line they're on.

export class PatternError extends Error {
  line: number
  col: number
  constructor(message: string, line = 0, col = 0) {
    super(line ? `Line ${line}: ${message}` : message)
    this.line = line
    this.col = col
  }
}
