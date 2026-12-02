# Change notes

Collected while reviewing the app. The longer-term roadmap is in [CHANGELOG.md](CHANGELOG.md).

## To do

(nothing open)

## Done

- **Code quality pass:**
  - License and notices; logging and diagnostics; the UI test behind flags.
  - Solver, decoder, UI and engine split into modules.
  - Strict typing (mypy, tsc) plus ruff, ESLint and Prettier.
  - Unit and property tests, CI and the release workflow, docs.
- **Real LED count.** When the pixel count is set higher than the strip, the summary says "your strip looks like it
  has 660 LEDs" with a *Use 660 pixels* button that sets the pixel count and trims the map.
- **Edit tab preview.** Uses the Mapper's device-style renderer and camera, larger, with view buttons.
- **Pixel count guidance:** use the exact number if you know it, otherwise round up.
- **Mapper tab** fills the window width.
