// Reading pattern files: plain source (.js / .txt), or a Pixelblaze export (.epe).
//
// An .epe is JSON, as the Pixelblaze's own web page (and tools such as PXLBLZ-IDE) export it:
//   { "name": "...", "id": "...", "sources": { "main": "<pattern code>" }, "preview": "<base64 JPEG>" }

export interface PatternFile {
  name: string
  source: string
  /** The export's preview image as a data URL, if it had one. */
  preview?: string
}

const baseName = (file: string) => file.replace(/\.(js|txt|epe)$/i, '')

/** Parse an .epe export. Throws an Error with a user-facing message if it isn't one. */
export function parseEpe(text: string, fileName = 'pattern.epe'): PatternFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`${fileName} isn't a Pixelblaze export (.epe): it isn't JSON.`)
  }
  const obj = (data ?? {}) as Record<string, unknown>
  const sources = obj.sources as Record<string, unknown> | undefined
  const source = sources && typeof sources === 'object' ? sources.main : undefined
  if (typeof source !== 'string') throw new Error(`${fileName} has no pattern code in it (sources.main is missing).`)
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : baseName(fileName)
  const preview =
    typeof obj.preview === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(obj.preview) && obj.preview.length > 16
      ? `data:image/jpeg;base64,${obj.preview.replace(/\s+/g, '')}`
      : undefined
  return { name, source, preview }
}

/** An .epe export of a pattern (the format the Pixelblaze's web page imports). */
export function toEpe(p: { name: string; source: string; preview?: string; id?: string }): string {
  const preview = p.preview?.startsWith('data:image/jpeg;base64,') ? p.preview.split(',', 2)[1] : ''
  return JSON.stringify({ name: p.name, id: p.id ?? '', sources: { main: p.source }, preview }, null, 2)
}

/** Read a pattern from a chosen file: .epe exports are unpacked, anything else is taken as source. */
export async function readPatternFile(file: File): Promise<PatternFile> {
  const text = await file.text()
  if (/\.epe$/i.test(file.name)) return parseEpe(text, file.name)
  return { name: baseName(file.name), source: text }
}
