# Contributing

Thanks for helping. Bug reports with real clips are especially valuable: the mapper has been tested on synthetic
video and on one real 700-LED string, and every new setup (phone, lights, surroundings) teaches it something.

## Reporting a problem

Open an issue with:

- **Diagnostics:** Settings > Support > *Copy diagnostics*, which gives versions and the recent log.
- **What you filmed:** phone, how many clips, roughly where from, and the pixel count.
- **A clip that fails, if you can share one.** Short clips are fine.

## Setting up

```powershell
uv sync --extra dev
cd web; npm ci; cd ..
```

## Before sending a pull request

```powershell
uv run ruff format src tests packaging; uv run ruff check src tests packaging; uv run mypy
uv run pytest                       # everything, including the end-to-end video tests
cd web; npm run format; npm run check; npm run build
```

Commit the rebuilt `src/pbmapper/ui/index.html` with any UI change. CI fails if it doesn't match the source.

## Code guidelines

- **Messages users see** (ClipError, solver rejections, UI text) say what to do next, in plain words.
- **Tuning numbers** go in `DecodeSettings` or `SolverSettings`, with a sentence on the trade-off.
- **The UI** looks and works like a Pixelblaze firmware 4 page. Every tab shows the one target picked in the
  header's upper-left menu, the emulator or a Pixelblaze (`web/src/app/target.ts`); see *The UI* in
  [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
- **Emulator behavior** must match a real Pixelblaze. Measure on a device, and add the measurement to the tests.
  Firmware 3 mode is checked against firmware 3.70, firmware 4 mode against 4.0.
- **Changes to the codebook or scan pattern** make clips filmed with the old pattern undecodable. Note them in
  CHANGELOG.md.
