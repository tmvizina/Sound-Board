import fs from 'node:fs'
import path from 'node:path'
import {
  type StoreData,
  type Settings,
  type Bindings,
  type SoundMeta,
  DEFAULT_SETTINGS,
  clampSoundVolume,
  defaultStore,
  normalizeTransmitConfig
} from '../shared/types'
import { getStorePath } from './paths'

/**
 * JSON persistence for soundboard.json (spec §6/§8).
 * - Atomic writes: write a temp file, then rename over the original, so a
 *   crash mid-write never corrupts existing state.
 * - Saves are debounced; a pending save can be flushed synchronously on quit.
 */

const SAVE_DEBOUNCE_MS = 250

let cache: StoreData | null = null
let saveTimer: NodeJS.Timeout | null = null

function clampNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 4
    ? value
    : fallback
}

/** Tolerantly coerce whatever is on disk into a valid StoreData. */
function normalize(raw: unknown): StoreData {
  const store = defaultStore()
  if (typeof raw !== 'object' || raw === null) return store
  const data = raw as Partial<StoreData>

  if (Array.isArray(data.sounds)) {
    store.sounds = data.sounds
      .filter(
        (s): s is SoundMeta =>
          typeof s === 'object' &&
          s !== null &&
          typeof (s as SoundMeta).id === 'string' &&
          typeof (s as SoundMeta).fileName === 'string'
      )
      .map((s) => ({
        id: s.id,
        fileName: s.fileName,
        alias: typeof s.alias === 'string' && s.alias.length > 0 ? s.alias : s.fileName,
        emoji: typeof s.emoji === 'string' ? s.emoji : null,
        imagePath: typeof s.imagePath === 'string' ? s.imagePath : null,
        relativePath:
          typeof s.relativePath === 'string' ? s.relativePath : `sounds/${s.fileName}`,
        volume: clampSoundVolume(s.volume)
      }))
  }

  if (typeof data.bindings === 'object' && data.bindings !== null) {
    const bindings: Bindings = {}
    for (const [key, value] of Object.entries(data.bindings)) {
      if (typeof value === 'string') bindings[key] = value
    }
    store.bindings = bindings
  }

  if (typeof data.settings === 'object' && data.settings !== null) {
    const s = data.settings as Partial<Settings>
    store.settings = {
      selectedInputDeviceId:
        typeof s.selectedInputDeviceId === 'string'
          ? s.selectedInputDeviceId
          : DEFAULT_SETTINGS.selectedInputDeviceId,
      selectedOutputDeviceId:
        typeof s.selectedOutputDeviceId === 'string'
          ? s.selectedOutputDeviceId
          : DEFAULT_SETTINGS.selectedOutputDeviceId,
      microphoneGain: clampNumber(s.microphoneGain, DEFAULT_SETTINGS.microphoneGain),
      soundboardVolume: clampNumber(s.soundboardVolume, DEFAULT_SETTINGS.soundboardVolume),
      masterVolume: clampNumber(s.masterVolume, DEFAULT_SETTINGS.masterVolume),
      microphoneMuted: s.microphoneMuted === true,
      localMonitorEnabled: s.localMonitorEnabled === true
    }
  }

  // Absent in stores written before push-to-talk latching existed; the
  // normalizer fills in disabled defaults rather than migrating anything.
  store.transmit = normalizeTransmitConfig(data.transmit)

  return store
}

export function loadStore(): StoreData {
  if (cache) return cache
  const storePath = getStorePath()
  try {
    // Strip a UTF-8 BOM: hand-edits saved by Notepad would otherwise fail to
    // parse and silently reset the store to defaults.
    const raw = fs.readFileSync(storePath, 'utf8').replace(/^﻿/, '')
    cache = normalize(JSON.parse(raw))
  } catch (err) {
    cache = defaultStore()
    // Distinguish "no file yet" (first launch — just create it) from an
    // existing-but-unreadable file (e.g. a typo from a hand edit): never
    // destroy the user's bindings without keeping a backup they can fix.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      try {
        const backupPath = `${storePath}.corrupt-${Date.now()}`
        fs.copyFileSync(storePath, backupPath)
        console.error(
          `[store] soundboard.json was unreadable (${err}); backed it up to ${backupPath} and reset to defaults`
        )
      } catch {
        /* nothing to back up */
      }
    }
    writeNow()
  }
  return cache
}

export function getStore(): StoreData {
  return loadStore()
}

/** Shallow-merge a partial update into the store and schedule a debounced save. */
export function saveStore(partial: Partial<StoreData>): StoreData {
  const store = loadStore()
  if (partial.sounds) store.sounds = partial.sounds
  if (partial.bindings) store.bindings = partial.bindings
  if (partial.settings) store.settings = { ...store.settings, ...partial.settings }
  if (partial.transmit) store.transmit = normalizeTransmitConfig(partial.transmit)
  scheduleSave()
  return store
}

/** Replace the sounds array (used by scan/import/remove) and schedule a save. */
export function setSounds(sounds: SoundMeta[]): void {
  loadStore().sounds = sounds
  scheduleSave()
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(writeNow, SAVE_DEBOUNCE_MS)
}

/** Atomic write: temp file in the same directory, then rename over the target. */
function writeNow(): void {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (!cache) return
  const storePath = getStorePath()
  const tmpPath = path.join(
    path.dirname(storePath),
    `.${path.basename(storePath)}.${process.pid}.tmp`
  )
  try {
    fs.mkdirSync(path.dirname(storePath), { recursive: true })
    fs.writeFileSync(tmpPath, JSON.stringify(cache, null, 2), 'utf8')
    fs.renameSync(tmpPath, storePath)
  } catch (err) {
    console.error('[store] failed to persist soundboard.json:', err)
    try {
      fs.rmSync(tmpPath, { force: true })
    } catch {
      /* ignore */
    }
  }
}

/** Flush any pending debounced save synchronously (called on quit). */
export function flushStore(): void {
  if (saveTimer) writeNow()
}
