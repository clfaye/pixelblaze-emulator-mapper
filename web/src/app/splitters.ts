// Draggable dividers between side-by-side panes (Patterns, Edit, Mapper, Input emulator, Settings). Dragging sets the
// grid's --split-cols to two fr columns, remembered per divider; double-click puts the layout back.
// The divider sits in the gap between the two columns and hides when the window is narrow enough for
// the panes to stack (the CSS media query then wins over --split-cols).

const KEY = 'pbmapper:split:'
const MIN = 0.15 // neither pane narrower than this share of the width

/**
 * A divider for a two-column grid. `grid` is where --split-cols is set (the grid itself, or an ancestor
 * of several row grids that share the columns, like Settings); `left` is a pane in the first column,
 * whose right edge the divider follows.
 */
export function addSplitter(name: string, grid: HTMLElement, left: () => HTMLElement | null): void {
  if (grid.querySelector(`:scope > .splitter[data-name="${name}"]`)) return
  const bar = document.createElement('div')
  bar.className = 'splitter'
  bar.dataset.name = name
  bar.title = 'Drag to make the panes wider or narrower. Double-click to put them back.'
  if (getComputedStyle(grid).position === 'static') grid.style.position = 'relative'
  grid.append(bar)

  const set = (f: number | null) => {
    if (f === null) grid.style.removeProperty('--split-cols')
    else grid.style.setProperty('--split-cols', `minmax(0, ${f}fr) minmax(0, ${1 - f}fr)`)
    window.dispatchEvent(new Event('resize')) // code editors re-measure on window resize
    place()
  }
  try {
    const saved = Number(localStorage.getItem(KEY + name))
    if (saved > 0 && saved < 1) set(saved)
  } catch {
    /* storage blocked: default layout */
  }

  function place(): void {
    const l = left()
    const g = grid.getBoundingClientRect()
    if (!l || !g.width) return void (bar.hidden = true)
    const r = l.getBoundingClientRect()
    // Stacked (narrow window): the left pane takes the full width, so there's nothing to divide.
    const stacked = r.width > g.width * 0.9 || r.width === 0
    bar.hidden = stacked
    if (stacked) return
    const host = getComputedStyle(l.parentElement ?? grid)
    const gap = parseFloat(host.columnGap) || 0
    bar.style.left = `${r.right - g.left + gap / 2}px`
  }

  let dragging = false
  bar.addEventListener('pointerdown', (e) => {
    dragging = true
    bar.classList.add('on')
    bar.setPointerCapture(e.pointerId)
    e.preventDefault()
  })
  bar.addEventListener('pointermove', (e) => {
    if (!dragging) return
    const g = grid.getBoundingClientRect()
    if (!g.width) return
    set(Math.max(MIN, Math.min(1 - MIN, (e.clientX - g.left) / g.width)))
  })
  const end = () => {
    if (!dragging) return
    dragging = false
    bar.classList.remove('on')
    const f = grid.style.getPropertyValue('--split-cols').match(/minmax\(0, ([\d.]+)fr\)/)
    try {
      if (f) localStorage.setItem(KEY + name, f[1])
    } catch {
      /* storage blocked */
    }
  }
  bar.addEventListener('pointerup', end)
  bar.addEventListener('pointercancel', end)
  bar.addEventListener('dblclick', () => {
    try {
      localStorage.removeItem(KEY + name)
    } catch {
      /* storage blocked */
    }
    set(null)
  })

  const ro = new ResizeObserver(() => place())
  ro.observe(grid)
  const l = left()
  if (l) ro.observe(l)
  window.addEventListener('resize', place)
  place()
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel)

/** The dividers on the Patterns, Edit and Mapper tabs (Settings adds its own once it's built). */
export function setupSplitters(): void {
  // Patterns: between the lists and the preview, and between Saved Patterns and the Playlist.
  const pat = q('#tab-patterns .pt-wrap')
  if (pat) addSplitter('patterns-side', pat, () => q('#tab-patterns .pt-main'))
  const cols = q('#tab-patterns .pt-cols')
  if (cols) addSplitter('patterns-lists', cols, () => q('#tab-patterns .pt-left'))
  // Input emulator: between the inputs and the running pattern.
  const inp = q('#tab-inputs .inp-layout')
  if (inp) addSplitter('inputs-side', inp, () => q('#tab-inputs .inp-main'))
  const edit = q('#tab-edit .editgrid')
  if (edit) addSplitter('edit', edit, () => edit.firstElementChild as HTMLElement | null)
  const map = q('#tab-mapper .mapgrid')
  if (map) addSplitter('mapper', map, () => map.firstElementChild as HTMLElement | null)
  // Between the emulator's and the Pixelblaze's columns on Edit and Mapper.
  for (const [name, sel] of [
    ['edit-cols', '#tab-edit .editgrid > .cols'],
    ['mapper-cols', '#tab-mapper .mapgrid > .cols'],
  ]) {
    const g = q(sel)
    if (g) addSplitter(name, g, () => g.firstElementChild as HTMLElement | null)
  }
}
