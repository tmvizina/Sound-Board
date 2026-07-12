/**
 * Shared types and helpers used by main, preload and renderer.
 * This module must stay dependency-free (no Node, no DOM, no Electron imports)
 * so it can be bundled into every process.
 */

export interface SoundMeta {
  id: string
  fileName: string
  alias: string
  emoji: string | null
  imagePath: string | null
  relativePath: string
  /** Per-sound playback gain, 0–2 (0%–200%). 1 = unity. */
  volume: number
}

export const MAX_SOUND_VOLUME = 2

/** Coerce a persisted/patched per-sound volume into the valid 0–2 range. */
export function clampSoundVolume(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_SOUND_VOLUME, Math.max(0, value))
    : 1
}

/** A sound as reported by a scan: persisted metadata plus its on-disk state. */
export interface SoundInfo extends SoundMeta {
  missing: boolean
}

export interface Settings {
  /** 'default' means the system default device; otherwise a MediaDeviceInfo.deviceId. */
  selectedInputDeviceId: string
  selectedOutputDeviceId: string
  microphoneGain: number
  soundboardVolume: number
  masterVolume: number
  microphoneMuted: boolean
  localMonitorEnabled: boolean
}

/** Canonical binding key ("numpad1", "ctrl+shift+numpad9") → sound id. */
export type Bindings = Record<string, string>

export interface StoreData {
  schemaVersion: 1
  sounds: SoundMeta[]
  bindings: Bindings
  settings: Settings
}

export interface ImportRejection {
  path: string
  reason: string
}

export interface ImportedSound {
  path: string
  sound: SoundInfo
}

export interface ImportResult {
  imported: ImportedSound[]
  rejected: ImportRejection[]
}

export interface HotkeyRegistrationResult {
  /** Binding keys whose accelerators registered successfully. */
  registered: string[]
  /** Binding keys another application already owns (globalShortcut.register returned false). */
  unavailable: string[]
  /** Whether the reserved Stop All combo (Ctrl+Alt+num0) registered. */
  stopAllRegistered: boolean
  /**
   * Navigation-key accelerators registered as stand-ins for Shift-layer
   * bindings (Windows delivers NumLock-on Shift+numpad presses as navigation
   * keys with Shift stripped). These keys are consumed system-wide while
   * registered, so the UI tells the user which ones are captured.
   */
  shiftNavCaptures: string[]
}

/** Sent by main over 'hotkey:triggered' when the reserved Stop All combo fires. */
export const STOP_ALL_BINDING = 'stop-all'

/**
 * Modifier layers, each in canonical form: modifiers in the fixed order
 * ctrl → shift → alt (spec §8). 8 layers × 9 keys = 72 bindings.
 */
export const LAYERS = [
  'none',
  'ctrl',
  'alt',
  'shift',
  'ctrl+shift',
  'ctrl+alt',
  'shift+alt',
  'ctrl+shift+alt'
] as const

export type Layer = (typeof LAYERS)[number]

export const NUMPAD_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const
export type NumpadKey = (typeof NUMPAD_KEYS)[number]

/** Canonical, lowercase binding key: "numpad4", "ctrl+shift+numpad4", … */
export function makeBindingKey(layer: Layer, pad: NumpadKey): string {
  return layer === 'none' ? `numpad${pad}` : `${layer}+numpad${pad}`
}

export function parseBindingKey(key: string): { layer: Layer; pad: NumpadKey } | null {
  const match = /^(?:(ctrl)\+)?(?:(shift)\+)?(?:(alt)\+)?numpad([1-9])$/.exec(key)
  if (!match) return null
  const mods = [match[1], match[2], match[3]].filter(Boolean)
  const layer = (mods.length === 0 ? 'none' : mods.join('+')) as Layer
  if (!(LAYERS as readonly string[]).includes(layer)) return null
  return { layer, pad: Number(match[4]) as NumpadKey }
}

export const DEFAULT_SETTINGS: Settings = {
  selectedInputDeviceId: 'default',
  selectedOutputDeviceId: 'default',
  microphoneGain: 1.0,
  soundboardVolume: 1.0,
  masterVolume: 1.0,
  microphoneMuted: false,
  localMonitorEnabled: false
}

export function defaultStore(): StoreData {
  return {
    schemaVersion: 1,
    sounds: [],
    bindings: {},
    settings: { ...DEFAULT_SETTINGS }
  }
}

export const SOUND_EXTENSIONS = ['.mp3', '.wav'] as const

export function hasSupportedExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase()
  return SOUND_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

/**
 * Heuristic from spec §3.8: does this output device label look like a virtual
 * audio cable (safe to route into) rather than real speakers (feedback risk)?
 */
export function looksLikeVirtualCable(label: string): boolean {
  return /cable|vb-audio|voicemeeter|virtual|voicemod|blackhole/i.test(label)
}
