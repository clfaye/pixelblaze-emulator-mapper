// Share a pattern to the Pixelblaze pattern library, as firmware 4's page does: its share icon opens
// patterns.electromage.com/share in a dialog (an iframe) and hands it the pattern with
//   postMessage({ source: 'pixelblaze-pattern-api', type: 'SHARE_PATTERN', pattern }, 'https://patterns.electromage.com')
// every 100 ms until the page answers SHARE_ACK. The pattern is { name, id, sources: { main }, preview (base64
// JPEG), controls }. The library's page shows it for review; only the person pressing Share there publishes it. This
// app never submits anything itself, and never puts the pattern in a URL.
//
// In the desktop app the window's page is a file:// page, whose messages the library cannot answer (it replies to
// the sender's origin), so no SHARE_ACK comes: the pattern is still handed over, and sending stops after a few
// seconds or as soon as the person clicks into the library's page, so a resend never overwrites what they type.

import { el, download, safeFile } from './dom.ts'
import { toEpe } from './patternFiles.ts'

import { SHARE_ORIGIN, SHARE_PAGE, SHARE_URL, type SharePattern, isShareAck, shareMessage } from './shareData.ts'

export { type SharePattern, sharePayload } from './shareData.ts'

const RESEND_MS = 100
const RESEND_FOR_MS = 4000
const LOAD_TIMEOUT_MS = 20000

let dialog: HTMLDialogElement | null = null
let closeCurrent: (() => void) | null = null

function browserLink(): HTMLAnchorElement {
  // target=_blank: the desktop app opens it in the person's browser.
  return el('a', {
    href: SHARE_PAGE,
    target: '_blank',
    rel: 'noopener noreferrer',
    textContent: 'open the share page in your browser',
  })
}

/** Open the library's share page with this pattern (the person reviews and shares it there). */
export function openShare(name: string, getPattern: () => Promise<SharePattern>): void {
  closeCurrent?.()
  if (!dialog) {
    dialog = el('dialog', { cls: 'share-dialog', id: 'shareDialog' })
    dialog.setAttribute('aria-labelledby', 'shareTitle')
    document.body.append(dialog)
  }
  const dlg = dialog
  dlg.textContent = ''
  const close = el('button', { cls: 'iconbtn', type: 'button', textContent: '✕' })
  close.setAttribute('aria-label', 'Close')
  const head = el('div', { cls: 'share-head' }, el('h3', { id: 'shareTitle', textContent: `Share ${name}` }), close)
  const status = el('div', { cls: 'small muted share-status', textContent: 'Opening the pattern library…' })
  const body = el('div', { cls: 'share-body' })
  const saveBtn = el('button', { cls: 'btn xs', type: 'button', textContent: 'Save as .epe' })
  const foot = el(
    'div',
    { cls: 'small muted share-foot' },
    'Nothing is published until you press Share on the library’s page. Not loading here? ',
    browserLink(),
    ' and drop the pattern’s .epe file on it: ',
    saveBtn
  )
  dlg.append(head, status, body, foot)

  let pattern: SharePattern | null = null
  let timer = 0
  let loadTimer = 0
  let stopAt = 0
  let frame: HTMLIFrameElement | null = null

  const stopSending = () => {
    window.clearInterval(timer)
    timer = 0
  }
  const onMessage = (e: MessageEvent) => {
    if (!frame || e.source !== frame.contentWindow || !isShareAck(e.origin, e.data)) return
    stopSending()
    status.textContent = 'The library has your pattern: check it there, then press its Share button to publish it.'
  }
  // Clicking into the library's page moves the focus out of this window: stop resending, so it can't undo edits.
  const onBlur = () => {
    if (document.activeElement === frame) stopSending()
  }
  const cleanup = () => {
    stopSending()
    window.clearTimeout(loadTimer)
    window.removeEventListener('message', onMessage)
    window.removeEventListener('blur', onBlur)
    frame?.remove()
    frame = null
    closeCurrent = null
    if (dlg.open) dlg.close()
  }
  closeCurrent = cleanup
  close.addEventListener('click', cleanup)
  dlg.onclose = cleanup
  dlg.oncancel = null

  const fallback = (why: string) => {
    stopSending()
    frame?.remove()
    frame = null
    status.className = 'small err share-status'
    status.textContent = ''
    status.append(`${why} You can `, browserLink(), ', then drop the pattern’s .epe file (Save as .epe) on it.')
  }
  saveBtn.addEventListener('click', () => {
    if (!pattern) return
    void download(
      `${safeFile(pattern.name)}.epe`,
      toEpe({
        name: pattern.name,
        id: pattern.id,
        source: pattern.sources.main,
        preview: pattern.preview ? `data:image/jpeg;base64,${pattern.preview}` : undefined,
      }),
      'application/json'
    )
  })
  saveBtn.disabled = true

  if (!dlg.open) dlg.showModal()
  window.addEventListener('message', onMessage)
  window.addEventListener('blur', onBlur)

  getPattern()
    .then((p) => {
      if (closeCurrent !== cleanup) return
      pattern = p
      saveBtn.disabled = false
      if (typeof navigator !== 'undefined' && navigator.onLine === false)
        return fallback('This computer looks offline, so the pattern library can’t open.')
      const f = el('iframe', { src: SHARE_URL, title: 'patterns.electromage.com' })
      f.setAttribute(
        'sandbox',
        'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'
      )
      f.setAttribute('referrerpolicy', 'no-referrer')
      frame = f
      f.addEventListener('load', () => {
        if (frame !== f) return
        window.clearTimeout(loadTimer)
        status.textContent = 'Check the pattern on the library’s page; it is published only if you press Share there.'
        stopSending()
        stopAt = Date.now() + RESEND_FOR_MS
        const send = () => {
          if (Date.now() > stopAt || !f.contentWindow) return stopSending()
          f.contentWindow.postMessage(shareMessage(p), SHARE_ORIGIN)
        }
        send()
        timer = window.setInterval(send, RESEND_MS)
      })
      loadTimer = window.setTimeout(
        () => fallback('The pattern library didn’t load here (no connection, or the window blocked it).'),
        LOAD_TIMEOUT_MS
      )
      body.append(f)
    })
    .catch((e: unknown) => {
      if (closeCurrent !== cleanup) return
      status.className = 'small err share-status'
      status.textContent = `Couldn’t read the pattern to share: ${e instanceof Error ? e.message : String(e)}`
    })
}
