import { test } from 'node:test'
import assert from 'node:assert/strict'

import { editorNotice } from '../src/app/editorNotice.ts'
import { duration, sequencerLine } from '../src/app/sequencerText.ts'

const base = { running: true, playing: 'Aurora bands', entry: 0, entries: 11, shuffleSeconds: 30 }

test('both sequencers say what they do in the same words', () => {
  assert.equal(sequencerLine({ ...base, mode: 2 }), 'Playing its playlist: entry 1 of 11, "Aurora bands".')
  assert.equal(sequencerLine({ ...base, mode: 1 }), 'Shuffling all its patterns, 30 s each: now "Aurora bands".')
  assert.equal(sequencerLine({ ...base, mode: 0 }), 'Sequencer off: it stays on "Aurora bands".')
  assert.equal(sequencerLine({ ...base, mode: 2, running: false }), 'Playlist, paused on "Aurora bands".')
  assert.match(sequencerLine({ ...base, mode: 2, entry: -1 }), /isn't in it/)
  assert.match(sequencerLine({ ...base, mode: 2, held: 'the editor plays' }), /^Playlist, held: the editor plays\.$/)
  assert.equal(duration(65_000), '1 min 5 s')
})

const editing = {
  editorLive: false,
  error: null,
  editingId: 'a',
  editingName: 'Mine',
  dirty: false,
  activeId: 'a',
  activeName: 'Mine',
  sequencing: true,
}

test('the emulator editor notice shows only when the preview isn’t playing the editor’s code', () => {
  assert.equal(editorNotice(editing), '') // opened (and so playing) it
  assert.equal(editorNotice({ ...editing, editorLive: true, dirty: true }), '') // typing plays it
  assert.match(
    editorNotice({ ...editing, activeId: 'b', activeName: 'Aurora bands' }),
    /^Playing "Aurora bands", not "Mine" open in the emulator editor \(its sequencer moved on\)\.$/
  )
  assert.match(editorNotice({ ...editing, dirty: true }), /not your changes/)
  assert.match(
    editorNotice({ ...editing, editorLive: true, error: { line: 12 } }),
    /last version that compiled.*line 12/
  )
  assert.match(editorNotice({ ...editing, error: { line: 3 }, dirty: true }), /saved "Mine".*error on line 3/)
})
