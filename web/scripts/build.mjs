// Build the app's UI (the Pixelblaze emulator plus "Map from videos") into one self-contained HTML file.
//   node scripts/build.mjs   ->  ../src/pbmapper/ui/index.html
// The file also works on its own in a browser (without the video import, which needs the desktop app).
import { build } from 'esbuild'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const result = await build({
  entryPoints: [join(root, 'src/app/main.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  minify: true,
  write: false,
  legalComments: 'eof', // keeps Ace's BSD license notice in the bundle
  charset: 'utf8',
})
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const template = readFileSync(join(root, 'src/index.html'), 'utf8')
const html = template.replace('/*__BUNDLE__*/', () => js)
const outDir = join(root, '..', 'src', 'pbmapper', 'ui')
mkdirSync(outDir, { recursive: true })
const out = join(outDir, 'index.html')
writeFileSync(out, html)
console.log(`wrote ${out} (${(html.length / 1024).toFixed(1)} KB)`)
