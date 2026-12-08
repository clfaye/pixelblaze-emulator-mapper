// The controls a Pixelblaze pattern's code exports (sliders, colour pickers, toggles, trigger buttons, number inputs,
// and the readouts: shown numbers and gauges), for the Pixelblaze controls
// under its preview (pbControls.ts). No page here, so it can be tested on its own.

export type Kind = 'slider' | 'hsvPicker' | 'rgbPicker' | 'toggle' | 'trigger' | 'inputNumber' | 'showNumber' | 'gauge'
export interface Control {
  name: string
  kind: Kind
  label: string
}

/** The controls a pattern's code exports, labelled the way the Pixelblaze's page labels them ("sliderMaxLevel" ->
 * "Max Level"). */
export function patternControls(source: string): Control[] {
  const out: Control[] = []
  for (const m of source.matchAll(
    /export\s+function\s+(slider|hsvPicker|rgbPicker|toggle|trigger|inputNumber|showNumber|gauge)(\w*)\s*\(/g
  )) {
    const kind = m[1] as Kind
    const rest = m[2] ?? ''
    const label =
      rest
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ')
        .trim() || kind
    out.push({ name: kind + rest, kind, label })
  }
  return out
}
