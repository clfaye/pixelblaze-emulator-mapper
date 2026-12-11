// Output test: pin 25
// Makes pin 25 an output and switches it HIGH and LOW about once a second: an LED wired to the pin blinks, and the
// display shows the same, white while HIGH and dark while LOW. On the emulator, the Input emulator tab's Pins
// section shows the pin's light. Don't run it on a board with something wired to pin 25 that mustn't be switched.
// Works on firmware 3 and 4.

var out = 0

pinMode(25, OUTPUT)

export function beforeRender(delta) {
  out = time(0.015) < 0.5
  digitalWrite(25, out)
}

export function render(index) {
  hsv(0, 0, out ? 0.8 : 0.02)
}
