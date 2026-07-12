import { globalShortcut, type BrowserWindow } from 'electron'
import { createRequire } from 'node:module'
import type { UiohookKeyboardEvent } from 'uiohook-napi'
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
 * - Shift layers don't use RegisterHotKey at all — see KP_NAV_TO_PAD below.
 */

const nativeRequire = createRequire(__filename)

/** Reserved: numpad 0 is a utility key, never an assignable sound key. */
const STOP_ALL_ACCELERATOR = 'Ctrl+Alt+num0'

let targetWindow: BrowserWindow | null = null
let requestedBindingKeys: string[] = []
let requestedKeySet = new Set<string>()
let suspended = false
let lastResult: HotkeyRegistrationResult = {
  registered: [],
  unavailable: [],
  stopAllRegistered: false
}

/**
 * Shift layers can't use RegisterHotKey. With NumLock on, Windows converts a
 * Shift+numpad press into the key's NAVIGATION code and fake-releases Shift
 * around it (Shift+Num7 arrives as a bare Home), so a "Shift+num7"
 * accelerator never matches — and registering bare "Home"/"Up"/… as
 * stand-ins swallows the real navigation keys for every app, because the two
 * are identical at the virtual-key level. The scancode still tells them
 * apart: numpad keys are non-extended, dedicated nav/arrow keys are
 * extended, and the uiohook keyboard listener exposes that distinction as
 * separate keycodes (numpad variants below vs 0xE0xx for the real keys).
 *
 * So Shift layers are resolved here by a low-level listener instead: a
 * numpad-origin navigation keycode (NumLock on) means Shift is physically
 * held, and Ctrl/Alt arrive unmangled on the event, which picks the layer.
 * Unlike RegisterHotKey combos these presses are OBSERVED, not consumed —
 * the focused app still receives the navigation keystroke.
 */
const KP_NAV_TO_PAD: Record<number, NumpadKey> = {
  0xee4f: 1, // NumpadEnd
  0xee50: 2, // NumpadArrowDown
  0xee51: 3, // NumpadPageDown
  0xee4b: 4, // NumpadArrowLeft
  0xe04c: 5, // Clear — VK_CLEAR only ever comes from numpad 5
  0xee4d: 6, // NumpadArrowRight
  0xee47: 7, // NumpadHome
  0xee48: 8, // NumpadArrowUp
  0xee49: 9 // NumpadPageUp
}

/**
 * The digit keycodes of the same physical keys (NumLock on, no Shift). A
 * held numpad key's autorepeat switches between the two families when Shift
 * changes mid-hold, so a press that started as 0xEE47 can END as a 0x47
 * release — held-state must be tracked per pad and cleared by either form.
 */
const KP_DIGIT_TO_PAD: Record<number, NumpadKey> = {
  0x4f: 1,
  0x50: 2,
  0x51: 3,
  0x4b: 4,
  0x4c: 5,
  0x4d: 6,
  0x47: 7,
  0x48: 8,
  0x49: 9
}

type UiohookModule = typeof import('uiohook-napi')

let hookState: 'idle' | 'running' | 'failed' = 'idle'
let hookInstance: UiohookModule['uIOhook'] | null = null
let hookHandlersAttached = false
/** Pads currently held, to fire once per press (autorepeat sends keydowns only). */
const heldPads = new Set<NumpadKey>()

function onHookKeyDown(e: UiohookKeyboardEvent): void {
  const pad = KP_NAV_TO_PAD[e.keycode]
  if (!pad) return
  const repeat = heldPads.has(pad)
  heldPads.add(pad)
  // Once per physical press; respect typing suppression like RegisterHotKey
  // combos do; stay away from Win-key chords (window management).
  if (repeat || suspended || e.metaKey) return
  const layer = `${e.ctrlKey ? 'ctrl+' : ''}shift${e.altKey ? '+alt' : ''}`
  const bindingKey = `${layer}+numpad${pad}`
  if (requestedKeySet.has(bindingKey)) send(bindingKey)
}

function onHookKeyUp(e: UiohookKeyboardEvent): void {
  const pad = KP_NAV_TO_PAD[e.keycode] ?? KP_DIGIT_TO_PAD[e.keycode]
  if (pad) heldPads.delete(pad)
}

/** Start the listener (once). False when the native module can't load/start. */
function ensureShiftHook(): boolean {
  if (hookState === 'running') return true
  if (hookState === 'failed') return false
  try {
    // Lazy require: a missing/broken native module must degrade to "Shift
    // layers unavailable", never block app startup.
    const { uIOhook } = nativeRequire('uiohook-napi') as UiohookModule
    if (!hookHandlersAttached) {
      uIOhook.on('keydown', onHookKeyDown)
      uIOhook.on('keyup', onHookKeyUp)
      hookHandlersAttached = true
    }
    uIOhook.start()
    hookInstance = uIOhook
    hookState = 'running'
    return true
  } catch (err) {
    hookState = 'failed'
    console.error('[hotkeys] Shift-layer key listener failed — Shift layers disabled:', err)
    return false
  }
}

function stopShiftHook(): void {
  if (hookState !== 'running') return
  try {
    hookInstance?.stop()
  } catch (err) {
    console.error('[hotkeys] failed to stop key listener:', err)
  }
  hookState = 'idle'
  heldPads.clear()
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
    stopAllRegistered: false
  }
  if (suspended) {
    lastResult = result
    return result
  }

  for (const key of requestedBindingKeys) {
    const parsed = parseBindingKey(key)
    if (!parsed) {
      result.unavailable.push(key)
      continue
    }
    // Shift layers are resolved by the low-level listener (KP_NAV_TO_PAD):
    // RegisterHotKey never sees those presses, so there is nothing to
    // register — availability is just "is the listener running".
    if (parsed.layer.includes('shift')) {
      ;(ensureShiftHook() ? result.registered : result.unavailable).push(key)
      continue
    }
    const accelerator = toAccelerator(key)
    const ok = accelerator !== null && tryRegister(accelerator, key)
    ;(ok ? result.registered : result.unavailable).push(key)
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
      `shiftHook=${hookState} stopAll=${result.stopAllRegistered}`
  )

  lastResult = result
  return result
}

/** Replace the set of bound combos (called whenever bindings change). */
export function registerBindings(bindingKeys: string[]): HotkeyRegistrationResult {
  requestedBindingKeys = [...new Set(bindingKeys)]
  requestedKeySet = new Set(requestedBindingKeys)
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
  stopShiftHook()
}
