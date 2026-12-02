// "Get from online library…" on the Patterns tab (desktop app): the most popular patterns from the
// Pixelblaze pattern library (patterns.electromage.com), ticked and added to the user's own library.
// The app ships none of them; they are downloaded on request, like the device's own Get Patterns.

import { type OnlinePattern, api, message } from './bridge.ts'
import { $, el } from './dom.ts'
import { KINDS, type Kind, matchesKind } from './patternKinds.ts'
import { kindsOf, renderPatternList } from './patternsTab.ts'
import { save, state, uid } from './state.ts'
import { queuePreview } from './thumbs.ts'
import { seedPopularPatterns, seedSoundPatterns } from './seedPatterns.ts'
import { libraryReady } from './libraryFile.ts'

const TOP = 30
const originOf = (p: OnlinePattern) => `electromage:${p.id}`

let found: OnlinePattern[] = []
const ticked = new Set<string>()
let filter: Kind | 'All' = 'All'

const inLibrary = (p: OnlinePattern): boolean =>
  state.patterns.some((x) => x.origin === originOf(p) || (x.name === p.name && x.source === p.source))

function tickTop(): void {
  ticked.clear()
  for (const p of found.filter((x) => !inLibrary(x)).slice(0, TOP)) ticked.add(p.id)
}

function render(note = '', kind: '' | 'ok' | 'err' = ''): void {
  const box = $('onlineBox')
  box.innerHTML = ''
  box.append(
    el('div', {
      cls: 'muted small',
      textContent:
        'Patterns shared by the Pixelblaze community at patterns.electromage.com, most popular first. Their ' +
        'authors licensed them for use with Pixelblaze. The ticked ones are copied into your library.',
    })
  )
  const bar = el('div', { cls: 'toolbar' })
  const group = el('div', { cls: 'btn-group' })
  for (const f of ['All', ...KINDS] as (Kind | 'All')[]) {
    const b = el('button', {
      cls: 'btn xs' + (f === filter ? ' primary' : ''),
      type: 'button',
      textContent: f === 'Sound' ? 'Sound reactive' : f,
    })
    b.addEventListener('click', () => {
      filter = f
      render()
    })
    group.append(b)
  }
  bar.append(group)
  box.append(bar)

  const list = el('div', { cls: 'onlinelist' })
  found.forEach((p, i) => {
    const kinds = kindsOf(p.source)
    if (!matchesKind(kinds, filter)) return
    const have = inLibrary(p)
    const c = el('input', { type: 'checkbox', checked: have || ticked.has(p.id), disabled: have })
    c.addEventListener('change', () => {
      if (c.checked) ticked.add(p.id)
      else ticked.delete(p.id)
      render()
    })
    const label = el('label', { cls: 'small' }, c, el('span', { textContent: `${i + 1}. ${p.name}` }))
    for (const k of kinds) label.append(el('span', { cls: 'tag kind k' + k, textContent: k }))
    if (have) label.append(el('span', { cls: 'tag', textContent: 'in library' }))
    label.append(el('span', { cls: 'muted votes', textContent: `▲ ${p.votes}` }))
    list.append(label)
  })
  if (!list.childElementCount)
    list.append(el('div', { cls: 'empty', textContent: `None of these are ${filter} patterns.` }))
  box.append(list)

  const add = el('button', {
    cls: 'btn primary',
    type: 'button',
    textContent: `Add ${ticked.size} to library`,
    disabled: !ticked.size,
  })
  add.addEventListener('click', () => {
    let added = 0
    for (const p of found) {
      if (!ticked.has(p.id) || inLibrary(p)) continue
      const id = uid()
      state.patterns.push({ id, name: p.name, source: p.source, origin: originOf(p) })
      queuePreview(id)
      added++
    }
    ticked.clear()
    save()
    renderPatternList()
    render(`Added ${added} pattern${added === 1 ? '' : 's'} to your library.`, 'ok')
  })
  const top = el('button', { cls: 'btn', type: 'button', textContent: `Tick the top ${TOP}` })
  top.addEventListener('click', () => {
    tickTop()
    render()
  })
  const none = el('button', { cls: 'btn', type: 'button', textContent: 'Untick all' })
  none.addEventListener('click', () => {
    ticked.clear()
    render()
  })
  const close = el('button', { cls: 'btn', type: 'button', textContent: 'Close' })
  close.addEventListener('click', () => (box.hidden = true))
  box.append(
    el(
      'div',
      { cls: 'toolbar' },
      add,
      top,
      none,
      close,
      el('span', { cls: 'small ' + (kind || 'muted'), textContent: note })
    )
  )
}

async function open(): Promise<void> {
  const box = $('onlineBox')
  box.hidden = false
  if (found.length) return render()
  box.textContent = 'Getting the most popular patterns…'
  try {
    found = await api().library_popular(100)
    tickTop()
    render()
  } catch (e) {
    box.textContent = message(e)
    box.className = 'card err'
  }
}

export function setupOnlineLibrary(): void {
  const btn = $('onlineBtn')
  btn.hidden = false
  btn.addEventListener('click', () => void open())
  // The first time, put the 30 most popular patterns straight into the library.
  libraryReady()
    .then(async () => (await seedPopularPatterns()) + (await seedSoundPatterns()))
    .then((n) => {
      if (!n) return
      renderPatternList()
      const m = $('importMsg')
      m.textContent = `Added ${n} popular and sound-reactive patterns from the online library.`
      m.className = 'small ok'
    })
    .catch(() => {
      /* offline: tried again next start */
    })
}
