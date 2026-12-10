// Hover tips: rest the mouse on a control (or tab to it) and a small note says what it does.
//
// One floating box serves the whole page. The text comes from, in order:
//   1. the element's `data-tip` attribute,
//   2. its `title` (taken off while the tip shows, so the browser's own tooltip doesn't double it),
//   3. the first rule in TIPS below whose selector (and button text, if given) matches it.
// Rules are matched when the mouse arrives, so they also cover buttons the tabs build later and
// buttons whose label changes (Play / Pause). Settings > Display > Hover tips turns them off.

import { state } from './state.ts'

type Text = string | ((e: HTMLElement) => string)
interface Rule {
  sel: string
  /** Only when the element's text matches (for buttons that share a selector). */
  text?: RegExp
  tip: Text
}

const VIEW = 'Turn the preview to this side. Drag the preview to rotate it, scroll to zoom.'

const devTip = (key: string, tip: string): Rule => ({ sel: `#devset_${key}, label[for="devset_${key}"]`, tip })

export const TIPS: Rule[] = [
  // ── top bar ──
  {
    sel: '.tabs button[data-tab="patterns"]',
    tip: 'Your pattern library, the sequencer, the playlist and a live preview.',
  },
  { sel: '.tabs button[data-tab="edit"]', tip: 'Write or change pattern code. It compiles and plays as you type.' },
  {
    sel: '.tabs button[data-tab="mapper"]',
    tip: 'Where each LED sits in 2D or 3D, so 2D/3D patterns follow the real shape.',
  },
  {
    sel: '.tabs button[data-tab="settings"]',
    tip: 'Pixel count, display options, backups, and the connected Pixelblaze’s own settings.',
  },
  { sel: '#navStats', tip: 'Frames per second the emulator is drawing.' },
  { sel: '.brand', tip: 'The app, and the name set in Settings.' },
  { sel: '#devChipBtn', tip: 'The Pixelblaze this app talks to. Click to connect, find one, or disconnect.' },
  { sel: '#devAddress', tip: 'The Pixelblaze’s IP address on your network, as shown on its own web page.' },
  { sel: '#devConnect', tip: 'Connect to the Pixelblaze at this address.' },
  { sel: '#devFind', tip: 'Look for Pixelblazes on this network (they must have discovery turned on).' },
  { sel: '#devFound button', tip: 'Connect to this Pixelblaze.' },
  { sel: '#devRefresh', tip: 'Read the Pixelblaze’s name, pixel count and what it plays again.' },
  { sel: '#devDisconnect', tip: 'Stop talking to this Pixelblaze. It keeps playing what it plays.' },
  { sel: '#brightness', tip: 'Brightness of the emulator’s preview (not the Pixelblaze).' },
  {
    sel: '#pbBrightness',
    tip: 'The Pixelblaze’s brightness, changed live. Not saved: after a power cut it comes back at its saved brightness (Settings).',
  },
  { sel: '#pbStrip1d', tip: 'The Pixelblaze’s LEDs in order, left to right, and the pattern it plays.' },
  { sel: '.nowbar .strip', tip: 'The emulator’s LEDs in order, left to right, and the pattern it plays.' },

  // ── Patterns tab ──
  { sel: '#seqMode button[data-mode="off"]', tip: 'Keep playing the chosen pattern.' },
  {
    sel: '#seqMode button[data-mode="shuffle"]',
    tip: 'Play every library pattern in random order, changing every few seconds.',
  },
  { sel: '#seqMode button[data-mode="playlist"]', tip: 'Play the playlist in order, each for its own time.' },
  { sel: '#seqRestart', tip: 'Start the playing pattern again from the beginning.' },
  { sel: '#seqPrev', tip: 'Go to the previous pattern.' },
  { sel: '#seqNext', tip: 'Go to the next pattern (a random one when shuffling).' },
  {
    sel: '#seqPlay',
    tip: (e) => (/Pause/.test(e.textContent ?? '') ? 'Freeze the animation.' : 'Carry on with the animation.'),
  },
  { sel: '#shuffleSecs, label:has(#shuffleSecs)', tip: 'How long each pattern plays when shuffling, in seconds.' },
  { sel: '#newPattern', tip: 'Start a new pattern in the Edit tab.' },
  { sel: '#libFilter button', tip: 'Show only these patterns.' },
  { sel: '.item .thumb', tip: 'A 5-second preview of the pattern. Click to play it.' },
  { sel: '.tag.kind.k1D', tip: 'Has render(index): works on any strip.' },
  { sel: '.tag.kind.k2D', tip: 'Has render2D(index, x, y): follows a 2D map.' },
  { sel: '.tag.kind.k3D', tip: 'Has render3D(index, x, y, z): follows a 3D map.' },
  { sel: '.tag.kind.kSound', tip: 'Reacts to sound (the sensor board, or the PC’s audio in this app).' },
  { sel: '.tag', text: /^playing$/, tip: 'Playing this one now.' },
  { sel: '.tag', text: /^in library$/, tip: 'Already in your library on this computer.' },
  { sel: '.tag', text: /^library copy differs$/, tip: 'Your library has this pattern, but with different code.' },
  { sel: '.tag', text: /^on Pixelblaze$/, tip: 'Saved on the connected Pixelblaze too.' },
  { sel: '#patternList .acts button', text: /^Edit$/, tip: 'Open this pattern’s code in the Edit tab.' },
  { sel: '#patternList .acts button', text: /^Delete from library$/, tip: 'Delete it from this computer for good.' },
  { sel: '#patternList .acts button', text: /^Cancel$/, tip: 'Keep the pattern.' },
  { sel: 'details.menu > summary', text: /^Export/, tip: 'Save this pattern as a file.' },
  { sel: 'details.menu > summary', text: /^More/, tip: 'Clone or delete.' },
  { sel: 'details.menu > summary', text: /^Pixelblaze/, tip: 'Play or save this pattern on the connected Pixelblaze.' },
  { sel: 'details.menu button', text: /^Pattern code/, tip: 'Save the code as a .js file.' },
  {
    sel: 'details.menu button',
    text: /^Clone$/,
    tip: 'Make a copy just below it, to change without losing the original.',
  },
  { sel: '#devPatternsRefresh', tip: 'Read the Pixelblaze’s pattern list again.' },
  { sel: '#devSeqMode button[data-mode="0"]', tip: 'The Pixelblaze keeps playing the pattern it is on.' },
  {
    sel: '#devSeqMode button[data-mode="1"]',
    tip: 'The Pixelblaze plays all its patterns in random order, each for the shuffle time. Runs with the app closed.',
  },
  {
    sel: '#devSeqMode button[data-mode="2"]',
    tip: 'The Pixelblaze plays its playlist in order, each for its own time, looping. Runs with the app closed.',
  },
  { sel: '#devSeqRestart', tip: 'Start the Pixelblaze’s pattern again.' },
  { sel: '#devSeqPrev', tip: (e) => e.title || 'Go to the previous pattern.' },
  { sel: '#devSeqNext', tip: 'The next entry of its playlist, or the next pattern (a random one when shuffling).' },
  { sel: '#devSeqPlay', tip: (e) => e.title || 'Pause or carry on with the Pixelblaze’s sequencer.' },
  {
    sel: '#devShuffleSecs, label:has(#devShuffleSecs)',
    tip: 'How long the Pixelblaze plays each pattern when shuffling, in seconds.',
  },
  {
    sel: '#plSend',
    tip: 'Make the Pixelblaze’s playlist the same as this one: sends missing or changed patterns and their controls, then the list. Shows what it will do first.',
  },
  {
    sel: '#devPlCopy',
    tip: 'Make the emulator’s playlist the same as this one: brings its patterns and controls into your library. Shows what it will do first.',
  },
  { sel: '#plClear', tip: 'Empty the emulator’s playlist (click twice). The patterns stay in your library.' },
  { sel: '#playlist input[type="number"]', tip: 'How many seconds this pattern plays before the next one.' },
  {
    sel: '#patternList .acts button',
    text: /^\+ Playlist$/,
    tip: 'Add it to the end of the emulator’s playlist.',
  },
  { sel: '#devPlRefresh', tip: 'Read the Pixelblaze’s playlist again.' },
  { sel: '#devPlClear', tip: 'Empty the Pixelblaze’s playlist (click twice). Its patterns stay on it.' },
  { sel: '#devPlaylist input[type="number"]', tip: 'How many seconds this pattern plays before the next one.' },
  {
    sel: '#devPatternList .acts button',
    text: /^Delete from Pixelblaze$/,
    tip: 'Delete it from the Pixelblaze for good.',
  },
  { sel: '#devPatternList .acts button', text: /^Cancel$/, tip: 'Keep the pattern on the Pixelblaze.' },
  {
    sel: '#playlist .item button.danger',
    text: /^Remove$/,
    tip: 'Take it off the playlist (it stays in the library).',
  },
  { sel: '#playlist .item .pname', tip: 'A pattern in the playlist. Set Sequencer to Playlist to play them in order.' },
  { sel: '#patView, #editView', tip: 'The pattern on a strip, one column per LED.' },
  {
    sel: '#patMapView, #editMapView',
    tip: 'The pattern on your map. Drag to rotate, scroll to zoom, double-click to spin.',
  },
  { sel: '.viewbtns button[data-view="spin"]', tip: 'Spin slowly (also: double-click the preview).' },
  { sel: '.viewbtns button', tip: VIEW },
  { sel: '.controls .control button', text: /^Trigger$/, tip: 'Fire the pattern’s trigger once.' },
  {
    sel: '.controls .control input[type="range"]',
    tip: 'A slider the pattern defines. Changes apply at once and are remembered for this pattern.',
  },
  {
    sel: '.controls .control input[type="color"]',
    tip: 'A color the pattern lets you pick. Remembered for this pattern.',
  },
  { sel: '.controls .control input[type="checkbox"]', tip: 'An on/off switch the pattern defines.' },
  { sel: '.controls .control input[type="number"]', tip: 'A number the pattern lets you type.' },
  { sel: '.controls .control .gauge', tip: 'A value the pattern shows (read only).' },
  {
    sel: '.audiobar canvas, .audiocanvas',
    tip: 'What sound-reactive patterns hear: the loudness and the frequency bands.',
  },
  { sel: '.aiask button', text: /^Allow$/, tip: 'Let the AI tool do this.' },
  { sel: '.aiask button', text: /^Don.t allow$/, tip: 'Refuse. The AI tool is told you said no.' },
  { sel: '.aiask label', tip: 'Don’t ask again for this kind of request until the app is closed.' },

  // online library box
  { sel: '#onlineBox button', text: /^Tick the top/, tip: 'Tick the most popular patterns.' },
  { sel: '#onlineBox button', text: /^Untick all$/, tip: 'Clear every tick.' },
  { sel: '#onlineBox button', text: /^Add \d+ to library$/, tip: 'Download the ticked patterns into your library.' },
  { sel: '#onlineBox button', text: /^Close$/, tip: 'Close this list.' },
  { sel: '#onlineBox button', tip: 'Show only these patterns.' },
  { sel: '.onlinelist label', tip: 'Tick to add it to your library. ▲ is its votes online.' },

  // ── Edit tab ──
  { sel: '#openFile', tip: 'Open a pattern file (.js, .txt or .epe) into the editor.' },
  { sel: '#editNew', tip: 'Clear the editor for a new pattern.' },
  { sel: '#patternName, label[for="patternName"]', tip: 'The name it is saved under in the library.' },
  { sel: '#saveBtn', tip: 'Save the code to this pattern in the library.' },
  { sel: '#saveNewBtn', tip: 'Save it as a separate pattern, leaving the original as it was.' },
  { sel: '#exportBtn', tip: 'Save the code as a file on this computer.' },
  { sel: '#status', tip: 'The compiler’s result. An error shows here, with its line.' },
  { sel: '#varsToggle', tip: 'Show or hide the pattern’s exported variables, live. Off is a little faster.' },
  { sel: '#vars table', tip: 'The pattern’s exported variables, as they are right now.' },

  // ── Mapper tab ──
  { sel: '#scanConnect', tip: 'Connect to a Pixelblaze, so this app can play the scan and send the map.' },
  { sel: '#devUseTheirs', tip: 'Use the Pixelblaze’s pixel count in this app.' },
  { sel: '#devSetTheirs', tip: 'Set the Pixelblaze to this app’s pixel count.' },
  { sel: '#devScanStart', tip: 'Play the scan pattern on the Pixelblaze (not saved there). Film it while it plays.' },
  { sel: '#devScanStop', tip: 'Stop the scan and put back what the Pixelblaze was playing.' },
  { sel: '#scanByHand > summary', tip: 'For a Pixelblaze this app can’t control: paste the scan pattern in yourself.' },
  { sel: '#scanCopy', tip: 'Copy the scan pattern’s code, to paste into the Pixelblaze editor.' },
  { sel: '#scanSaveJs', tip: 'Save the scan pattern as a .js file.' },
  { sel: '#scanTry', tip: 'Play the scan pattern in this app’s emulator, to see what it looks like.' },
  { sel: '#scanImport', tip: 'Pick the video clips you filmed of the scan pattern.' },
  { sel: '#scanBuild', tip: 'Work out where every LED is from the clips, and make the map.' },
  {
    sel: '#scanSpacing, label:has(#scanSpacing)',
    tip: 'The distance between neighbouring LEDs, so the map comes out in real millimetres.',
  },
  { sel: '.clip button', tip: 'Remove this clip.' },
  { sel: '.clip img, .clip .thumb', tip: 'A frame of the clip with the LEDs it found marked.' },
  { sel: '.clip .bar', tip: 'How far it has got reading this clip.' },
  {
    sel: '#scanCoverage',
    tip: 'Color each LED by how well it was placed: green measured, yellow filled in, red guessed.',
  },
  { sel: '#devSendMap', tip: 'Send the new map to the Pixelblaze and save it there.' },
  { sel: '#scanCopyMap', tip: 'Copy the map, to paste into the Pixelblaze’s Mapper tab.' },
  { sel: '#mapExample', tip: 'A ready-made map shape. Click Load to use it.' },
  { sel: '#loadMapExample', tip: 'Put the chosen example in the map editor (replaces what is there).' },
  { sel: '#mapSaveFile', tip: 'Save the map as a file on this computer.' },
  { sel: '#mapFromDev', tip: 'Make the emulator’s map the same as this one (and save it).' },
  { sel: '#mapToDev', tip: 'Send the emulator’s map to the connected Pixelblaze and save it there.' },
  { sel: '.pbcontrols input', tip: 'Changes it live on the Pixelblaze; letting go saves it there.' },
  { sel: '.pbnotice button', text: /^Pause sequencer$/, tip: 'Stop the Pixelblaze moving on to its next pattern.' },
  { sel: '#pbMapSave', tip: 'Save this map on the Pixelblaze (with its Fill / Contain choice).' },
  { sel: '#pbMapRefresh', tip: 'Read the Pixelblaze’s map again (drops unsaved changes here).' },
  { sel: '#pbEditSave', tip: 'Save this code on the Pixelblaze, under the name beside it.' },
  { sel: '#pbEditReload', tip: 'Open the pattern the Pixelblaze is playing now (drops unsaved changes here).' },
  { sel: '#pbEditSendEmu', tip: 'Put this code in the emulator editor, as a pattern in your library.' },
  { sel: '#editSendPb', tip: 'Save this code on the Pixelblaze and play it there.' },
  { sel: '#scanSendEmu', tip: 'Make the built map the emulator’s map (Mapper tab).' },
  {
    sel: '#mapXferMsg button',
    text: /^Set it to/,
    tip: 'Set the Pixelblaze’s pixel count to match the map, then send the map.',
  },
  {
    sel: '#mapText',
    tip: 'The map: a JSON array of [x, y] or [x, y, z] points, or a function. Changes apply as you type.',
  },
  { sel: '#mapStatus', tip: 'Whether the map is valid, and how many points it has.' },
  { sel: '#saveMap', tip: 'Keep this map (it is used until you save, but only kept once saved).' },
  { sel: '#mapView', tip: 'Your map. Drag to rotate, scroll to zoom, double-click to spin.' },
  {
    sel: '#mapShow',
    tip: 'Rainbow: a test rainbow along the strip from pixel 0, with a pulse running in wiring order, to check the map. Current Pattern: the playing pattern on the map.',
  },
  {
    sel: '#mapViews',
    tip: 'Default: a map as code. Layout: paste a grid of LED numbers. Coordinates: paste index, x, y rows.',
  },
  { sel: '#mapFromVideos', tip: 'Map your LEDs in 3D from a few phone videos (the Map from videos tab).' },
  { sel: '#editHistoryBtn', tip: 'The editor keeps drafts as you type; restore one from here.' },
  { sel: '#editSearch, #pbEditSearch', tip: 'Find a pattern by name and open it here (Ctrl+K).' },
  { sel: '#mapMode', tip: 'Fill stretches each axis to fill 0 to 1. Contain keeps the shape’s proportions.' },

  // ── Settings tab ──
  { sel: '#setName, label[for="setName"]', tip: 'A name for this emulator, shown in the top bar.' },
  {
    sel: '#setPixels, label[for="setPixels"]',
    tip: 'How many LEDs the emulator runs. Patterns restart when this changes.',
  },
  {
    sel: '#setLedType, label[for="setLedType"]',
    tip: 'The LED chip type. Shown for familiarity; the emulator draws colors directly.',
  },
  {
    sel: '#setOrder, label[for="setOrder"]',
    tip: 'The order the LEDs take red, green and blue. Shown for familiarity.',
  },
  {
    sel: '#setMaxBright, label[for="setMaxBright"]',
    tip: 'The most the emulator’s LEDs are allowed to light, like the Pixelblaze’s limit.',
  },
  {
    sel: '#setView, label[for="setView"]',
    tip: 'How previews draw the LEDs: picked from the map, or always as a strip, 2D or 3D.',
  },
  { sel: '#setDot, label[for="setDot"]', tip: 'How big each LED is drawn in the previews.' },
  {
    sel: '#setGamma, label[for="setGamma"]',
    tip: 'Brighten dim colors so they look more like real LEDs than a monitor.',
  },
  { sel: '#setOff, label[for="setOff"]', tip: 'Draw unlit LEDs as faint dots, so you can see where they are.' },
  { sel: '#setSpeed, label[for="setSpeed"]', tip: 'Run patterns slower or faster than real time.' },
  { sel: '#setTips, label[for="setTips"]', tip: 'Show these notes when you rest the mouse on something.' },
  { sel: '#backupBtn', tip: 'Save the library, playlist, map and settings to one file.' },
  { sel: '#restoreBtn', tip: 'Replace everything here with a backup file (patterns, playlist, map, settings).' },
  { sel: '#resetBtn', tip: 'Replace all patterns with the built-in examples. Asks once more first.' },
  { sel: '#aiOn, label:has(#aiOn)', tip: 'Turn the AI connector on or off. Off: no AI tool can reach the app.' },
  {
    sel: '#aiAskFirst, label:has(#aiAskFirst)',
    tip: 'On: an Allow / Don’t allow question shows before each change the AI makes on the Pixelblaze. Off: it just goes ahead.',
  },
  { sel: '#aiShowToken', tip: 'Show or hide the token.' },
  { sel: '#diagBtn', tip: 'Copy the app version and recent log, to paste into a bug report.' },

  // Pixelblaze settings (saved to the device straight away)
  devTip('name', 'The Pixelblaze’s name, shown in discovery and in the top bar.'),
  devTip('brandName', 'Replaces the word “Pixelblaze” on its own web page.'),
  devTip('discoveryEnable', 'Let apps find it on the network and set its clock from the internet.'),
  devTip('timezone', 'Its time zone, for the auto-off timer and clock patterns.'),
  devTip('pixelCount', 'How many LEDs are wired to the Pixelblaze.'),
  devTip('ledType', 'The LED chip type it drives (WS2812, APA102, output expander…).'),
  devTip('dataSpeed', 'How fast it sends data to the LEDs. Lower it if long wires flicker.'),
  devTip('colorOrder', 'The order your LEDs take red, green and blue. Fix this if colors come out wrong.'),
  devTip('maxBrightness', 'The most the LEDs are allowed to light, to keep power and heat down.'),
  devTip('brightness', 'The Pixelblaze’s brightness now.'),
  devTip('sequencerMode', 'Off, shuffle every pattern, or play its playlist.'),
  devTip('runSequencer', 'Start or stop the Pixelblaze’s sequencer.'),
  devTip('sequenceTimer', 'How long each pattern plays when it shuffles, in seconds.'),
  devTip('autoOffEnable', 'Turn the LEDs off and on at set times each day.'),
  devTip('autoOffStart', 'When the LEDs turn off.'),
  devTip('autoOffEnd', 'When the LEDs turn back on.'),
  devTip('cpuSpeed', 'Lower saves power; higher draws patterns faster.'),
  devTip('networkPowerSave', 'Start with WiFi off. This app can’t reach it then; hold its button 5 s for WiFi.'),
  devTip('savePatternOnButton', 'After a restart, play the pattern last picked with its button.'),
  devTip('simpleUiMode', 'Its web page only switches patterns (add ?setup to its address to edit).'),
  devTip('learningUiMode', 'Its web page hides editing, deleting, brightness, Mapper and Settings.'),
  { sel: '[data-dev="pixelCount"] button', tip: 'Set the Pixelblaze to the same pixel count as this app.' },
  {
    sel: '#devWifiCard button',
    text: /access point/,
    tip: 'The Pixelblaze makes its own WiFi network. It leaves this one (asks first).',
  },
  {
    sel: '#devWifiCard button',
    text: /^Join a network/,
    tip: 'The Pixelblaze joins another WiFi network (asks first).',
  },
  {
    sel: '#devWifiCard button',
    text: /^Restart in setup mode/,
    tip: 'The Pixelblaze forgets its WiFi and opens its setup network (asks first).',
  },
  {
    sel: '#devWifiCard button',
    text: /^Switch now$/,
    tip: 'Send the WiFi change. The Pixelblaze leaves this network.',
  },
  { sel: '#devWifiCard button', text: /^Cancel$/, tip: 'Leave the WiFi as it is.' },
  { sel: '#devWifiCard .confirm', tip: 'Tick to confirm you know what happens next.' },
  {
    sel: '#devBackupCard button',
    text: /^Back up/,
    tip: 'Save the Pixelblaze’s patterns, playlist, map and settings to a file.',
  },
  {
    sel: '#devBackupCard button',
    text: /^Restore from/,
    tip: 'Pick a backup file to put back onto the Pixelblaze (asks what to restore first).',
  },
  {
    sel: '#devBackupCard button',
    text: /^Restore onto/,
    tip: 'Write the ticked parts of the backup onto the Pixelblaze.',
  },
  { sel: '#devBackupCard button', text: /^Cancel$/, tip: 'Don’t restore.' },
  { sel: '#devBackupCard .confirm', tip: 'Tick the parts of the backup to restore.' },
]

// ── the floating box ─────────────────────────────────────────────────────────────────────────

const SHOW_DELAY = 450
const box = document.createElement('div')
box.id = 'hoverTip'
box.setAttribute('role', 'tooltip')
box.hidden = true

let anchor: HTMLElement | null = null
let timer = 0
/** The title taken off the anchor while its tip shows, to put back after. */
let heldTitle: string | null = null

const enabled = (): boolean => state.settings.hoverTips !== false

function tipFor(e: HTMLElement): string {
  if (e.dataset.tip) return e.dataset.tip
  if (e.title) return e.title
  const text = (e.textContent ?? '').trim()
  for (const r of TIPS) {
    if (!e.matches(r.sel)) continue
    if (r.text && !r.text.test(text)) continue
    return typeof r.tip === 'string' ? r.tip : r.tip(e)
  }
  return ''
}

/** The nearest element (from the one under the mouse, upwards) that has a tip. */
function findAnchor(start: EventTarget | null): [HTMLElement, string] | null {
  for (
    let e = start instanceof HTMLElement ? start : null, n = 0;
    e && e !== document.body && n < 8;
    e = e.parentElement, n++
  ) {
    if (e === box) return null
    const t = tipFor(e)
    if (t) return [e, t]
  }
  return null
}

function place(): void {
  if (!anchor) return
  const r = anchor.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  const gap = 8
  let top = r.bottom + gap
  if (top + b.height > window.innerHeight - 4) top = Math.max(4, r.top - gap - b.height)
  const left = Math.min(Math.max(4, r.left + r.width / 2 - b.width / 2), window.innerWidth - b.width - 4)
  box.style.top = `${Math.round(top)}px`
  box.style.left = `${Math.round(left)}px`
}

function hide(): void {
  window.clearTimeout(timer)
  if (anchor) {
    anchor.removeAttribute('aria-describedby')
    // put the title back, unless the app gave the element a new one meanwhile
    if (heldTitle !== null && !anchor.title) anchor.title = heldTitle
  }
  heldTitle = null
  anchor = null
  box.hidden = true
}

function show(target: HTMLElement, text: string, delay: number): void {
  hide()
  anchor = target
  if (target.title) {
    heldTitle = target.title
    target.removeAttribute('title') // no native tooltip on top of ours
  }
  timer = window.setTimeout(() => {
    if (anchor !== target || !target.isConnected) return
    box.textContent = text
    box.hidden = false
    target.setAttribute('aria-describedby', box.id)
    place()
  }, delay)
}

/** Start the hover tips (once, at start-up). */
export function setupTips(): void {
  document.body.append(box)
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || !enabled()) return
    const hit = findAnchor(e.target)
    if (!hit) {
      if (anchor && !anchor.contains(e.target as Node)) hide()
      return
    }
    if (hit[0] !== anchor) show(hit[0], hit[1], SHOW_DELAY)
  })
  document.addEventListener('pointerout', (e) => {
    if (anchor && !anchor.contains(e.relatedTarget as Node)) hide()
  })
  // keyboard: tabbing to a control shows its tip
  document.addEventListener('focusin', (e) => {
    if (!enabled() || !(e.target instanceof HTMLElement) || !e.target.matches(':focus-visible')) return
    const t = tipFor(e.target)
    if (t) show(e.target, t, 0)
  })
  document.addEventListener('focusout', hide)
  for (const ev of ['pointerdown', 'wheel', 'scroll'])
    document.addEventListener(ev, hide, { capture: true, passive: true })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || anchor?.contains(e.target as Node)) hide()
  })
  window.addEventListener('blur', hide)
}
