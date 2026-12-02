// Code editor for the emulator page, set up the same way as the Pixelblaze web UI's editor:
// Ace (BSD-licensed) in JavaScript mode with the idle_fingers theme, 12px text, 2-space soft tabs,
// bracket/quote pairing, active-line and selected-word highlighting, code folding, no print margin,
// no background syntax worker (errors come from the Pixelblaze compiler), and live autocomplete of
// local words plus Pixelblaze's built-in names.
import ace from 'ace-builds' // = src-noconflict/ace.js, with the package's type definitions
import 'ace-builds/src-noconflict/mode-javascript'
import 'ace-builds/src-noconflict/theme-idle_fingers'
import 'ace-builds/src-noconflict/ext-language_tools'

/** The names the device's editor suggests, in its order: [kind, name]. */
const PIXELBLAZE_NAMES: [string, string][] = [
  ...'abs floor ceil min max clamp sin cos tan asin acos atan atan2 sqrt exp log log2 pow random round hypot hypot3 mod frac trunc arrayLength arrayForEach arrayMapTo arrayMutate arrayReduce arraySum arraySort arraySortBy arrayReplaceAt arrayReplace mix bezierQuadratic bezierCubic smoothstep'
    .split(' ')
    .map((n): [string, string] => ['function', n]),
  ...'E PI PI2 PI3_4 PISQ LN2 LN10 LOG2E LOG10E SQRT1_2 SQRT2'.split(' ').map((n): [string, string] => ['constant', n]),
  ...'hsv time wave square triangle analogRead pinMode digitalWrite digitalRead rgb touchRead hsv24 clockYear clockMonth clockDay clockHour clockMinute clockSecond clockWeekday resetTransform transform translate scale rotateX rotateY rotateZ rotate translate3D scale3D paint setPalette pixelMapDimensions has2DMap has3DMap mapPixels perlin perlinRidge perlinFbm perlinTurbulence prngSeed prng setPerlinWrap nodeId sequencerNext sequencerGetMode playlistGetPosition playlistSetPosition playlistGetLength'
    .split(' ')
    .map((n): [string, string] => ['function', n]),
  ...'break continue do else for function if return var while export'
    .split(' ')
    .map((n): [string, string] => ['keyword', n]),
]

const pixelblazeCompleter = {
  id: 'pixelblaze',
  getCompletions(
    _ed: unknown,
    _session: unknown,
    _pos: unknown,
    _prefix: string,
    callback: (err: null, list: unknown[]) => void
  ) {
    callback(
      null,
      PIXELBLAZE_NAMES.map(([meta, name]) => ({ caption: name, value: name, meta, score: 0 }))
    )
  },
}

export interface CodeEditor {
  getValue(): string
  setValue(text: string): void
  onChange(fn: () => void): void
  onSave(fn: () => void): void
  focus(): void
  /** Select line n (1-based) and scroll to it. */
  gotoLine(line: number): void
  /** Mark an error on a line in the gutter (line 0 or null message clears). */
  setError(line: number, message: string | null): void
  resize(): void
}

export function createCodeEditor(host: HTMLElement, opts: { pixelblaze: boolean; minLines?: number }): CodeEditor {
  const ed = ace.edit(host)
  ed.setTheme('ace/theme/idle_fingers')
  ed.session.setMode('ace/mode/javascript')
  ed.session.setUseWorker(false)
  ed.setOptions({
    fontSize: 12,
    tabSize: 2,
    useSoftTabs: true,
    behavioursEnabled: true,
    wrapBehavioursEnabled: true,
    highlightActiveLine: true,
    highlightSelectedWord: true,
    showPrintMargin: false,
    showFoldWidgets: true,
    showGutter: true,
    wrap: false,
    enableBasicAutocompletion: true,
    enableLiveAutocompletion: true,
  })
  // Local words (Ace's text completer) plus Pixelblaze's names, as on the device.
  const langTools = ace.require('ace/ext/language_tools') as { textCompleter: unknown }
  ;(ed as unknown as { completers: unknown[] }).completers = opts.pixelblaze
    ? [langTools.textCompleter, pixelblazeCompleter]
    : [langTools.textCompleter]
  let saveFn: (() => void) | null = null
  ed.commands.addCommand({
    name: 'save',
    bindKey: { win: 'Ctrl-S', mac: 'Command-S' },
    exec: () => saveFn?.(),
  })
  let silent = false
  return {
    getValue: () => ed.getValue(),
    setValue(text: string) {
      silent = true
      ed.session.setValue(text) // also resets undo history, like loading a pattern on the device
      silent = false
    },
    onChange(fn) {
      ed.session.on('change', () => {
        if (!silent) fn()
      })
    },
    onSave(fn) {
      saveFn = fn
    },
    focus: () => ed.focus(),
    gotoLine(line: number) {
      ed.gotoLine(line, 0, true)
      ed.selection.selectLine()
      ed.focus()
    },
    setError(line: number, message: string | null) {
      ed.session.setAnnotations(line > 0 && message ? [{ row: line - 1, column: 0, text: message, type: 'error' }] : [])
    },
    resize: () => ed.resize(),
  }
}
