/*
  Firmware 4's placed inputs (buttons, analog inputs, touch pads, rotary encoders) for the emulator.

  On a Pixelblaze running firmware 4, inputs are set up on the Controls tab and placed on the pixel map; a pattern
  reads them with buttonCount(), buttonIsDown(i), buttonIsHeld(i), buttonClickedEvent(i), buttonHoldEvent(i),
  buttonX(i)/buttonY(i), analogCount()/analog(i)/analogX(i)/analogY(i), touchCount()/touch(i)/..., and
  rotaryCount()/rotary(i)/rotaryX(i)/rotaryY(i). The rules, from the device's language reference:

  - Counts and indexes cover placed inputs only (the board's own button is not counted); an index that is not less
    than the count reads 0.
  - X and Y are in the pixel map's 0..1 space; coordinate transforms are not applied.
  - A click is a press that ends before the hold time; a button becomes held when a press lasts the hold time.
  - The two button events and rotary() change only at the start of a frame, so every call in one frame returns the
    same value; an event that happens more than once between frames reads 1. rotary(i) is the whole number of
    detents turned since the previous frame, signed by direction.
  - A new pattern starts with no events and no rotary movement.

  The page feeds this from its Controls tab (press, release, turn, set a level); the emulator calls frame() at the
  start of each frame with its own clock. No DOM here.
*/

export type InputKind = 'button' | 'analog' | 'touch' | 'rotary'

/** One placed input as the page describes it. */
export interface PlacedInput {
  id: string
  kind: InputKind
  /** Position in the pixel map's 0..1 space. */
  x: number
  y: number
  /** Buttons: how long a press must last to become held, in ms (0: never held). */
  holdMs?: number
}

interface Slot extends PlacedInput {
  level: number
  down: boolean
  downAt: number
  held: boolean
  clickPending: boolean
  holdPending: boolean
  turnPending: number
  // latched at the start of a frame
  clicked: number
  holdEvent: number
  turned: number
}

export class PlacedInputs {
  private slots: Slot[] = []
  private now = 0

  /** Set the placed inputs, in placement order. Inputs that stay (same id) keep their state. */
  set(list: PlacedInput[]): void {
    const old = new Map(this.slots.map((s) => [s.id, s]))
    this.slots = list.map((p) => {
      const was = old.get(p.id)
      if (was && was.kind === p.kind) return Object.assign(was, p)
      return {
        ...p,
        level: 0,
        down: false,
        downAt: 0,
        held: false,
        clickPending: false,
        holdPending: false,
        turnPending: 0,
        clicked: 0,
        holdEvent: 0,
        turned: 0,
      }
    })
  }

  list(): readonly PlacedInput[] {
    return this.slots
  }

  private slot(id: string): Slot | undefined {
    return this.slots.find((s) => s.id === id)
  }

  /** A button goes down. */
  press(id: string): void {
    const s = this.slot(id)
    if (!s || s.down) return
    s.down = true
    s.downAt = this.now
    s.held = false
  }

  /** A button goes up: a click if it wasn't held yet. */
  release(id: string): void {
    const s = this.slot(id)
    if (!s || !s.down) return
    if (!s.held) s.clickPending = true
    s.down = false
    s.held = false
  }

  /** A rotary input turns by whole detents (negative: the other way). */
  turn(id: string, detents: number): void {
    const s = this.slot(id)
    if (s) s.turnPending += Math.trunc(detents)
  }

  /** An analog or touch input's level (normally 0..1). */
  setLevel(id: string, level: number): void {
    const s = this.slot(id)
    if (s) s.level = Number.isFinite(level) ? level : 0
  }

  /** Whether a button is down now (for the page). */
  isDown(id: string): boolean {
    return !!this.slot(id)?.down
  }

  /** The start of a frame at time nowMs (the emulator's clock): holds begin, events latch for this frame. */
  frame(nowMs: number): void {
    this.now = nowMs
    for (const s of this.slots) {
      const hold = s.holdMs ?? 0
      if (s.down && !s.held && hold > 0 && nowMs - s.downAt >= hold) {
        s.held = true
        s.holdPending = true
      }
      s.clicked = s.clickPending ? 1 : 0
      s.holdEvent = s.holdPending ? 1 : 0
      s.turned = s.turnPending
      s.clickPending = s.holdPending = false
      s.turnPending = 0
    }
  }

  /** A new pattern: no events and no rotary movement; the clock starts again. */
  resetEvents(): void {
    this.now = 0
    for (const s of this.slots) {
      s.clickPending = s.holdPending = false
      s.turnPending = 0
      s.clicked = s.holdEvent = s.turned = 0
      s.downAt = 0
    }
  }

  /** The pattern functions, for the emulator's firmware 4 built-ins (fr rounds to float32). */
  builtins(fr: (v: number) => number): Record<string, (i?: number) => number> {
    const of = (k: InputKind) => this.slots.filter((s) => s.kind === k)
    const at = (k: InputKind, i: number | undefined): Slot | undefined => {
      const n = Math.trunc(typeof i === 'number' ? i : 0)
      return n >= 0 ? of(k)[n] : undefined
    }
    const pos = (k: InputKind, axis: 'x' | 'y') => (i?: number) => fr(at(k, i)?.[axis] ?? 0)
    const level = (k: InputKind) => (i?: number) => fr(at(k, i)?.level ?? 0)
    return {
      buttonCount: () => of('button').length,
      buttonIsDown: (i) => (at('button', i)?.down ? 1 : 0),
      buttonIsHeld: (i) => (at('button', i)?.held ? 1 : 0),
      buttonClickedEvent: (i) => at('button', i)?.clicked ?? 0,
      buttonHoldEvent: (i) => at('button', i)?.holdEvent ?? 0,
      buttonX: pos('button', 'x'),
      buttonY: pos('button', 'y'),
      analogCount: () => of('analog').length,
      analog: level('analog'),
      analogX: pos('analog', 'x'),
      analogY: pos('analog', 'y'),
      touchCount: () => of('touch').length,
      touch: level('touch'),
      touchX: pos('touch', 'x'),
      touchY: pos('touch', 'y'),
      rotaryCount: () => of('rotary').length,
      rotary: (i) => at('rotary', i)?.turned ?? 0,
      rotaryX: pos('rotary', 'x'),
      rotaryY: pos('rotary', 'y'),
    }
  }
}
