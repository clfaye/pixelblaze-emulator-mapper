// Runs the Pixelblaze's own pattern compiler, fetched from the device's web page, inside a sandboxed
// iframe. The sandbox (scripts only, opaque origin) keeps that code away from this page, its storage
// and the app's Python bridge; the only way in or out is postMessage.

const RUNNER = `<!doctype html><script>
window.addEventListener('message', function (ev) {
  var d = ev.data || {}
  var reply = function (r) { r.id = d.id; parent.postMessage(r, '*') }
  try {
    if (d.env !== undefined) { (0, eval)(d.env); window.__loaded = true }
    if (!window.__loaded || typeof compilePattern !== 'function') throw new Error('compiler not loaded')
    var out = compilePattern(d.src)
    reply(out.ok ? { ok: true, bytecode: out.bytecode } : { ok: false, error: out.error })
  } catch (e) {
    reply({ ok: false, error: String(e && e.message ? e.message : e) })
  }
})
</script>` // (the build escapes "</script" inside the bundle)

export interface CompileResult {
  ok: boolean
  bytecode?: number[]
  error?: string
}

let frame: HTMLIFrameElement | null = null
let ready: Promise<void> | null = null
let loadedEnv: string | null = null
let nextId = 1

function runner(): Promise<void> {
  if (!ready) {
    frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.hidden = true
    frame.srcdoc = RUNNER
    ready = new Promise((resolve) => frame!.addEventListener('load', () => resolve(), { once: true }))
    document.body.appendChild(frame)
  }
  return ready
}

/** Compile pattern source with the device compiler in ``env`` (loaded once per distinct env). */
export async function compileWithDevice(env: string, src: string, timeoutMs = 20000): Promise<CompileResult> {
  await runner()
  const id = nextId++
  const target = frame!.contentWindow!
  const message: { id: number; src: string; env?: string } = { id, src }
  if (env !== loadedEnv) message.env = env
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => finish({ ok: false, error: 'the compiler took too long' }), timeoutMs)
    function onMessage(ev: MessageEvent): void {
      if (ev.source !== target || !ev.data || ev.data.id !== id) return
      finish(ev.data as CompileResult)
    }
    function finish(r: CompileResult): void {
      window.clearTimeout(timer)
      window.removeEventListener('message', onMessage)
      if (r.ok) loadedEnv = env
      resolve(r)
    }
    window.addEventListener('message', onMessage)
    target.postMessage(message, '*')
  })
}
