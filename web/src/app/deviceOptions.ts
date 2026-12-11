// Pure rules for the Pixelblaze settings form (no DOM), so they can be tested under Node.

export type Opt = [string | number, string]

// Firmware 4's names and order (its Settings > LEDs); 10 and 11 are firmware 4's only.
export const LED_TYPES: Opt[] = [
  [0, 'No LEDs'],
  [1, 'APA102 / SK9822 / DotStar - HDR'],
  [7, 'NS108 - HDR'],
  [2, 'WS2812 / SK6812 / NeoPixel'],
  [10, 'WS2812 alt driver (I2S, test)'],
  [6, 'WS2816 - HDR'],
  [8, 'UCS5603 - HDR'],
  [9, 'UCS7604 8-bit w/ gamma'],
  [3, 'WS2801'],
  [5, 'Pixelblaze Output Expander'],
  [11, 'Pixelblaze Output Expander v4 - SPI'],
]
export const COLOR_ORDERS = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR', 'RGBW', 'GRBW', 'WRGB', 'WGRB']
const CLOCKED_SPEEDS: Opt[] = [
  [250000, '250 kHz'],
  [500000, '500 kHz'],
  [800000, '800 kHz'],
  [1000000, '1 MHz'],
  [2000000, '2 MHz (default)'],
  [4000000, '4 MHz'],
  [6000000, '6 MHz'],
  [8000000, '8 MHz'],
  [12000000, '12 MHz'],
  [20000000, '20 MHz'],
]

/** LED types this firmware offers (10 and 11 came with firmware 4). */
export const ledTypes = (fw4: boolean): Opt[] => LED_TYPES.filter(([v]) => fw4 || Number(v) < 10)

/** The data speeds the device offers for an LED type (its own Settings page has the same lists). */
export function dataSpeeds(ledType: number, fw4 = false): Opt[] {
  if ([1, 3, 7].includes(ledType)) return CLOCKED_SPEEDS
  if (ledType === 5 && !fw4) return [[2000000, '2 MHz (Output Expander)']]
  if (ledType === 5)
    return [
      [2000000, '2 MHz (Output Expander)'],
      [3000000, '3 Mbps (v4 expander)'],
      [4000000, '4 Mbps (v4 expander)'],
      [5000000, '5 Mbps (v4 expander)'],
    ]
  if (ledType === 11) return CLOCKED_SPEEDS.filter(([v]) => Number(v) >= 500000)
  if (ledType === 0) return []
  return [[3500000, '800 Kbps (250 ns / 750 ns)']]
}
export const defaultSpeed = (ledType: number): number | undefined => {
  const s = dataSpeeds(ledType)
  if (ledType === 11) return 8000000
  return (s.find(([v]) => v === 2000000) ?? s[0])?.[0] as number | undefined
}

export type WifiMode = 'AP' | 'CLIENT' | 'SETUP'

/** Check a WiFi form the way the device will (and the Python side does). Returns a problem or ''. */
export function wifiProblem(mode: WifiMode, ssid: string, pass: string): string {
  if (mode === 'SETUP') return ''
  if (ssid.length < 1 || ssid.length > 32) return 'The network name must be 1 to 32 characters.'
  if (pass && (pass.length < 8 || pass.length > 63))
    return 'A WiFi password must be 8 to 63 characters, or leave it empty.'
  return ''
}
