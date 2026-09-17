/**
 * Shared types and helpers used by main, preload and renderer.
 * This module must stay dependency-free (no Node, no DOM, no Electron imports)
 * so it can be bundled into every process.
 */

import { KEYCODES, makeCombo, normalizeCombo, type KeyCombo } from './keys'

export type { KeyCombo }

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
  transmit: TransmitConfig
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
  /**
   * Binding keys that will fire: non-Shift layers via registered
   * accelerators, Shift layers via the low-level numpad listener.
   */
  registered: string[]
  /**
   * Binding keys that can't fire — another application owns the combo, or
   * (Shift layers) the keyboard listener failed to start.
   */
  unavailable: string[]
  /** Whether the reserved Stop All combo (Ctrl+Alt+num0) registered. */
  stopAllRegistered: boolean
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
    settings: { ...DEFAULT_SETTINGS },
    transmit: defaultTransmitConfig()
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

// --------------------------------------------------------------- transmit
//
// Push-to-talk latching (§PTT): games and Discord want a key HELD for as
// long as you transmit. Playing a three-minute track means holding that key
// for three minutes, so the app does it instead — one tap of a toggle key
// latches the channel's key down until you tap again.

/** The two independent transmit channels: the game's local chat, and Discord. */
export const TRANSMIT_CHANNEL_IDS = ['local', 'discord'] as const
export type TransmitChannelId = (typeof TRANSMIT_CHANNEL_IDS)[number]

export const TRANSMIT_CHANNEL_LABELS: Record<TransmitChannelId, string> = {
  local: 'Local chat',
  discord: 'Discord'
}

export interface TransmitChannelConfig {
  enabled: boolean
  /** Key you tap to latch/unlatch this channel. Observed, never consumed. */
  toggleKey: KeyCombo | null
  /** Key the app holds down while the channel is latched (the app's PTT key). */
  pttKey: KeyCombo | null
  /** Safety net: drop the latch after N seconds. 0 disables the timer. */
  autoReleaseSeconds: number
}

export interface TransmitConfig {
  channels: Record<TransmitChannelId, TransmitChannelConfig>
  /** Latching one channel releases the other (never transmit to both). */
  exclusive: boolean
  /**
   * Caps Lock toggles the OS caps state on every press. When it's used as a
   * toggle key, tap it back so latching doesn't leave you TYPING LIKE THIS.
   */
  restoreCapsLock: boolean
}

export interface TransmitChannelState {
  latched: boolean
  /** Epoch ms the current hold started, for the UI's elapsed timer. */
  since: number | null
}

export interface TransmitState {
  /** False when the low-level key listener can't run — latching is dead. */
  available: boolean
  error: string | null
  channels: Record<TransmitChannelId, TransmitChannelState>
}

export const MAX_AUTO_RELEASE_SECONDS = 3600

export function clampAutoRelease(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(MAX_AUTO_RELEASE_SECONDS, Math.round(value))
}

/**
 * Defaults are pre-filled but DISABLED: an update that silently started
 * holding a key down the first time someone hit Caps Lock would be a nasty
 * surprise mid-match. Both channels are one checkbox away from live.
 */
export function defaultTransmitConfig(): TransmitConfig {
  return {
    channels: {
      local: {
        enabled: false,
        toggleKey: makeCombo(KEYCODES.CapsLock),
        pttKey: makeCombo(KEYCODES.Backquote),
        autoReleaseSeconds: 0
      },
      discord: {
        enabled: false,
        toggleKey: null,
        pttKey: null,
        autoReleaseSeconds: 0
      }
    },
    exclusive: false,
    restoreCapsLock: true
  }
}

export function defaultTransmitState(): TransmitState {
  return {
    available: true,
    error: null,
    channels: {
      local: { latched: false, since: null },
      discord: { latched: false, since: null }
    }
  }
}

/** Coerce a persisted/IPC-supplied transmit config into a valid shape. */
export function normalizeTransmitConfig(raw: unknown): TransmitConfig {
  const config = defaultTransmitConfig()
  if (typeof raw !== 'object' || raw === null) return config
  const data = raw as Partial<TransmitConfig>

  config.exclusive = data.exclusive === true
  config.restoreCapsLock = data.restoreCapsLock !== false

  const channels = data.channels
  if (typeof channels === 'object' && channels !== null) {
    for (const id of TRANSMIT_CHANNEL_IDS) {
      const channel = (channels as Record<string, unknown>)[id]
      if (typeof channel !== 'object' || channel === null) continue
      const c = channel as Partial<TransmitChannelConfig>
      config.channels[id] = {
        enabled: c.enabled === true,
        toggleKey: normalizeCombo(c.toggleKey),
        pttKey: normalizeCombo(c.pttKey),
        autoReleaseSeconds: clampAutoRelease(c.autoReleaseSeconds)
      }
    }
  }

  return config
}
