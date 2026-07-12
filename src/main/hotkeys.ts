import { globalShortcut, type BrowserWindow } from 'electron'
import {
  type HotkeyRegistrationResult,
  type NumpadKey,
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
 * - Shift+numpad is special (see NAV_EQUIVALENT below): Windows strips the
 *   Shift and delivers the key's navigation code, so Shift-layer bindings
 *   additionally register a navigation-key stand-in that maps back to the
 *   same binding.
 */

/** Reserved: numpad 0 is a utility key, never an assignable sound key. */
const STOP_ALL_ACCELERATOR = 'Ctrl+Alt+num0'

let targetWindow: BrowserWindow | null = null
let requestedBindingKeys: string[] = []
let suspended = false
let lastResult: HotkeyRegistrationResult = {
  registered: [],
  unavailable: [],
  stopAllRegistered: false,
  shiftNavCaptures: []
}

/**
 * Navigation equivalents of the numpad digits. Windows legacy behavior: with
 * NumLock ON, holding Shift fake-releases Shift for the keypress and delivers
 * the navigation code instead of the digit — so a "Shift+num7" accelerator
 * can never fire from the keyboard; the OS actually sends a bare Home (or
 * Ctrl+Home when Ctrl is also held, etc.). num5's navigation code (VK_CLEAR)
 * has no Electron accelerator name, so Shift-layer num5 has no stand-in.
 */
const NAV_EQUIVALENT: Record<NumpadKey, string | null> = {
  1: 'End',
  2: 'Down',
  3: 'PageDown',
  4: 'Left',
  5: null,
  6: 'Right',
  7: 'Home',
  8: 'Up',
  9: 'PageUp'
}

/**
 * Stand-in accelerator for a Shift-layer binding, with Shift stripped the
 * way Windows strips it: "ctrl+shift+numpad7" → "Ctrl+Home", "shift+numpad8"
 * → "Up". Null for non-Shift layers and for num5.
 */
function toShiftNavAccelerator(bindingKey: string): string | null {
  const parsed = parseBindingKey(bindingKey)
  if (!parsed || parsed.layer === 'none') return null
  const mods = parsed.layer.split('+')
  if (!mods.includes('shift')) return null
  const nav = NAV_EQUIVALENT[parsed.pad]
  if (!nav) return null
  const parts = mods.filter((m) => m !== 'shift').map((m) => m.charAt(0).toUpperCase() + m.slice(1))
  parts.push(nav)
  return parts.join('+')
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

function tryRegister(accelerator: string, bindingKey: string): boolean {
  try {
    return globalShortcut.register(accelerator, () => send(bindingKey))
  } catch (err) {
    console.error(`[hotkeys] register(${accelerator}) threw:`, err)
    return false
  }
}

function applyRegistrations(): HotkeyRegistrationResult {
  globalShortcut.unregisterAll()
  const result: HotkeyRegistrationResult = {
    registered: [],
    unavailable: [],
    stopAllRegistered: false,
    shiftNavCaptures: []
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
    const primaryOk = tryRegister(accelerator, key)
    // Shift-layer bindings only ever fire through their navigation stand-in
    // on real keyboards, so when one exists it decides availability; the
    // num* form stays registered as a bonus for remapped/exotic setups.
    const navAlias = toShiftNavAccelerator(key)
    const navOk = navAlias !== null && tryRegister(navAlias, key)
    if (navOk) result.shiftNavCaptures.push(navAlias!)
    const effective = navAlias !== null ? navOk : primaryOk
    ;(effective ? result.registered : result.unavailable).push(key)
  }

  try {
    result.stopAllRegistered = globalShortcut.register(STOP_ALL_ACCELERATOR, () =>
      send(STOP_ALL_BINDING)
    )
  } catch (err) {
    console.error('[hotkeys] failed to register Stop All:', err)
  }

  console.log(
    `[hotkeys] registered=[${result.registered.join(' ')}] unavailable=[${result.unavailable.join(' ')}] ` +
      `navCaptures=[${result.shiftNavCaptures.join(' ')}] stopAll=${result.stopAllRegistered}`
  )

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
