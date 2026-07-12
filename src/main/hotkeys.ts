import { globalShortcut, type BrowserWindow } from 'electron'
import {
  type HotkeyRegistrationResult,
  STOP_ALL_BINDING,
  parseBindingKey
} from '../shared/types'

/**
 * Global hotkey management (spec §5).
 *
 * Electron globalShortcut caveats (Windows):
 * - Numpad accelerators are num1–num9 and require NumLock to be ON; with
 *   NumLock off the keys emit Home/End/arrow codes that never match.
 * - While registered, a combo is consumed system-wide and will not reach
 *   other applications.
 * - register() returns false when another app already owns the combo; those
 *   bindings are surfaced to the UI as "hotkey unavailable", never silently
 *   dropped.
 * - Shortcuts fire even when this app's own text fields are focused, so the
 *   renderer suspends registration while an input has focus (suspend/resume).
 */

/** Reserved: numpad 0 is a utility key, never an assignable sound key. */
const STOP_ALL_ACCELERATOR = 'Ctrl+Alt+num0'

let targetWindow: BrowserWindow | null = null
let requestedBindingKeys: string[] = []
let suspended = false
let lastResult: HotkeyRegistrationResult = {
  registered: [],
  unavailable: [],
  stopAllRegistered: false
}

export function initHotkeys(win: BrowserWindow): void {
  targetWindow = win
}

/** "ctrl+shift+numpad4" → "Ctrl+Shift+num4" */
function toAccelerator(bindingKey: string): string | null {
  const parsed = parseBindingKey(bindingKey)
  if (!parsed) return null
  const mods = parsed.layer === 'none' ? [] : parsed.layer.split('+')
  const parts = mods.map((m) => m.charAt(0).toUpperCase() + m.slice(1))
  parts.push(`num${parsed.pad}`)
  return parts.join('+')
}

function send(bindingKey: string): void {
  // Console marker consumed by automated tests; invisible in normal launches.
  console.log(`HOTKEY_FIRED ${bindingKey}`)
  if (targetWindow && !targetWindow.isDestroyed()) {
    targetWindow.webContents.send('hotkey:triggered', bindingKey)
  }
}

function applyRegistrations(): HotkeyRegistrationResult {
  globalShortcut.unregisterAll()
  const result: HotkeyRegistrationResult = {
    registered: [],
    unavailable: [],
    stopAllRegistered: false
  }
  if (suspended) {
    lastResult = result
    return result
  }

  for (const key of requestedBindingKeys) {
    const accelerator = toAccelerator(key)
    if (!accelerator) {
      result.unavailable.push(key)
      continue
    }
    let ok = false
    try {
      ok = globalShortcut.register(accelerator, () => send(key))
    } catch (err) {
      console.error(`[hotkeys] register(${accelerator}) threw:`, err)
    }
    ;(ok ? result.registered : result.unavailable).push(key)
  }

  try {
    result.stopAllRegistered = globalShortcut.register(STOP_ALL_ACCELERATOR, () =>
      send(STOP_ALL_BINDING)
    )
  } catch (err) {
    console.error('[hotkeys] failed to register Stop All:', err)
  }

  lastResult = result
  return result
}

/** Replace the set of bound combos (called whenever bindings change). */
export function registerBindings(bindingKeys: string[]): HotkeyRegistrationResult {
  requestedBindingKeys = [...new Set(bindingKeys)]
  return applyRegistrations()
}

/**
 * Typing suppression: the renderer calls this when one of its text fields
 * gains focus so global shortcuts stop swallowing keystrokes.
 */
export function suspendHotkeys(): void {
  suspended = true
  globalShortcut.unregisterAll()
}

export function resumeHotkeys(): HotkeyRegistrationResult {
  suspended = false
  return applyRegistrations()
}

export function getLastResult(): HotkeyRegistrationResult {
  return lastResult
}

/** Unregister everything (called on app quit). */
export function releaseHotkeys(): void {
  globalShortcut.unregisterAll()
}
