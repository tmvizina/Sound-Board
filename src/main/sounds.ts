import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  type ImportResult,
  type SoundInfo,
  type SoundMeta,
  clampSoundVolume,
  hasSupportedExtension
} from '../shared/types'
import { getDataRoot, getImagesDir, getSoundsDir } from './paths'
import { getStore, setSounds } from './store'

/**
 * Sound library management (spec §6). All filesystem work happens here in the
 * main process; the renderer only ever sees metadata and ArrayBuffers.
 */

function soundPath(meta: SoundMeta): string {
  return path.join(getSoundsDir(), meta.fileName)
}

function toInfo(meta: SoundMeta): SoundInfo {
  return { ...meta, missing: !fs.existsSync(soundPath(meta)) }
}

function defaultAlias(fileName: string): string {
  return path.basename(fileName, path.extname(fileName))
}

/**
 * Scan dataRoot/sounds for .mp3/.wav and reconcile with the store:
 * files without an entry get one (alias = filename minus extension); entries
 * whose files are gone are flagged missing but kept so the UI can offer
 * remove/relink without breaking anything else.
 */
export function scanSounds(): SoundInfo[] {
  const store = getStore()
  const soundsDir = getSoundsDir()

  let files: string[] = []
  try {
    files = fs
      .readdirSync(soundsDir)
      .filter((name) => hasSupportedExtension(name))
      .filter((name) => {
        try {
          return fs.statSync(path.join(soundsDir, name)).isFile()
        } catch {
          return false
        }
      })
  } catch (err) {
    console.error('[sounds] failed to read sounds dir:', err)
  }

  // Windows filesystems are case-insensitive: "Horn.mp3" and "horn.mp3" are
  // the same file, so reconcile case-insensitively or a case rename would
  // create a duplicate entry.
  const known = new Set(store.sounds.map((s) => s.fileName.toLowerCase()))
  let changed = false
  for (const fileName of files) {
    if (!known.has(fileName.toLowerCase())) {
      store.sounds.push({
        id: randomUUID(),
        fileName,
        alias: defaultAlias(fileName),
        emoji: null,
        imagePath: null,
        relativePath: `sounds/${fileName}`,
        volume: 1
      })
      changed = true
    }
  }
  if (changed) setSounds(store.sounds)

  return store.sounds.map(toInfo)
}

/**
 * Pick a filename that does not collide with anything already in the sounds
 * folder OR registered in the store: duplicates get a -1, -2, … suffix before
 * the extension (spec §6). Store entries count even when their file is
 * missing — otherwise an import could adopt a missing sound's fileName, the
 * two entries would share one physical file, and removing either would
 * delete the other's audio. Comparison is case-insensitive (Windows FS).
 * excludeId lets relink reclaim the entry's own original name.
 */
function dedupeFileName(original: string, excludeId?: string): string {
  const soundsDir = getSoundsDir()
  const taken = new Set(
    getStore()
      .sounds.filter((s) => s.id !== excludeId)
      .map((s) => s.fileName.toLowerCase())
  )
  const ext = path.extname(original)
  const base = path.basename(original, ext)
  let candidate = `${base}${ext}`
  for (
    let i = 1;
    taken.has(candidate.toLowerCase()) || fs.existsSync(path.join(soundsDir, candidate));
    i++
  ) {
    candidate = `${base}-${i}${ext}`
  }
  return candidate
}

/**
 * Copy already-validated files into the sounds folder and register them.
 * Decode validation happens in the renderer *before* this is called (only the
 * renderer has Web Audio), so a file that won't decode is never half-added.
 * Extension and readability are still enforced here as the authority.
 */
export async function importSounds(paths: string[]): Promise<ImportResult> {
  const result: ImportResult = { imported: [], rejected: [] }
  const store = getStore()

  for (const sourcePath of paths) {
    const name = path.basename(sourcePath)
    if (!hasSupportedExtension(name)) {
      result.rejected.push({ path: sourcePath, reason: 'Only .mp3 and .wav files are supported.' })
      continue
    }
    try {
      const targetName = dedupeFileName(name)
      await fsp.copyFile(sourcePath, path.join(getSoundsDir(), targetName))
      const meta: SoundMeta = {
        id: randomUUID(),
        fileName: targetName,
        alias: defaultAlias(targetName),
        emoji: null,
        imagePath: null,
        relativePath: `sounds/${targetName}`,
        volume: 1
      }
      store.sounds.push(meta)
      result.imported.push({ path: sourcePath, sound: toInfo(meta) })
    } catch (err) {
      result.rejected.push({
        path: sourcePath,
        reason: `Could not copy file: ${err instanceof Error ? err.message : String(err)}`
      })
    }
  }

  if (result.imported.length > 0) setSounds(store.sounds)
  return result
}

/** Read a registered sound's bytes for decoding in the renderer (never file:// URLs). */
export async function readSoundFile(id: string): Promise<ArrayBuffer | null> {
  const meta = getStore().sounds.find((s) => s.id === id)
  if (!meta) return null
  try {
    const buf = await fsp.readFile(soundPath(meta))
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  } catch {
    return null
  }
}

/** Sanity cap for import candidates; nothing legitimate is this large. */
const MAX_IMPORT_BYTES = 200 * 1024 * 1024

/**
 * Read a local file (import/relink candidate) for decode validation in the
 * renderer. Bounded to supported audio extensions and a size cap — this is
 * the only IPC that reads outside the data directory.
 */
export async function readExternalFile(filePath: string): Promise<ArrayBuffer | null> {
  try {
    if (!hasSupportedExtension(path.basename(filePath))) return null
    const stat = await fsp.stat(filePath)
    if (!stat.isFile() || stat.size > MAX_IMPORT_BYTES) return null
    const buf = await fsp.readFile(filePath)
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  } catch {
    return null
  }
}

function deleteImageFile(meta: SoundMeta): void {
  if (!meta.imagePath) return
  try {
    fs.rmSync(path.join(getDataRoot(), meta.imagePath), { force: true })
  } catch (err) {
    console.error('[sounds] failed to delete key image:', err)
  }
}

/**
 * Remove a sound: drop its entry, bindings pointing at it, its key image,
 * and (if present) its copied file in the sounds folder — otherwise the next
 * scan would immediately re-add it as a new entry.
 */
export function removeSound(id: string): SoundInfo[] {
  const store = getStore()
  const meta = store.sounds.find((s) => s.id === id)
  if (meta) {
    try {
      fs.rmSync(soundPath(meta), { force: true })
    } catch (err) {
      console.error('[sounds] failed to delete file for removed sound:', err)
    }
    deleteImageFile(meta)
  }
  store.sounds = store.sounds.filter((s) => s.id !== id)
  for (const [key, soundId] of Object.entries(store.bindings)) {
    if (soundId === id) delete store.bindings[key]
  }
  setSounds(store.sounds)
  return store.sounds.map(toInfo)
}

/**
 * Relink a missing sound to a new file: copy the (renderer-validated) file
 * into the sounds folder and point the existing entry — keeping its id, alias
 * and bindings — at it.
 */
export async function relinkSound(id: string, newPath: string): Promise<SoundInfo | null> {
  const store = getStore()
  const meta = store.sounds.find((s) => s.id === id)
  if (!meta) return null
  const name = path.basename(newPath)
  if (!hasSupportedExtension(name)) return null
  const targetName = dedupeFileName(name, id)
  await fsp.copyFile(newPath, path.join(getSoundsDir(), targetName))
  meta.fileName = targetName
  meta.relativePath = `sounds/${targetName}`
  setSounds(store.sounds)
  return toInfo(meta)
}

/** Patch alias/emoji/imagePath/volume for a sound. Clearing imagePath deletes the copy. */
export function updateSoundMeta(
  id: string,
  patch: Partial<Pick<SoundMeta, 'alias' | 'emoji' | 'imagePath' | 'volume'>>
): SoundInfo | null {
  const store = getStore()
  const meta = store.sounds.find((s) => s.id === id)
  if (!meta) return null
  if (typeof patch.alias === 'string' && patch.alias.trim().length > 0) {
    meta.alias = patch.alias.trim()
  }
  if (patch.emoji !== undefined) meta.emoji = patch.emoji
  if (patch.volume !== undefined) meta.volume = clampSoundVolume(patch.volume)
  if (patch.imagePath !== undefined) {
    if (patch.imagePath === null) deleteImageFile(meta)
    meta.imagePath = patch.imagePath
  }
  setSounds(store.sounds)
  return toInfo(meta)
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp']

/** Copy a picked image into dataRoot/images and attach it to the sound. */
export async function setSoundImage(id: string, sourcePath: string): Promise<SoundInfo | null> {
  const store = getStore()
  const meta = store.sounds.find((s) => s.id === id)
  if (!meta) return null
  const ext = path.extname(sourcePath).toLowerCase()
  if (!IMAGE_EXTENSIONS.includes(ext)) return null
  deleteImageFile(meta)
  const fileName = `${id}${ext}`
  await fsp.copyFile(sourcePath, path.join(getImagesDir(), fileName))
  meta.imagePath = `images/${fileName}`
  setSounds(store.sounds)
  return toInfo(meta)
}

/** Read a sound's key image for display via blob URL (file:// stays blocked). */
export async function readSoundImage(id: string): Promise<ArrayBuffer | null> {
  const meta = getStore().sounds.find((s) => s.id === id)
  if (!meta?.imagePath) return null
  try {
    const buf = await fsp.readFile(path.join(getDataRoot(), meta.imagePath))
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  } catch {
    return null
  }
}
