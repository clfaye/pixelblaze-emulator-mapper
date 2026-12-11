import { test } from 'node:test'
import assert from 'node:assert/strict'

import { editorNotice } from '../src/app/editorNotice.ts'
import { clockText, duration, sequencerStatus } from '../src/app/sequencerText.ts'

const base = { running: true, playing: 'Aurora bands', entry: 0, entries: 11, shuffleSeconds: 30 }

test('the statement is two short lines: what plays, then what the sequencer does', () => {
  const st = (o: Partial<Parameters<typeof sequencerStatus>[0]>) => sequencerStatus({ ...base, mode: 2, ...o })
  assert.deepEqual(st({ nextName: 'fireflies', leftMs: 79_000 }), {
    state: 'playing',
    playing: 'Playing "Aurora bands"',
    sequencer: 'Playlist entry 1 of 11 · next "fireflies" in 1:19',
  })
  assert.deepEqual(st({ running: false }), {
    state: 'paused',
    playing: 'Playing "Aurora bands"',
    sequencer: 'Playlist paused at entry 1 of 11',
  })
  // Firmware 4: picking a saved pattern pauses the playlist, which stays on its entry.
  assert.deepEqual(
    st({ running: false, entry: -1, playing: 'Triad plasma', picked: 'saved', at: 4, atName: 'Pulsing sphere' }),
    {
      state: 'paused',
      playing: 'Playing "Triad plasma" (from Saved Patterns)',
      sequencer: 'Playlist paused at entry 5 of 11, "Pulsing sphere"',
    }
  )
  assert.equal(
    st({ running: false, entry: -1, picked: 'editor', at: 0 }).playing,
    'Playing "Aurora bands" (from the editor)'
  )
  assert.equal(st({ mode: 1, running: false }).sequencer, 'Shuffle All paused')
  assert.equal(st({ mode: 1, leftMs: 9000 }).sequencer, 'Shuffle All, 30 s each · next in 0:09')
  assert.equal(st({ mode: 0 }).sequencer, 'Sequencer off')
  assert.equal(st({ held: 'x' }).playing, 'Playing the editor’s code')
  assert.equal(clockText(3_905_000), '1:05:05')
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

test('the statement names the editor’s pattern and says when it isn’t saved', () => {
  const base = { mode: 2 as const, running: false, playing: 'Fire', entry: -1, entries: 4, shuffleSeconds: 30 }
  // The emulator's editor code plays (the sequencer waits).
  let st = sequencerStatus({ ...base, playing: '', held: 'editor', editorName: 'Fire', unsaved: true })
  assert.equal(st.playing, 'Playing "Fire" from the editor (not saved)')
  st = sequencerStatus({ ...base, playing: '', held: 'editor', editorName: 'Fire', unsaved: false })
  assert.equal(st.playing, 'Playing "Fire" from the editor')
  // A Pixelblaze playing the editor's unsaved run, or the saved pattern opened in the editor.
  st = sequencerStatus({ ...base, picked: 'editor', unsaved: true, at: 1, atName: 'Rain' })
  assert.equal(st.playing, 'Playing "Fire" (from the editor, not saved)')
  assert.equal(st.sequencer, 'Playlist paused at entry 2 of 4, "Rain"')
  st = sequencerStatus({ ...base, picked: 'editor' })
  assert.equal(st.playing, 'Playing "Fire" (from the editor)')
})
