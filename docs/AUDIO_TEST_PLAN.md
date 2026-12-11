# Plan: the emulator's sound-reactive functions

Status (2026-12-10): done. **Beat This! Live drives the emulator's beat functions** (decided by the user: it is
built in, not optional); the built-in tracker is the fallback. Results: *Results* and *Beat This! Live in the app*.

**Decided (the user, 2026-12-10): no hardware tests.** No sensor board is fitted on a firmware 4 unit here, and
we won't add one. Instead: build the emulator's sound functions as well as research allows, test them against
sound files with known answers, and then tell people plainly that the emulator is close to a real Pixelblaze but
not the same.

## Background

- **The Playlist tab's song has nothing to do with sound reactivity.** On firmware 4 it plays only in the
  browser, to line the playlist up with the music; the Pixelblaze never hears it. Sound-reactive functions
  work only from a sensor board (microphone or line-in). In the emulator, sound patterns react to whatever the PC
  plays, so a song played from the Playlist tab does drive them there (say so in the docs).
- **Two layers:**
  1. The sensor board's raw values: `frequencyData` (32 bands), `energyAverage`, `maxFrequency`,
     `maxFrequencyMagnitude`. The board's code is published, and `src/pbmapper/audio.py` (`SensorAnalyzer`) copies
     it step by step from what the PC is playing. Expected to be close already; the input differs (the PC's
     output against the board's analog line-in or microphone), so overall levels may differ, which `agc()`
     evens out.
  2. Firmware 4's functions worked out from those values: `agc()`, `tempo()`, `beatConfidence()`, `beat()` /
     `phasorBeat()`, `phasorBar()`, the `spectralFlux` variable. Their code is inside the closed firmware;
     firmware 4's page only lists them (help text and the compiler's table). The docs say: agc is a multiplier
     for the bands and energyAverage; tempo in BPM, 120 by default; confidence 0 to 1; beat is a sawtooth driven
     by the tracker; phasorBar is one bar of 3 or 4 beats that snaps to downbeats, 4 beats until a downbeat is
     found.
- **Today's stand-ins** (`web/src/engine/soundAnalysis.ts`, used in `engine/emulator.ts`):
  - agc: a peak follower falling over 5 s;
  - onsets: total flux above mean + 1.5 standard deviations, at most one per 0.2 s;
  - tempo: votes among gaps between onsets, folded into 60 to 180 BPM, the most common within 4% winning;
  - confidence: the share of gaps that agree;
  - beat: a phase running at the tempo, snapped to 0 on an onset when confidence is at least 0.5;
  - phasorBar: always 4 beats, with no downbeat finding.

## Research first

Read up on real-time (causal) beat tracking before writing code, and pick methods that work frame by frame on
the board's 32 bands at the emulator's frame rate. Starting points:
- BTrack (Stark, Davies, Plumbley): real-time; an onset signal, then autocorrelation, a comb filter bank and a
  smoothing step for tempo, and a "cumulative score" for where the beats fall;
- Ellis's dynamic-programming beat tracker and Davies and Plumbley's context-dependent tracker (the ideas behind
  BTrack's tempo and phase);
- aubio's tempo tracker and the madmom library (as offline references to check our answers);
- downbeat and meter finding from beat-level accents (bass energy and onset strength per beat position).

Write a short summary of the choices and the reasons into this file before building.

## The design (to confirm after research)

- **Onset signal / `spectralFlux`:** per band, how much it rose since the last frame (log-compressed so loud
  and quiet music count alike), summed across bands into one onset strength per frame, put on a steady time grid
  (frames arrive unevenly).
- **`agc()`:** follow the recent loudness peak fast upwards and slowly downwards (a few seconds); return the
  multiplier that brings that peak to a steady level, limited so silence doesn't blow it up.
- **`tempo()`:** every quarter second, autocorrelate the last 6 to 8 seconds of the onset signal; score each
  tempo from 60 to 180 BPM by how well the signal repeats at that period and its multiples, weighted gently
  towards 120 so close calls between half and double tempo go the usual way; smooth over time so it settles
  instead of jumping. 120 until there's enough to go on.
- **`beatConfidence()`:** how clearly the best tempo stands out from the rest: near 0 for ambient music or
  silence, near 1 for a steady drum beat.
- **`beat()` / `phasorBeat()`:** a steady clock at the tracked tempo whose timing is nudged towards where the
  onsets line up best with a pulse train at that tempo over the last few seconds; carries on smoothly through
  breaks and silence.
- **`phasorBar()`:** count beats; compare accent strength (bass energy and onsets) at each beat position for
  3-beat and 4-beat bars over the last several bars; once one pattern clearly wins, use it and snap the bar to
  its strongest beat; 4 beats until then.

## The test files

Kept outside the repository (`LED Mapping/test-audio/`, with a `songs.json` of title, source, licence, known
tempo, beats per bar); only generated signals go into the repository's tests.

1. **Signals we generate** (exact answers known):
   - click tracks at 60, 90, 120, 128, 140 and 174 BPM;
   - a tempo change from 120 to 140;
   - 3/4 and 4/4 clicks with accented downbeats;
   - a quiet and a loud copy of the same loop;
   - silence.
2. **Music already on this PC:**
   - the user's song "02-Iron_Knowledge_-_Show_Stopper" (WAV), whose file name says 108 BPM;
   - an Ableton render, "banger1.wav", tempo to measure;
   - the "Level-1-Unit" backing tracks (MP3), tempo to measure.
3. **Downloaded with the user's OK, only if more variety is needed.** Each download gets its name, source and
   size listed for the user first.
   - Loops with a listed tempo, from Freesound, Looperman or SampleFocus. These sites need the user to sign in.
   - Full songs with a listed tempo, from Incompetech or Silverman Sound (CC BY 4.0).
   - Full songs from Free Music Archive, whose tempo we would measure ourselves.
   - Spread across genres: house, drum and bass, hip hop, rock, pop, waltz, jazz, reggae, ambient, classical.
   - Where a tempo isn't listed, it is checked by tapping and with an offline tracker (aubio or librosa).

## The test bench

1. **Sound file to sensor frames:** a Python script that runs a file through `SensorAnalyzer` (the same code the
   app uses on live sound) at the emulator's frame rate and writes the frames.
2. **Frames to answers:** a Node script that feeds those frames into the emulator's sound code and records, over
   time, `tempo()`, `beatConfidence()`, `agc()`, the beat times (each time `beat()` wraps) and the bar starts.
3. **Scoring against the known answers:**
   - tempo: within 2% once settled, and whether it is half or double;
   - how many seconds it takes to settle;
   - beats: the share within 70 ms of a true beat (the usual measure);
   - bars: whether it finds 3 or 4 beats, and the right downbeat;
   - confidence: high on clear beats, low on ambient music and silence;
   - agc: steady output on the quiet and loud copies.

   A short report with a table per file and a few charts.

## Steps

1. Research and write down the choices.
2. Build the test bench, make the signals, measure the tempo of the local songs.
3. Score today's stand-ins: the starting point.
4. Rewrite the five functions in `soundAnalysis.ts` and `emulator.ts`.
5. Score again and tune (on the generated signals first, then the songs), until results stop improving.
6. Keep:
   - the generated-signal checks as automatic tests (frames made in the test, no audio files in the
     repository);
   - the report in `docs/`;
   - a paragraph in the README and the reference notes. It says the emulator follows the board's published
     sound processing closely, while tempo, beat, bars, agc and confidence are the emulator's own versions built
     to firmware 4's documentation. Patterns behave alike, but the numbers won't match a real Pixelblaze exactly.

## Candidates (researched 2026-12-10)

- **Built-in (done):** `web/src/engine/beatTracker.ts`, BTrack-style, works on the board's 32 bands. No downloads.
- **Beat This! Live** (CPJKU, ISMIR 2026; the user's first choice to try next): MIT code and weights. Needs
  PyTorch 2 (CPU works for its cached one-frame-at-a-time path; its sliding-window path uses `torch.compile` and
  `flex_attention`), torchaudio, einops, rotary-embedding-torch, soxr. Works from its own 128-band log-mel at 22 050 Hz,
  50 frames a second, so it would run in Python on the PC's raw sound, not on the board's bands. Gives beat and
  downbeat activations per frame (Live Zero predicts ahead; Live and Live Large wait about one frame); tempo and
  bars would be worked out from them. No ready streaming class (a loop at model level), no ONNX export; its
  package name clashes with the original beat_this. Checkpoints are on JKU's Nextcloud (sizes unknown; Large about
  20M parameters, the others about 2M, estimated). Adds hundreds of MB (PyTorch) if bundled: an optional extra.
- **BeatTrackerJS** (MIT; madmom's BSD models, 2.7 MB, plain JavaScript): causal beats, downbeats not causal.
- **BeatNet** (CC BY 4.0, PyTorch, madmom): beats, downbeats, tempo, meter in real time.

## Results (2026-12-10)

Bench: `tools/make_test_signals.py` makes the signals; `tools/sound_frames.py` runs a WAV through the app's live
sound path (25 ms blocks, the automatic level, the board's analysis); `web/scripts/soundBench.ts` plays the frames
through the emulator's analysis and scores them. Files are kept in `LED Mapping/test-audio/` (not in the
repository). beatF: share of beats within 70 ms (F-measure, after 10 s); downF: the same for bar starts.

| Signal | Before: tempo / beatF / bar | Now: tempo / conf / beatF / bar / downF |
|---|---|---|
| clicks 60, 90, 120, 128, 140, 174 | right; beatF 0 on 60, 90, 120; always 4, no downbeats | exact (±0.2); 1.00; 1.00; 4; 0.95-1.00 |
| drums 100, 128, 120 loud and quiet | right; beatF 0-1; 4, downF 0 | exact; 1.00; 1.00; 4; 0.73-1.00 |
| 3/4 waltz at 120 | right; beatF 0; 4 | exact; 1.00; 1.00; 3; 1.00 |
| 120 then 140 BPM | 141; 0.61 | 140.2; 1.00; 0.91; 4; 0.72 |
| silence | 120, conf 0 | 120, conf 0 |
| banger1 (Ableton project at 120) | - | 120.0, conf 1.00 |
| Level-1-Unit backing track | - | 108.0, conf 1.00 |
| Iron Knowledge loop (108, syncopated) | - | 143.5 (4/3, the dotted rhythm), conf 0.21: a known limit |

agc without the automatic level: a copy 45 times quieter gives the same agc × energyAverage (0.028 / 0.029).

Changes made: the tracker (above); frames are analysed once each (the emulator draws them several times);
`spectralFlux` is scaled by agc; the beat follows the music, not Speed; the automatic level in `audio.py` no longer
boosts sparse sounds until they clip (it flattened loud against soft hits).

Known limits: heavily syncopated music can lock onto a dotted rhythm (with low confidence); the tracker sees the
board's 32 bands, so it can't tell instruments apart as a neural tracker can.

## Beat This! Live in the app (2026-12-10)

- **Model:** "Live" (128-dim, 2.1M weights, label shift -1). Live Zero scored about the same, worse on drum downbeats;
  Live Large is 243 MB. `tools/make_beat_model.py` turns the checkpoint into `src/pbmapper/beats/beat_this_live.pt`
  (4.5 MB: half-precision weights, settings, and the exact mel filter of Beat This!'s spectrogram, so torchaudio
  isn't needed; loads with `weights_only=True`). The model code is copied unchanged into `src/pbmapper/beats/`
  (MIT), except that flex attention compiles on first use (the app never uses it).
- **Streaming:** `beats/live.py` feeds one 20 ms frame at a time with the convolutions' own streaming mode and the
  attention cache. This matches the model over the whole sequence exactly (difference 0.00000) and needs about a
  third of one CPU core. The repository's own example loop (`emulated_streaming_predict`) re-runs the whole 512-frame
  window every step (10 times slower than real time here) and its "new" attention entry is a padding row. Beats
  are picked as the authors do live (shifted causal local max). The app's version finds exactly the same beats
  as the original pipeline (96/96, 414/414, 90/90, 88/88 on four files).
- **Live path:** `audio.py` `BeatWorker` runs it on its own thread on the PC's sound (resampled to 22 050 Hz with
  soxr); each sensor frame sent to the page carries the beats found since the last one (`beat.events`, with how long
  ago each fell). `beatTracker.ts` takes tempo from a straight-line fit through the recent beats, confidence from how
  regular and how sure they are, nudges its beat clock to them (40 ms added: the model's beats arrive a median 42 ms
  late on the bench), and decides the bar from the model's downbeat strengths, with loudness and bass accents
  breaking ties and deciding when the model is unsure. No beat info for 1 s: the built-in tracker.
- **Panel:** *Sound values* under each sound bar (`soundValues.ts`): only what a pattern on a Pixelblaze can read (the user's choice).
- **ONNX Runtime instead of PyTorch (done 2026-12-10, the user's choice):** `tools/export_beat_onnx.py` exports the
  one-frame step with the model's memory as fixed-size inputs and outputs (each attention cache 256 slots with a
  mask for the ones filled so far; rotary positions computed from the frame number in the graph; the convolutions'
  histories). Checked against the PyTorch model over 700 frames: largest difference 5e-6; on four files the app's
  sound path finds the same beats (96/96, 487/487, 88/88, 88/88). 3.75 ms per 20 ms frame on one core (PyTorch:
  6.7 ms). The app needs onnxruntime (49 MB) instead of PyTorch (530 MB); the model is 8.9 MB plus a 0.26 MB
  spectrogram filter. The PyTorch model code is kept only for the export (`tools/beat_this_model/`).

| Signal / song | Built-in tracker | With Beat This! Live (tempo / beatF / bar / downF) |
|---|---|---|
| Iron Knowledge loop (108, syncopated) | 143.5, beatF 0.29, downF 0.14 | 107.9 / 0.99 / 4 / 0.97 |
| banger1 (120) | 120 | 120.0 (offline from the start; live in the app it settled on 120 with confidence 1.00) |
| Level-1-Unit backing track | 108.0 | 108.0 |
| drum loops 100, 120 (loud, quiet), 128 | exact / 1.00 / 4 / 0.73-1.00 | exact / 0.96-1.00 / 4 / 0.89-1.00 |
| 3/4 waltz | 3 / 1.00 | 3 / 1.00 |
| clicks 90-140 | exact / 1.00 / 4 / 0.95-1.00 | exact / 1.00 / 4 / 0.00-1.00 (the model's downbeats are confidently wrong on bare clicks) |
| clicks 174, 60 | exact | half (87) and double (120) |
| silence | conf 0 | conf 0 |

Known limits: bare click tracks (not music) get wrong downbeats and half or double tempo at the extremes; a real
Pixelblaze's tracker hears only its sensor board's 32 bands, so the two will not agree beat for beat.

## Also: the Playlist tab's song

Separate from sound reactivity, the Playlist tab's song player gets its own short check on the yard unit's page
and ours. The questions are whether the Patterns tab's Play and Pause also start or stop the song (firmware 4's
code suggests not), and what happens to the song while switching tabs.
