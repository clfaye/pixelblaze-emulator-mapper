// Patterns tab, desktop app: make the Pixelblaze's playlist the same as the emulator's (Send to Pixelblaze), or the
// emulator's the same as the Pixelblaze's (Send to emulator). Each first shows what it will change and waits for OK.
//
// "The same" means the same patterns in the same order with the same times, each with the same code and the same
// control settings. Code is compared with the copy of each device pattern kept on this computer (downloaded with
// its preview), not downloaded again: quick, but a pattern edited on the device's own page without renaming it
// can look unchanged until Refresh. Controls are small and read from the device each time. Nothing is mirrored on
// its own: the device changes only on Send.

import { type DeviceControls, api, message } from './bridge.ts'
import { connection, deviceKey } from './connection.ts'
import { $, el } from './dom.ts'
import {
  deviceList,
  devicePattern,
  forgetDevicePattern,
  keptSource,
  linked,
  reloadDevicePatterns,
} from './devicePatterns.ts'
import { devicePlaylistNow, duration, reloadDevicePlaylist } from './devicePlaylist.ts'
import { renderPatternList, renderPlaylist } from './patternsTab.ts'
import { controlsToWrite, fromDevice, libraryControlsDiffer, toDevice, toDeviceMs } from './playlistSyncPlan.ts'
import { renderAll } from './render.ts'
import { type SavedPattern, patternById, save, state, uid } from './state.ts'
import { queuePreview } from './thumbs.ts'

let busy = false

function say(id: 'plSyncMsg' | 'devPlMsg', text: string, kind: '' | 'ok' | 'err' = ''): void {
  const m = $(id)
  m.textContent = text
  m.className = 'small ' + (kind || 'muted')
}

/** Show a plan with OK / Cancel in ``boxId``; resolves true on OK. Also lets the plan carry a tick box. */
function confirmPlan(
  boxId: string,
  title: string,
  lines: string[],
  okText: string,
  tick?: { label: string; checked: boolean }
): Promise<{ ok: boolean; ticked: boolean }> {
  const box = $(boxId)
  box.textContent = ''
  box.hidden = false
  box.append(el('b', { textContent: title }))
  const ul = el('ul')
  ul.style.cssText = 'margin: 6px 0; padding-left: 18px'
  for (const line of lines) ul.append(el('li', { textContent: line }))
  box.append(ul)
  let check: HTMLInputElement | null = null
  if (tick) {
    check = el('input', { type: 'checkbox', checked: tick.checked })
    box.append(el('label', { cls: 'small' }, check, ' ' + tick.label), el('br'))
  }
  const ok = el('button', { cls: 'btn xs success', type: 'button', textContent: okText })
  const cancel = el('button', { cls: 'btn xs', type: 'button', textContent: 'Cancel' })
  box.append(ok, ' ', cancel)
  return new Promise((resolve) => {
    const done = (yes: boolean) => {
      box.hidden = true
      box.textContent = ''
      resolve({ ok: yes, ticked: !!check?.checked })
    }
    ok.addEventListener('click', () => done(true))
    cancel.addEventListener('click', () => done(false))
  })
}

/** The device pattern a library pattern goes to: its linked copy, else one with the same name, else none. */
function targetOf(p: SavedPattern, key: string): string | null {
  const ids = deviceList()
  const pid = p.devices?.[key]
  if (pid && ids.some((x) => x.id === pid)) return pid
  return ids.find((x) => x.name === p.name)?.id ?? null
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// -- Send to Pixelblaze ------------------------------------------------------------------------------

interface SendStep {
  p: SavedPattern
  pid: string | null // its pattern on the device (null: new)
  code: 'new' | 'differs' | 'unknown' | 'same'
  controls: DeviceControls // to write (empty: already the same)
}

async function sendToDevice(): Promise<void> {
  const dev = connection.device()
  if (busy || !dev || !connection.full()) return
  const items = state.playlist.filter((x) => patternById(x.id))
  if (!items.length) {
    say('plSyncMsg', 'The emulator’s playlist is empty: add patterns to it first.', 'err')
    return
  }
  busy = true
  const key = deviceKey(dev)
  try {
    // 1. Work out what differs (code from the copies kept here, controls from the device).
    const steps: SendStep[] = []
    const seen = new Map<string, SendStep>()
    for (const [k, item] of items.entries()) {
      const p = patternById(item.id)!
      if (seen.has(p.id)) continue // in the playlist twice: one check
      say('plSyncMsg', `Checking ${k + 1} of ${items.length}: ${p.name}…`)
      const pid = targetOf(p, key)
      let code: SendStep['code'] = 'new'
      if (pid) {
        const kept = await keptSource(pid)
        code = kept === undefined ? 'unknown' : kept === p.source ? 'same' : 'differs'
      }
      const want = toDevice(state.controls[p.id], p.source, dev.level === 'v4')
      let controls: DeviceControls = {}
      if (Object.keys(want).length) {
        const have = pid ? await api().device_controls(dev.address, pid) : {}
        for (const name of controlsToWrite(want, have)) controls[name] = want[name]!
        if (Object.keys(controls).length) controls = { ...have, ...want } // keep its others, match ours
      }
      const step = { p, pid, code, controls }
      seen.set(p.id, step)
      steps.push(step)
    }
    // 2. Say what will happen and wait for OK.
    const toSend = steps.filter((s) => s.code !== 'same')
    const toTune = steps.filter((s) => Object.keys(s.controls).length)
    const total = items.reduce((t, x) => t + toDeviceMs(x.seconds), 0)
    const lines = [
      ...steps.filter((s) => s.code === 'new').map((s) => `Send "${s.p.name}" (not on ${dev.name} yet).`),
      ...steps
        .filter((s) => s.code === 'differs')
        .map((s) => `Replace "${s.p.name}" on ${dev.name}: your code differs.`),
      ...steps
        .filter((s) => s.code === 'unknown')
        .map((s) => `Send "${s.p.name}" again (no copy of ${dev.name}’s version on this computer to compare).`),
      ...toTune.map((s) => `Set the controls of "${s.p.name}" to yours.`),
      `Replace ${dev.name}’s playlist with these ${items.length === 1 ? 'entry' : `${items.length} entries`}, ` +
        `${duration(total)} round.`,
    ]
    if (!toSend.length && !toTune.length) lines.unshift('Every pattern and its controls are already the same there.')
    say('plSyncMsg', '')
    const pl = devicePlaylistNow()
    const answer = await confirmPlan('plSyncBox', `Send the emulator’s playlist to ${dev.name}`, lines, 'Send', {
      label: 'Play it now (sets its sequencer to Playlist)',
      checked: !pl || pl.mode === 2,
    })
    if (!answer.ok) {
      say('plSyncMsg', 'Nothing sent.')
      return
    }
    // 3. Send patterns, then controls, then the playlist (one request at a time).
    for (const [k, s] of toSend.entries()) {
      say('plSyncMsg', `Sending ${k + 1} of ${toSend.length}: compiling "${s.p.name}"…`)
      const code = await connection.compile(s.p.source)
      say('plSyncMsg', `Sending ${k + 1} of ${toSend.length}: saving "${s.p.name}" on ${dev.name}…`)
      const pid = await api().device_save_pattern(dev.address, s.p.name, s.p.source, code, s.p.preview ?? '', s.pid)
      if (s.pid) forgetDevicePattern(s.pid)
      s.pid = pid
      s.p.devices = { ...(s.p.devices ?? {}), [key]: pid }
    }
    for (const s of steps) if (s.pid) s.p.devices = { ...(s.p.devices ?? {}), [key]: s.pid } // link name matches
    save()
    const problems: string[] = []
    for (const [k, s] of toTune.entries()) {
      say('plSyncMsg', `Setting controls ${k + 1} of ${toTune.length}: "${s.p.name}"…`)
      const back = await api().device_set_controls(dev.address, s.pid!, s.controls)
      if (controlsToWrite(s.controls, back).length) problems.push(`"${s.p.name}" didn’t keep its controls`)
    }
    say('plSyncMsg', `Saving the playlist on ${dev.name}…`)
    const want = items.map((x) => ({ id: seen.get(x.id)!.pid!, ms: toDeviceMs(x.seconds) }))
    const back = await api().device_set_playlist(dev.address, want, null) // stays on its pattern if listed
    if (answer.ticked) await api().device_set_settings(dev.address, { sequencerMode: 2, runSequencer: true })
    // 4. Check: the playlist as read back must be the same.
    const same =
      back.items.length === want.length && back.items.every((x, i) => x.id === want[i]!.id && x.ms === want[i]!.ms)
    if (!same) problems.push('its playlist reads back differently')
    await reloadDevicePatterns()
    await reloadDevicePlaylist()
    await connection.refresh()
    renderPatternList()
    if (problems.length) say('plSyncMsg', `Sent, but ${problems.join('; ')}. Try Send again.`, 'err')
    else
      say(
        'plSyncMsg',
        `Done: ${dev.name}’s playlist matches the emulator’s (${plural(items.length, 'pattern')}, ` +
          `${duration(total)} round${toSend.length ? `; sent ${plural(toSend.length, 'pattern')}` : ''}` +
          `${toTune.length ? `; set the controls of ${toTune.length}` : ''}).`,
        'ok'
      )
  } catch (e) {
    say('plSyncMsg', message(e), 'err')
  } finally {
    busy = false
  }
}

// -- Send to emulator --------------------------------------------------------------------------------

interface CopyStep {
  pid: string
  name: string
  source: string
  preview: string
  lib: SavedPattern | undefined // the library pattern it updates (undefined: a new one)
  code: 'new' | 'differs' | 'same'
  controls: Record<string, number[]>
  controlsDiffer: boolean
}

async function sendToEmulator(): Promise<void> {
  const dev = connection.device()
  const pl = devicePlaylistNow()
  if (busy || !dev || !pl) return
  if (!pl.items.length) {
    say('devPlMsg', `${dev.name}’s playlist is empty.`, 'err')
    return
  }
  busy = true
  const key = deviceKey(dev)
  try {
    const steps = new Map<string, CopyStep>()
    for (const [k, item] of pl.items.entries()) {
      if (steps.has(item.id)) continue
      const name = deviceList().find((x) => x.id === item.id)?.name ?? 'pattern'
      say('devPlMsg', `Checking ${k + 1} of ${pl.items.length}: ${name}…`)
      const full = await devicePattern(item.id) // the copy kept here, or downloaded if there is none
      if (!full) throw new Error(`Couldn’t read "${name}" from ${dev.name}.`)
      const lib = linked(item.id) ?? state.patterns.find((p) => p.name === full.name)
      const have = await api().device_controls(dev.address, item.id)
      const controls = fromDevice(have)
      steps.set(item.id, {
        pid: item.id,
        name: full.name,
        source: full.source,
        preview: full.preview,
        lib,
        code: !lib ? 'new' : lib.source === full.source ? 'same' : 'differs',
        controls,
        controlsDiffer: !lib || libraryControlsDiffer(state.controls[lib.id], have, full.source),
      })
    }
    const all = [...steps.values()]
    const total = pl.items.reduce((t, x) => t + x.ms, 0)
    const lines = [
      ...all.filter((s) => s.code === 'new').map((s) => `Add "${s.name}" to your library.`),
      ...all
        .filter((s) => s.code === 'differs')
        .map((s) => `Replace the code of "${s.lib!.name}" in your library with ${dev.name}’s version.`),
      ...all
        .filter((s) => s.code !== 'new' && s.controlsDiffer)
        .map((s) => `Set the controls of "${s.lib!.name}" to ${dev.name}’s.`),
      `Replace the emulator’s playlist with these ${pl.items.length === 1 ? 'entry' : `${pl.items.length} entries`}, ` +
        `${duration(total)} round.`,
    ]
    say('devPlMsg', '')
    const answer = await confirmPlan('devPlSyncBox', `Send ${dev.name}’s playlist to the emulator`, lines, 'Send')
    if (!answer.ok) {
      say('devPlMsg', 'Nothing sent.')
      return
    }
    for (const s of all) {
      let p = s.lib
      if (!p) {
        p = { id: uid(), name: s.name, source: s.source, devices: { [key]: s.pid } }
        if (s.preview) p.preview = s.preview
        state.patterns.push(p)
        s.lib = p
      } else {
        if (s.code === 'differs') {
          p.source = s.source
          p.preview = s.preview || p.preview
          p.previewKey = undefined
          queuePreview(p.id)
        }
        p.devices = { ...(p.devices ?? {}), [key]: s.pid }
      }
      if (Object.keys(s.controls).length) state.controls[p.id] = s.controls
      else delete state.controls[p.id] // the device uses the pattern's own defaults
    }
    state.playlist = pl.items.map((x) => ({ id: steps.get(x.id)!.lib!.id, seconds: Math.round(x.ms / 1000) }))
    save()
    renderPatternList()
    renderPlaylist()
    renderAll()
    say(
      'devPlMsg',
      `Done: the emulator’s playlist matches ${dev.name}’s (${plural(pl.items.length, 'pattern')}, ` +
        `${duration(total)} round). Set the emulator’s Sequencer to Playlist to play it.`,
      'ok'
    )
  } catch (e) {
    say('devPlMsg', message(e), 'err')
  } finally {
    busy = false
  }
}

export function setupPlaylistSync(): void {
  $('plSend').addEventListener('click', () => void sendToDevice())
  $('devPlCopy').addEventListener('click', () => void sendToEmulator())
  const show = () => {
    const btn = $<HTMLButtonElement>('plSend')
    const dev = connection.device()
    btn.hidden = !connection.usable() || !dev?.supported
    if (dev) btn.title = `Make ${dev.name}’s playlist the same as this one: patterns, code, controls and times`
  }
  connection.onChange(show)
  show()
}
