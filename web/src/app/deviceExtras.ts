// Settings tab, desktop app: the Pixelblaze settings that need more than one control, as its own Settings page has
// them: the Output Expander's channel table, group sync (which Pixelblaze this one follows, and which follow it),
// and firmware (check, update, and on an XL the file system image backup). deviceSettings.ts places them.

import { type DeviceInfo, type DevicePeer, type ExpanderChannel, type UpgradeState, api, message } from './bridge.ts'
import { confirmInline } from './confirmInline.ts'
import { connection } from './connection.ts'
import { COLOR_ORDERS } from './deviceOptions.ts'
import { el } from './dom.ts'
import { liveDeviceStats } from './liveView.ts'
import { autoStarts, expanderGap, expanderOverLimit } from './expanderTable.ts'

export interface ExtrasContext {
  dev: DeviceInfo
  values: Record<string, unknown>
  write(changes: Record<string, unknown>): Promise<void>
  rerender(): void
  status(text: string, kind?: '' | 'ok' | 'err'): void
  /** Read the Pixelblaze's settings again (after it restarted with new firmware). */
  reload(): void
}

const CH_TYPES: [number, string][] = [
  [1, 'WS2812'],
  [3, 'APA102 data'],
  [4, 'APA102 clock'],
]

// ── Output Expander ────────────────────────────────────────────────────────────────────────────

let table: ExpanderChannel[] | null = null
let tableFor = ''

export function expanderRow(ctx: ExtrasContext): HTMLElement {
  const box = el('div', { cls: 'expander' })
  const msg = el('div', { cls: 'small muted' })
  if (tableFor !== ctx.dev.address) {
    table = null
    tableFor = ctx.dev.address
    box.append(el('div', { cls: 'small muted', textContent: 'Reading the Output Expander table…' }))
    void api()
      .device_expander(ctx.dev.address)
      .then((t) => {
        table = t
        ctx.rerender()
      })
      .catch((e) => {
        table = []
        msg.textContent = message(e)
      })
    return box
  }
  const chs = table ?? []
  const send = async (next: ExpanderChannel[]) => {
    const gap = expanderGap(next)
    table = next
    if (gap) {
      ctx.status(gap, 'err')
      ctx.rerender()
      return
    }
    try {
      ctx.status('Saving the Output Expander table…')
      table = await api().device_set_expander(ctx.dev.address, next)
      ctx.values.pixelCount = table.reduce((t, c) => t + c.pixels, 0)
      ctx.status('Saved. The pixel count is the outputs added up.', 'ok')
      void connection.refresh()
    } catch (e) {
      ctx.status(`Couldn't save: ${message(e)}`, 'err')
    }
    ctx.rerender()
  }
  const boards = [...new Set(chs.map((c) => c.channel >> 3))].sort((a, b) => a - b)
  for (const b of boards) {
    const head = el('div', { cls: 'toolbar' }, el('b', { textContent: `Board at address ${b}` }))
    const auto = el('button', { cls: 'btn xs', type: 'button', textContent: 'Auto first pixels' })
    auto.title = 'Number the outputs one after another, with no gaps'
    auto.addEventListener('click', () => void send(autoStarts(chs)))
    const remove = el('button', { cls: 'btn xs', type: 'button', textContent: 'Remove board' })
    remove.addEventListener('click', () => void send(chs.filter((c) => c.channel >> 3 !== b)))
    head.append(auto, remove)
    const grid = el('table', { cls: 'vars' })
    grid.append(
      el(
        'tr',
        {},
        ...['Output', 'Type', 'First pixel', 'Pixels', 'Color order'].map((t) => el('th', { textContent: t }))
      )
    )
    for (const c of chs.filter((x) => x.channel >> 3 === b).sort((x, y) => x.channel - y.channel)) {
      const change = (patch: Partial<ExpanderChannel>) =>
        void send(chs.map((x) => (x.channel === c.channel ? { ...x, ...patch } : x)))
      const type = el('select')
      for (const [v, t] of CH_TYPES) type.append(el('option', { value: String(v), textContent: t }))
      type.value = String(c.type)
      type.addEventListener('change', () =>
        change({ type: Number(type.value), pixels: type.value === '4' ? 0 : c.pixels })
      )
      const num = (v: number, max: number, key: 'start' | 'pixels') => {
        const i = el('input', { type: 'number', min: '0', max: String(max), step: '1', value: String(v) })
        i.style.width = '6em'
        i.disabled = key === 'pixels' && c.type === 4
        i.addEventListener('change', () => change({ [key]: Math.max(0, Math.min(max, Math.round(Number(i.value)))) }))
        return i
      }
      const order = el('select')
      for (const o of COLOR_ORDERS)
        if (!o.includes('W') || c.type === 1) order.append(el('option', { value: o, textContent: o }))
      order.value = c.colorOrder
      order.addEventListener('change', () => change({ colorOrder: order.value }))
      grid.append(
        el(
          'tr',
          {},
          el('td', { textContent: String((c.channel & 7) + 1) }),
          el('td', {}, type),
          el('td', {}, num(c.start, 65535, 'start')),
          el('td', {}, num(c.pixels, 1600, 'pixels')),
          el('td', {}, order)
        )
      )
    }
    box.append(head, grid)
  }
  const add = el('button', { cls: 'btn xs', type: 'button', textContent: 'Add board' })
  add.title = 'Add the next Output Expander board (address set by its jumpers), with its eight outputs'
  const free = [0, 1, 2, 3, 4, 5, 6, 7].find((b) => !boards.includes(b))
  add.disabled = free === undefined
  add.addEventListener('click', () => {
    if (free === undefined) return
    const at = chs.reduce((t, c) => Math.max(t, c.start + c.pixels), 0)
    const added = [0, 1, 2, 3, 4, 5, 6, 7].map((o) => ({
      channel: free * 8 + o,
      type: 1,
      colorOrder: 'GRB',
      pixels: 0,
      start: at,
    }))
    table = [...chs, ...added] // all empty: nothing to send until an output gets pixels
    ctx.rerender()
  })
  const over = expanderOverLimit(chs)
  box.append(
    el('div', { cls: 'toolbar' }, add),
    ...(over ? [el('p', { cls: 'v4hint warn', textContent: over })] : []),
    msg
  )
  if (!chs.length) msg.textContent = 'No boards yet. Add one for each Output Expander wired to this Pixelblaze.'
  return box
}

// ── Group sync ────────────────────────────────────────────────────────────────────────────────

let peers: DevicePeer[] = []
let peersFor = ''
let peersAt = 0

function loadPeers(ctx: ExtrasContext, force = false): void {
  if (!force && peersFor === ctx.dev.address && performance.now() - peersAt < 30_000) return
  peersFor = ctx.dev.address
  peersAt = performance.now()
  void api()
    .device_peers(ctx.dev.address)
    .then((p) => {
      peers = p.sort((a, b) => (a.name || a.address).localeCompare(b.name || b.address))
      ctx.rerender()
    })
    .catch(() => undefined)
}

const label = (p: DevicePeer) => `${p.name || 'Pixelblaze'} (${p.address})`

/** Which Pixelblaze this one follows: none (Solo / Leader) or one heard on the network. */
export function leaderRow(ctx: ExtrasContext): HTMLElement {
  loadPeers(ctx)
  const now = Number(ctx.values.leaderId ?? 0)
  const s = el('select', { id: 'devset_leaderId' })
  s.append(el('option', { value: '0', textContent: 'Solo / Leader' }))
  for (const p of peers.filter((x) => x.name || x.address))
    s.append(el('option', { value: String(p.id), textContent: `Follow ${label(p)}` }))
  if (now && !peers.some((p) => p.id === now))
    s.append(el('option', { value: String(now), textContent: 'Follow (offline)' }))
  s.value = String(now)
  const ask = el('div')
  s.addEventListener('change', () => {
    const next = Number(s.value)
    if (!next) return void ctx.write({ leaderId: 0 }).then(ctx.rerender)
    void confirmInline(
      ask,
      `Following: ${ctx.dev.name} plays what the leader plays, and its patterns can only be changed from the leader until you set it back to Solo / Leader.`,
      'Follow'
    ).then((ok) => (ok ? ctx.write({ leaderId: next }).then(ctx.rerender) : ctx.rerender()))
  })
  const refresh = el('button', { cls: 'btn xs', type: 'button', textContent: 'Look again' })
  refresh.title = 'List the Pixelblazes on the network again'
  refresh.addEventListener('click', () => loadPeers(ctx, true))
  return el('div', {}, el('div', { cls: 'row2' }, s, refresh), ask)
}

/** Other Pixelblazes that follow this one, and adding or removing them (the setting is the follower's). */
export function followersRow(ctx: ExtrasContext): HTMLElement {
  loadPeers(ctx)
  const box = el('div')
  if (Number(ctx.values.leaderId ?? 0)) {
    box.append(
      el('div', { cls: 'small muted', textContent: 'It follows another Pixelblaze, so it can’t lead a group.' })
    )
    return box
  }
  const chip = Number(ctx.dev.chipId)
  const mine = peers.filter((p) => p.leaderId === chip)
  const free = peers.filter((p) => !p.isFollowing && p.followerCount === 0 && p.name)
  if (!mine.length && !free.length) {
    box.append(
      el('div', { cls: 'small muted', textContent: 'No other Pixelblazes heard on the network that could follow it.' })
    )
    return box
  }
  for (const p of [...mine, ...free]) {
    const follows = mine.includes(p)
    const b = el('button', {
      cls: 'btn xs',
      type: 'button',
      textContent: follows ? 'Stop following' : 'Add as follower',
    })
    b.addEventListener('click', () => {
      b.disabled = true
      b.textContent = 'Updating…'
      void api()
        .device_set_leader(p.address, follows ? 0 : chip)
        .then(() =>
          ctx.status(follows ? `${label(p)} no longer follows.` : `${label(p)} now follows ${ctx.dev.name}.`, 'ok')
        )
        .catch((e) => ctx.status(message(e), 'err'))
        .finally(() => setTimeout(() => loadPeers(ctx, true), 400))
    })
    box.append(el('div', { cls: 'row2' }, el('span', { textContent: label(p) + (follows ? ' follows it' : '') }), b))
  }
  return box
}

// ── Firmware ──────────────────────────────────────────────────────────────────────────────────

const UPGRADE_TEXT: Record<number, string> = {
  1: 'Checking for an update…',
  2: 'Updating: the Pixelblaze restarts by itself when done. Its LEDs stop meanwhile.',
  3: 'The update didn’t work.',
  4: 'Up to date.',
  5: 'An update is available.',
  6: 'Installed. It is restarting to finish; this app reconnects when it’s back…',
  7: 'Updating: the Pixelblaze restarts by itself when done. Its LEDs stop meanwhile.',
}
let upgrade: UpgradeState = { code: 0 }
let upgradeFor = ''
let polling = 0

/** Ask the Pixelblaze where its updater is, every second or two while it's busy; reconnect after it restarts. */
function pollUpgrade(ctx: ExtrasContext): void {
  clearTimeout(polling)
  polling = window.setTimeout(async () => {
    try {
      upgrade = await api().device_upgrade(ctx.dev.address, 'state')
    } catch {
      // restarting: it's gone for a while
      if (upgrade.code === 2 || upgrade.code === 6 || upgrade.code === 7) upgrade = { code: 6 }
    }
    ctx.rerender()
    if ([1, 2, 7].includes(upgrade.code)) pollUpgrade(ctx)
    else if (upgrade.code === 6) waitForRestart(ctx)
  }, 1500)
}

let doneNote = '' // after an update: which firmware it came back with

function waitForRestart(ctx: ExtrasContext): void {
  let tries = 0
  const before = String(ctx.values.ver ?? ctx.dev.firmware)
  const again = () => {
    tries++
    void api()
      .device_info(ctx.dev.address)
      .then((info) => {
        upgrade = { code: 0 }
        doneNote =
          info.firmware !== before
            ? `Updated from ${before} to ${info.firmware}.`
            : `It restarted, but still reports firmware ${info.firmware}: the update may not have taken. Check again.`
        ctx.status(doneNote, info.firmware !== before ? 'ok' : 'err')
        void connection.connect(ctx.dev.address) // afresh: what it is now, not what it was
        ctx.reload()
      })
      .catch(() => {
        if (tries < 40) window.setTimeout(again, 3000)
        else ctx.status('The Pixelblaze hasn’t come back after its update. Find it again from the top bar.', 'err')
      })
  }
  window.setTimeout(again, 8000)
}

export function firmwareRow(ctx: ExtrasContext): HTMLElement {
  if (upgradeFor !== ctx.dev.address) {
    upgradeFor = ctx.dev.address
    upgrade = { code: 0 }
    doneNote = ''
  }
  const box = el('div')
  const line = el('div', { cls: 'small' })
  // The updater's own note ("Starting", "45%") only means something while it installs.
  const progress = [2, 3, 7].includes(upgrade.code) && upgrade.progress ? ` (${upgrade.progress})` : ''
  line.textContent = [
    `Firmware ${String(ctx.values.ver ?? ctx.dev.firmware)}.`,
    upgrade.code ? (UPGRADE_TEXT[upgrade.code] ?? '') + progress : doneNote,
  ]
    .filter(Boolean)
    .join(' ')
  const busy = [1, 2, 6, 7].includes(upgrade.code)
  const check = el('button', { cls: 'btn xs', type: 'button', textContent: 'Check for an update', disabled: busy })
  check.addEventListener('click', () => {
    doneNote = ''
    upgrade = { code: 1 }
    ctx.rerender()
    void api()
      .device_upgrade(ctx.dev.address, 'check')
      .then((s) => {
        upgrade = s.code ? s : { code: 1 }
        ctx.rerender()
        pollUpgrade(ctx)
      })
      .catch((e) => ctx.status(message(e), 'err'))
  })
  const ask = el('div')
  const run = el('button', {
    cls: 'btn xs primary',
    type: 'button',
    textContent: 'Update now',
    disabled: upgrade.code !== 5,
  })
  run.title = 'The Pixelblaze downloads its new firmware itself and restarts'
  run.addEventListener('click', () => {
    void confirmInline(
      ask,
      `${ctx.dev.name} downloads and installs its new firmware, then restarts. Its LEDs stop for a minute or two, and this app reconnects when it's back. Don't unplug it meanwhile.`,
      'Update'
    ).then((ok) => {
      if (!ok) return
      upgrade = { code: 2 }
      ctx.rerender()
      void api()
        .device_upgrade(ctx.dev.address, 'update')
        .then((s) => {
          if (s.code) upgrade = s
          ctx.rerender()
          pollUpgrade(ctx)
        })
        .catch((e) => ctx.status(message(e), 'err'))
    })
  })
  box.append(line, el('div', { cls: 'toolbar' }, check, run), ask)
  // What ElectroMage's "Upgrading to v4" page warns about.
  const fw = parseFloat(String(ctx.values.ver ?? ctx.dev.firmware)) || 0
  box.append(
    el('p', {
      cls: 'v4hint',
      textContent:
        fw >= 4
          ? 'Going back to firmware 3: not below 3.70, set the sequencer to Off first, and restore a backup made ' +
            'before the upgrade.'
          : fw >= 3
            ? 'Before updating to firmware 4, make a backup (below). After the update its old patterns stay hidden ' +
              'until they are converted: its own page offers "Convert your patterns" under Settings > Update, or ' +
              "restore this app's backup, which compiles them again for firmware 4."
            : '',
    })
  )
  // Pixelblaze XL (large storage): a copy of its whole file system, restored by holding its button at power-up.
  const st = liveDeviceStats()
  if ((st.storageSize ?? 0) >= 2e6) {
    const img = el('button', { cls: 'btn xs', type: 'button', textContent: 'Back up file system image' })
    img.title = 'XL only: copies everything to its spare space. Hold its button at power-up to restore it.'
    img.addEventListener(
      'click',
      () =>
        void api()
          .device_backup_file_system_image(ctx.dev.address)
          .then(() => ctx.status('Image backup started: its LEDs go off until it finishes.', 'ok'))
          .catch((e) => ctx.status(message(e), 'err'))
    )
    box.append(el('div', { cls: 'toolbar' }, img))
  }
  return box
}
