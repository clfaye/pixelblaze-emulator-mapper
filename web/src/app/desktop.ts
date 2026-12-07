// The "Map from videos" tab. Only shown in the desktop app, where Python
// (window.pywebview.api) decodes the clips, solves the 3D positions and talks to the Pixelblaze.

import { type BuildResult, type ClipInfo, type WeakSpotInfo, api } from './bridge.ts'
import { setupDevicePanel } from './devicePanel.ts'
import { setupScanPreview, showBuiltMap, showCoverage } from './scanPreview.ts'
import { COVERAGE, buildReport } from './scanReport.ts'

const swatch = (c: readonly number[]) =>
  `<span class="swatch" style="background: rgb(${c.map((v) => Math.round(v * 255)).join(', ')})"></span>`
import { $, esc } from './dom.ts'

export interface ScanHooks {
  pixelCount(): number
  /** Add or replace a saved pattern by name, and play it. */
  playPattern(name: string, source: string): void
  /** Put a map into the Mapper editor, apply and save it. */
  setMap(text: string): void
  /** Switch the Mapper preview to show the playing pattern. */
  showPatternInPreview(): void
  /** Change the pixel count (Settings), as if typed there. */
  setPixelCount(n: number): void
  /** The Mapper's Fill / Contain choice. */
  mapMode(): 'fill' | 'contain'
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

function flash(id: string, text: string): void {
  const e = $(id)
  e.textContent = text
  window.setTimeout(() => {
    if (e.textContent === text) e.textContent = ''
  }, 3000)
}

export function formatMap(points: number[][]): string {
  return (
    '[\n' +
    points.map((p) => '  [' + p.map((v) => String(Math.round(v * 10) / 10)).join(', ') + ']').join(',\n') +
    '\n]'
  )
}

/** A Pixelblaze pattern that colors each LED by how it was placed. */
export function coverageSource(status: number[], views: number[]): string {
  // The build report's colours (scanReport.ts): 0 found by 2+ clips green, 1 by one clip blue, 2 filled in yellow,
  // 3 never seen red.
  const code = status.map((s, i) => (s === 1 ? (views[i] >= 2 ? 0 : 1) : s === 2 ? 2 : 3))
  const rows: string[] = []
  for (let i = 0; i < code.length; i += 40) rows.push(code.slice(i, i + 40).join(', '))
  return `/*
  Map coverage, made by Pixelblaze Emulator Mapper.
  Green: found by two or more clips. Blue: found by one clip only. Yellow: filled
  in between found neighbours. Red (pulsing): never seen. Film more clips from
  where the blue, yellow and red LEDs face to improve them.
*/
var t = 0
var c = [
  ${rows.join(',\n  ')}
]
export function beforeRender(delta) { t = time(0.04) }
export function render(index) {
  k = index < ${code.length} ? c[index] : 3
  if (k == 0) rgb(0.1, 0.85, 0.2)
  else if (k == 1) rgb(0.15, 0.45, 1)
  else if (k == 2) rgb(1, 0.85, 0)
  else hsv(0, 1, 0.55 + 0.45 * wave(t))
}
`
}

export function setupScanPanel(hooks: ScanHooks): void {
  const card = $('scanCard')
  const clips: ClipInfo[] = []
  let busy = false
  let last: BuildResult | null = null
  const rows = new Map<string, HTMLElement>()

  const n = () => hooks.pixelCount()
  const device = setupDevicePanel(hooks)

  function refresh(): void {
    const good = clips.filter((c) => (c.found ?? 0) > 0)
    $<HTMLButtonElement>('scanBuild').disabled = busy || good.length === 0
    $<HTMLButtonElement>('scanImport').disabled = busy
  }

  function row(c: ClipInfo): HTMLElement {
    let r = rows.get(c.id)
    if (!r) {
      r = document.createElement('div')
      r.className = 'clip'
      r.innerHTML = `<div class="thumb"></div><div><div class="name"></div><div class="msg"></div><div class="bar"><div></div></div></div>
        <button class="btn xs" type="button" title="Remove this clip">✕</button>`
      r.querySelector('button')!.addEventListener('click', () => {
        if (busy) return
        const i = clips.findIndex((x) => x.id === c.id)
        if (i >= 0) clips.splice(i, 1)
        r!.remove()
        rows.delete(c.id)
        void api().forget_clip(c.id)
        refresh()
      })
      $('scanClips').appendChild(r)
      rows.set(c.id, r)
    }
    r.querySelector('.name')!.textContent = c.name
    if (c.thumb) {
      const t = r.querySelector('.thumb')!
      const img = document.createElement('img')
      img.src = c.thumb
      img.alt = 'LEDs found in ' + c.name
      t.replaceWith(img)
      img.className = 'thumb'
    }
    const msg = r.querySelector<HTMLElement>('.msg')!
    if (c.error) {
      msg.className = 'msg err'
      msg.textContent = c.error
      r.querySelector<HTMLElement>('.bar')!.hidden = true
    } else if (c.found !== undefined) {
      msg.className = 'msg ok'
      msg.textContent = `Found ${c.found} of ${n()} LEDs (${c.loops} full loop${c.loops === 1 ? '' : 's'})`
      r.querySelector<HTMLElement>('.bar')!.hidden = true
    }
    return r
  }

  const buildBar = () => $('scanBuildBar').firstElementChild as HTMLElement

  window.pbScan = {
    progress(id, frac, text) {
      const r = rows.get(id)
      if (!r) return
      r.querySelector<HTMLElement>('.bar > div')!.style.width = `${Math.round(frac * 100)}%`
      r.querySelector('.msg')!.textContent = text
    },
    building(frac, text) {
      if (!busy) return
      $('scanBuildBar').hidden = false
      buildBar().style.width = `${Math.round(frac * 100)}%`
      $('scanSummary').textContent = `${text}…`
    },
  }

  async function importVideos(): Promise<void> {
    const paths = await api().pick_videos()
    if (!paths || !paths.length) return
    busy = true
    refresh()
    const todo: [ClipInfo, string][] = []
    for (const p of paths) {
      const c: ClipInfo = { id: Math.random().toString(36).slice(2, 10), name: p.split(/[\\/]/).pop() || p }
      clips.push(c)
      row(c)
      todo.push([c, p])
    }
    for (const [c, p] of todo) {
      try {
        Object.assign(c, await api().decode_clip(c.id, p, n()))
      } catch (e) {
        c.error = String((e as Error).message ?? e)
      }
      row(c)
    }
    busy = false
    refresh()
    // Offer the next step right here, so there's no scrolling back up to the Build button.
    const good = clips.filter((c) => (c.found ?? 0) > 0).length
    if (good) {
      $('scanBuildPromptMsg').textContent = `All clips are read: ${good} of ${clips.length} usable. Build the map now?`
      $('scanBuildPrompt').hidden = false
      $('scanBuildPrompt').scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
  }

  function trimTo(count: number): void {
    if (!last) return
    last = {
      ...last,
      points: last.points.slice(0, count),
      status: last.status.slice(0, count),
      views: last.views.slice(0, count),
      counts: { ...last.counts, beyond_last_seen: 0 },
    }
    hooks.setPixelCount(count)
    device.mapReady(last.points, formatMap(last.points))
    showBuiltMap(last.points, last.status, last.views, hooks.mapMode())
    refresh()
    $('scanTrimNote')?.remove()
    const note = Object.assign(document.createElement('b'), {
      textContent: `Pixel count set to ${count} and map trimmed. Set your Pixelblaze to ${count} pixels too.`,
    })
    $('scanTrim').replaceWith(note)
    if (device.device()?.supported)
      device.setDevicePixels(count).then(
        () => (note.textContent = `Pixel count set to ${count} here and on the Pixelblaze, and map trimmed.`),
        (e) =>
          (note.textContent = `Map trimmed to ${count}, but setting the Pixelblaze failed: ${String(e?.message ?? e)}`)
      )
  }

  async function build(): Promise<void> {
    busy = true
    refresh()
    $('scanBuildPrompt').hidden = true
    const box = $('scanResult')
    box.hidden = false
    showWeak([])
    $('scanSummary').textContent = 'Working out where every LED is…'
    buildBar().style.width = '0%'
    $('scanBuildBar').hidden = false
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    try {
      const ids = clips.filter((c) => (c.found ?? 0) > 0).map((c) => c.id)
      const spacing = Number($<HTMLInputElement>('scanSpacing').value) || 16.7
      const r = await api().build_map(ids, n(), spacing)
      last = r
      device.mapReady(r.points, formatMap(r.points)) // sent where the user chooses (buttons below)
      showBuiltMap(r.points, r.status, r.views, hooks.mapMode()) // and shown on its own, on the right
      // LEDs after the last one any clip saw are most likely not there (pixel count set high on purpose).
      const real = r.last_seen + 1
      const lines = buildReport({
        mode: r.mode,
        clips: r.clips_used.length,
        status: r.status,
        views: r.views,
        lastSeen: r.last_seen,
        rmsPx: r.rms_px,
      })
      if (r.counts.beyond_last_seen > 0)
        lines.push(
          `No LEDs after number ${r.last_seen} showed up in any clip, so your strip looks like it has <b>${real}</b> LEDs. ` +
            `<button class="btn xs primary" id="scanTrim" type="button">Use ${real} pixels</button> ` +
            `<span class="muted small" id="scanTrimNote">(sets the pixel count to ${real}${device.device()?.supported ? ' here and on the Pixelblaze' : ''} and trims the map${device.device()?.supported ? '' : `; set the Pixelblaze to ${real} too`})</span>`
        )
      if (r.mode === '2d' && clips.length > 1)
        lines.push(
          '<span class="warn">The clips were filmed from too similar a spot for 3D, so this is a flat map.</span>'
        )
      else if (r.mode === '2d') lines.push('One clip gives a flat map. Add clips from other spots for 3D.')
      for (const [name, why] of Object.entries(r.clips_rejected))
        lines.push(`<span class="warn">Not used: ${esc(name)}: ${esc(why)}.</span>`)
      lines.push(
        'Check it in the <b>Built map preview</b> (right; <i>Show coverage</i> colours it as above), then send it to the emulator, the Pixelblaze or both.'
      )
      $('scanSummary').innerHTML = lines.join('<br>')
      showWeak(r.weak ?? [])
      $('scanTrim')?.addEventListener('click', () => trimTo(real))
    } catch (e) {
      showWeak([])
      $('scanSummary').innerHTML =
        `<span class="warn">Couldn't build a map: ${esc(String((e as Error).message ?? e))}</span>`
    }
    $('scanBuildBar').hidden = true
    busy = false
    refresh()
  }

  // -- weak spots: one picture per clump of weak LEDs, from the clip that sees them best --------
  let weak: WeakSpotInfo[] = []
  let shownWeak = -1

  function showWeak(list: WeakSpotInfo[]): void {
    weak = list
    $('scanWeak').hidden = list.length === 0
    $('scanWeakSaved').textContent = ''
    $('scanWeakNote').textContent = list.length
      ? `${list.length} place${list.length === 1 ? '' : 's'} where weak LEDs (blue, yellow, red in the report) are close together. ` +
        'Each picture is from the clip that sees them best, with them circled in their colour. Film them from another spot.'
      : ''
    $('scanWeakList').innerHTML = list
      .map(
        (w, k) =>
          `<button class="weakcard" type="button" data-k="${k}" title="${esc(w.summary)}. Best seen in ${esc(w.clip)}.">${w.thumb ? `<img src="${w.thumb}" alt="" />` : ''}` +
          `<span><b>Between LEDs ${w.first} and ${w.last}</b>: ${w.count} weak</span>` +
          `<span>${[
            w.one_view ? `${swatch(COVERAGE.oneClip)}${w.one_view} one clip` : '',
            w.filled_in ? `${swatch(COVERAGE.filledIn)}${w.filled_in} filled in` : '',
            w.guessed ? `${swatch(COVERAGE.neverSeen)}${w.guessed} never seen` : '',
          ]
            .filter(Boolean)
            .join(' · ')}</span>` +
          `<span class="muted">best seen in ${esc(w.clip)}</span></button>`
      )
      .join('')
  }

  async function openWeak(k: number): Promise<void> {
    if (k < 0 || k >= weak.length) return
    shownWeak = k
    const w = weak[k]
    $('weakViewTitle').textContent = `${k + 1} of ${weak.length}: ${w.summary}. Best seen in ${w.clip}.`
    const img = $<HTMLImageElement>('weakViewImg')
    img.src = w.thumb // the small one at once, the full picture when it arrives
    const dlg = $<HTMLDialogElement>('weakView')
    if (!dlg.open) dlg.showModal()
    const full = await api().weak_spot_image(k)
    if (full && shownWeak === k) img.src = full
  }

  $('scanWeakList').addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.weakcard')
    if (card) void openWeak(Number(card.dataset.k))
  })
  $('weakPrev').addEventListener('click', () => void openWeak((shownWeak - 1 + weak.length) % weak.length))
  $('weakNext').addEventListener('click', () => void openWeak((shownWeak + 1) % weak.length))
  $('weakClose').addEventListener('click', () => $<HTMLDialogElement>('weakView').close())
  $('weakView').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') $('weakPrev').click()
    else if (e.key === 'ArrowRight') $('weakNext').click()
  })
  $('scanWeakSave').addEventListener('click', async () => {
    try {
      const where = await api().save_weak_spots()
      if (where) flash('scanWeakSaved', `Saved ${weak.length} pictures to ${where}`)
    } catch (e) {
      flash('scanWeakSaved', `Couldn't save: ${String((e as Error).message ?? e)}`)
    }
  })

  $('scanCopy').addEventListener('click', async () => {
    const src = await api().scan_pattern(n())
    flash(
      'scanCopied',
      (await copyText(src))
        ? `Copied (${n()} pixels). Paste it into a new pattern on the Pixelblaze.`
        : "Couldn't copy; use Save as .js"
    )
  })
  $('scanSaveJs').addEventListener('click', async () => {
    const src = await api().scan_pattern(n())
    const where = await api().save_text(`mapper-scan-${n()}px.js`, src)
    if (where) flash('scanCopied', `Saved ${where}`)
  })
  $('scanTry').addEventListener('click', async () => {
    hooks.playPattern(`Mapper scan loop (${n()} px)`, await api().scan_pattern(n()))
    hooks.showPatternInPreview()
  })
  $('scanImport').addEventListener('click', () => void importVideos())
  $('scanBuild').addEventListener('click', () => void build())
  $('scanBuildNow').addEventListener('click', () => void build())
  $('scanSendEmu').addEventListener('click', () => {
    if (!last) return
    hooks.setMap(formatMap(last.points))
    flash('scanMapCopied', 'The emulator now has this map (Mapper tab).')
  })
  $('scanCoverage').addEventListener('click', () => {
    if (last) showCoverage() // in the built map preview: nothing is sent anywhere
  })
  $('scanCopyMap').addEventListener('click', async () => {
    if (!last) return
    flash(
      'scanMapCopied',
      (await copyText(JSON.stringify(last.points.map((p) => p.map((v) => Math.round(v * 10) / 10)))))
        ? 'Copied. Paste it into the Pixelblaze Mapper tab and click Save.'
        : "Couldn't copy"
    )
  })

  setupScanPreview()
  card.hidden = false
  $('videosTabBtn').hidden = false
  refresh()
  // Pixel count can change in Settings; keep the label current.
}

/** Settings > Support: copy versions and the recent log for a bug report. */
export function setupDiagnostics(): void {
  $('supportBox').hidden = false
  $('diagBtn').addEventListener('click', async () => {
    try {
      const text = await api().diagnostics()
      flash('diagStatus', (await copyText(text)) ? 'Copied. Paste it into your bug report.' : "Couldn't copy")
    } catch (e) {
      flash('diagStatus', `Couldn't collect diagnostics: ${String((e as Error).message ?? e)}`)
    }
  })
}
