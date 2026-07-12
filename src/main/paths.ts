import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

/**
 * Data root resolution (spec §6): a packaged app cannot write inside its
 * install directory (Program Files / asar are read-only without admin), so
 * persistent data lives under userData. The repo's /data folder is used in
 * dev mode only, so imported sounds and settings sit next to the source tree.
 */
export function getDataRoot(): string {
  return app.isPackaged
    ? path.join(app.getPath('userData'), 'data')
    : path.join(app.getAppPath(), 'data')
}

export function getSoundsDir(): string {
  return path.join(getDataRoot(), 'sounds')
}

export function getStorePath(): string {
  return path.join(getDataRoot(), 'soundboard.json')
}

/** Custom key images live next to the sounds, under dataRoot/images. */
export function getImagesDir(): string {
  return path.join(getDataRoot(), 'images')
}

/** Bundled test clip; lives in resources/ which ships inside the asar. */
export function getTestClipPath(): string {
  return path.join(app.getAppPath(), 'resources', 'test-clip.wav')
}

export function ensureDataDirs(): void {
  fs.mkdirSync(getSoundsDir(), { recursive: true })
  fs.mkdirSync(getImagesDir(), { recursive: true })
}
