// The Edit tab laid out like firmware 4's: the editor fills the window's height, the toolbar's search ("Switch
// pattern", Ctrl+K) opens a pattern of the target by name, the Preview swatch shows the pattern's preview picture, and
// the Name box is marked while empty. The target (target.ts) picks which editor shows: the emulator's (editTab.ts)
// or the Pixelblaze's (pbEditor.ts).

import { deviceList } from './devicePatterns.ts'
import { $, el } from './dom.ts'
import { codeEditor, loadIntoEditor } from './editTab.ts'
import { editOnDevice, pbEditorPreview, resizePbEditor, retakePbPreview } from './pbEditor.ts'
import { queuePreview } from './thumbs.ts'
import { toast } from './toast.ts'
import { activate, rt } from './runtime.ts'
import { patternById, state } from './state.ts'
import { onDevice, onTargetChange } from './target.ts'

/** The search box: the target's patterns by name; Enter or a click opens one in the editor. */
function setupSearch(): void {
  const box = $('editSearchBox')
  const input = $<HTMLInputElement>('editSearchText')
  const list = $('editSearchList')
  const items = (): { id: string; name: string; editing: boolean }[] =>
    onDevice()
      ? deviceList().map((p) => ({ id: p.id, name: p.name, editing: false }))
      : state.patterns.map((p) => ({ id: p.id, name: p.name, editing: p.id === rt.editingId }))
  const open = (id: string) => {
    close()
    if (onDevice()) {
      editOnDevice(id)
      return
    }
    const p = patternById(id)
    if (!p) return
    activate(p.id, { keepEditor: true })
    loadIntoEditor(p) // unsaved changes stay in History (editHistory.ts)
  }
  const fill = () => {
    const q = input.value.trim().toLowerCase()
    const all = items()
    const found = q ? all.filter((p) => p.name.toLowerCase().includes(q)) : all
    list.textContent = ''
    if (!all.length) list.append(el('li', { cls: 'muted small', textContent: 'No patterns yet.' }))
    else if (!found.length)
      list.append(el('li', { cls: 'muted small', textContent: `No patterns match "${input.value.trim()}".` }))
    for (const p of found.slice(0, 200)) {
      const li = el('li', { tabIndex: 0 }, el('span', { textContent: p.name }))
      if (p.editing) li.append(el('span', { cls: 'tag', textContent: 'Editing' }))
      li.addEventListener('click', () => open(p.id))
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') open(p.id)
        else if (e.key === 'ArrowDown') (li.nextElementSibling as HTMLElement | null)?.focus()
        else if (e.key === 'ArrowUp') ((li.previousElementSibling as HTMLElement | null) ?? input).focus()
        else return
        e.preventDefault()
      })
      list.append(li)
    }
  }
  const show = () => {
    box.hidden = false
    input.value = ''
    fill()
    input.focus()
  }
  function close(): void {
    box.hidden = true
  }
  input.addEventListener('input', fill)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
    else if (e.key === 'ArrowDown') (list.querySelector('li[tabindex]') as HTMLElement | null)?.focus()
    else if (e.key === 'Enter') (list.querySelector('li[tabindex]') as HTMLElement | null)?.click()
    else return
    e.preventDefault()
  })
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
  })
  for (const id of ['editSearch', 'pbEditSearch'])
    $(id).addEventListener('click', () => (box.hidden ? show() : close()))
  document.addEventListener('click', (e) => {
    const t = e.target as Node
    if (!box.hidden && !box.contains(t) && !$('editSearch').contains(t) && !$('pbEditSearch').contains(t)) close()
  })
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && rt.currentTab === 'edit') {
      e.preventDefault()
      show()
    }
  })
}

/** Firmware 4: clicking the Preview picture takes it again. */
function setupRetake(): void {
  const emuSwatch = $('editSwatch')
  emuSwatch.title = "The pattern's preview; click to take it again"
  emuSwatch.addEventListener('click', () => {
    if (rt.editingId) queuePreview(rt.editingId)
    else toast('Save the pattern first: its preview is made when it is saved.', 'err')
  })
  const pbSwatch = $('pbEditSwatch')
  pbSwatch.title = "The pattern's preview; click to take it again from the Pixelblaze's LEDs"
  pbSwatch.addEventListener('click', () => void retakePbPreview())
}

const swatchUrls: Record<string, string> = {}
function setSwatch(id: string, url: string): void {
  if (swatchUrls[id] === url) return
  swatchUrls[id] = url
  $(id).style.backgroundImage = url ? `url("${url}")` : ''
}

/** The Preview swatches and the Name boxes' empty mark, on both targets' toolbars (a few times a second, cheap). */
function updateBar(): void {
  setSwatch('editSwatch', patternById(rt.editingId)?.preview ?? '')
  setSwatch('pbEditSwatch', pbEditorPreview())
  for (const id of ['patternName', 'pbEditName']) {
    const box = $<HTMLInputElement>(id)
    box.classList.toggle('empty', !box.value.trim())
  }
}

export function setupEditV4(): void {
  setupRetake()
  setupSearch()
  // Ace needs telling when its box changes size (the window, the divider, a bar above it showing or hiding).
  const ro = new ResizeObserver(() => {
    codeEditor.resize()
    resizePbEditor()
  })
  for (const id of ['code', 'pbCode']) ro.observe($(id))
  onTargetChange(() => {
    $('editSearchBox').hidden = true
    window.dispatchEvent(new Event('resize'))
  })
  for (const id of ['patternName', 'pbEditName']) $(id).addEventListener('input', updateBar)
  window.setInterval(() => {
    if (rt.currentTab === 'edit') updateBar()
  }, 500)
  updateBar()
}
