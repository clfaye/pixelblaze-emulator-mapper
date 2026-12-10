// The Patterns tab's preview sprite sheets, kept between sessions in IndexedDB, as firmware 4's page keeps its own
// (its database "neoimage-map-sprites", one record per pattern id with a signature of the stored preview, the map,
// the pixel count and the sheet's size; no size limit). Here the record's key is the signature itself, built from
// everything the picture depends on (the pattern's code and controls, the map, the pixel count, the firmware mode,
// the sheet's format), so a change makes a new sheet and the old one ages out: the store has a size cap and drops
// the least recently used sheets first.
//
// The key and eviction rules are pure functions (tested in node); the IndexedDB calls do nothing where there is none.

/** Bump when the sheets' drawing changes, so old pictures are not reused. */
export const SHEET_FORMAT = 'v1:96px:75f:15c:q0.85'

/** At most this many bytes of sheets, and this many sheets, are kept. */
export const STORE_MAX_BYTES = 64 * 1024 * 1024
export const STORE_MAX_SHEETS = 2000

/** Everything a sheet's picture depends on. */
export interface SheetKeyParts {
  /** The pattern and its code (patternPreviews' ThumbSpec.key). */
  pattern: string
  /** The map and pixel count (PreviewGeometry.sig). */
  geometry: string
  numberMode: 'fw3' | 'fw4'
  controls?: Record<string, number[]>
}

/** 32-bit FNV-1a of a string, as 8 hex digits. */
export function fnv(s: string): string {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Controls in a fixed order, so the same values give the same key whatever order they were set in. */
function controlsText(c: Record<string, number[]> | undefined): string {
  if (!c) return ''
  return JSON.stringify(
    Object.keys(c)
      .sort()
      .map((k) => [k, c[k]])
  )
}

/** The stored sheet's key: a change to any part makes a different one. */
export function sheetStoreKey(p: SheetKeyParts): string {
  return [SHEET_FORMAT, p.numberMode, p.pattern, p.geometry, fnv(controlsText(p.controls))].join('|')
}

export interface StoredInfo {
  key: string
  /** Bytes of the sheet. */
  size: number
  /** Last used (ms since 1970). */
  at: number
}

/** Which sheets to drop so the rest fit the caps: the least recently used first. */
export function evictionPlan(
  entries: readonly StoredInfo[],
  maxBytes = STORE_MAX_BYTES,
  maxSheets = STORE_MAX_SHEETS
): string[] {
  let bytes = entries.reduce((t, e) => t + e.size, 0)
  let count = entries.length
  const drop: string[] = []
  for (const e of [...entries].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1))) {
    if (bytes <= maxBytes && count <= maxSheets) break
    drop.push(e.key)
    bytes -= e.size
    count--
  }
  return drop
}

/** A use counts as new only when the last one is older than this (saves a write per row per visit). */
export const TOUCH_AFTER_MS = 60 * 60 * 1000

export const needsTouch = (at: number, now: number): boolean => now - at > TOUCH_AFTER_MS

// ── IndexedDB ──

const DB_NAME = 'pbmapper-preview-sheets'
const SHEETS = 'sheets' // { key, blob, approx }
const INFO = 'info' // { key, size, at }: read all at start without loading the pictures

export interface StoredSheet {
  blob: Blob
  approx: boolean
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function db(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        req.result.createObjectStore(SHEETS, { keyPath: 'key' })
        req.result.createObjectStore(INFO, { keyPath: 'key' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

const done = (tx: IDBTransaction): Promise<boolean> =>
  new Promise((resolve) => {
    tx.oncomplete = () => resolve(true)
    tx.onerror = () => resolve(false)
    tx.onabort = () => resolve(false)
  })

const result = <T>(req: IDBRequest<T>): Promise<T | undefined> =>
  new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(undefined)
  })

/** What is stored: key -> last use. Read once at start, so rows know at once whether a picture is waiting. */
let infoPromise: Promise<Map<string, StoredInfo>> | null = null

export function storedInfo(): Promise<Map<string, StoredInfo>> {
  infoPromise ??= (async () => {
    const d = await db()
    const map = new Map<string, StoredInfo>()
    if (!d) return map
    try {
      const all = await result(d.transaction(INFO, 'readonly').objectStore(INFO).getAll())
      for (const e of (all ?? []) as StoredInfo[]) map.set(e.key, e)
    } catch {
      /* unreadable: start empty */
    }
    return map
  })()
  return infoPromise
}

/** A stored sheet, or undefined. Marks it used. */
export async function loadSheet(key: string): Promise<StoredSheet | undefined> {
  const info = await storedInfo()
  const known = info.get(key)
  if (!known) return undefined
  const d = await db()
  if (!d) return undefined
  try {
    const rec = (await result(d.transaction(SHEETS, 'readonly').objectStore(SHEETS).get(key))) as
      { blob: Blob; approx: boolean } | undefined
    if (!rec?.blob) {
      info.delete(key)
      return undefined
    }
    const now = Date.now()
    if (needsTouch(known.at, now)) {
      known.at = now
      const tx = d.transaction(INFO, 'readwrite')
      tx.objectStore(INFO).put(known)
      void done(tx)
    }
    return { blob: rec.blob, approx: rec.approx }
  } catch {
    return undefined
  }
}

/** Keep a new sheet, then drop the oldest ones over the caps. */
export async function storeSheet(key: string, sheet: StoredSheet): Promise<void> {
  const d = await db()
  if (!d) return
  const info = await storedInfo()
  const entry: StoredInfo = { key, size: sheet.blob.size, at: Date.now() }
  try {
    const tx = d.transaction([SHEETS, INFO], 'readwrite')
    tx.objectStore(SHEETS).put({ key, blob: sheet.blob, approx: sheet.approx })
    tx.objectStore(INFO).put(entry)
    if (!(await done(tx))) return // e.g. the disk is full: just not kept
    info.set(key, entry)
    const drop = evictionPlan([...info.values()])
    if (!drop.length) return
    const del = d.transaction([SHEETS, INFO], 'readwrite')
    for (const k of drop) {
      del.objectStore(SHEETS).delete(k)
      del.objectStore(INFO).delete(k)
      info.delete(k)
    }
    await done(del)
  } catch {
    /* not kept */
  }
}
