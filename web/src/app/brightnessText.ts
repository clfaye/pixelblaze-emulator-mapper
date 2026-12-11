// The rows of firmware 4's brightness panel (headerPanels.ts). No page here, so it can be tested on its own.

const pct = (v: number): string => `${(Math.round(v * 1000) / 10).toFixed(1)}%`

/** The brightness panel's rows: what decides the output now (marked) and what comes out. */
export function brightnessRows(
  brightness: number,
  override: number | null,
  power: boolean,
  maxPercent: number
): { label: string; value: string; active: boolean; decides: boolean }[] {
  const rows = [
    { label: 'Override', value: override === null ? 'None' : pct(override), active: override !== null },
    { label: 'Power', value: power ? 'On' : 'Off', active: !power },
    { label: 'Brightness', value: pct(brightness), active: true },
  ]
  const first = rows.findIndex((x) => x.active)
  const out = (override ?? (power ? brightness : 0)) * (maxPercent / 100)
  return [
    ...rows.map((x, k) => ({ ...x, decides: k === first })),
    { label: 'Max brightness', value: pct(maxPercent / 100), active: false, decides: false },
    { label: 'Output', value: pct(out), active: true, decides: false },
  ]
}
