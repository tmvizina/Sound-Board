import type { BrowserWindow } from 'electron'
import type { UiohookKeyboardEvent } from 'uiohook-napi'
import { acquireHook, getHookError, postKey, releaseHook, tapKey } from './uiohook'
import {
  KEYCODES,
  MODIFIER_KEYCODES,
  formatCombo,
  isTypingKey,
  makeCombo,
  type KeyCombo
} from '../shared/keys'
import {
  TRANSMIT_CHANNEL_IDS,
  TRANSMIT_CHANNEL_LABELS,
  defaultTransmitConfig,
  defaultTransmitState,
  normalizeTransmitConfig,
  type TransmitChannelId,
  type TransmitConfig,
  type TransmitState
} from '../shared/types'

/**
 * Push-to-talk latching (§PTT).
 *
 * The problem: voice chat in a game and in Discord both want a key HELD for
 * the whole time you transmit. Playing a track down local chat means holding
 * that key for minutes. So the app holds it instead — one tap of a toggle
 * key (Caps Lock, tilde, anything) latches the channel's PTT key down; the
 * next tap releases it.
 *
 * Mechanics and their sharp edges:
 * - Toggle keys are OBSERVED through the shared hook, never consumed, so the
 *   key still does whatever it normally does in the focused app. Caps Lock
 *   is the exception worth undoing — see restoreCapsLock below.
 * - The PTT key is POSTED (synthesised) — a real key-down that stays down.
 *   Anything that reads the keyboard at OS level (Discord, most games) sees
 *   a held key; software that reads raw HID or refuses injected input will
 *   not. That's a property of the target app, not something this can fix.
 * - Every latch is releasable from the UI, and every exit path (quit,
 *   renderer crash, config change, disable) releases: a key left stuck down
 *   is the one failure mode that really hurts.
 */

/** Modifier keycodes posted alongside a combo's main key, in press order. */
const MODIFIER_ORDER = ['ctrl', 'shift', 'alt'] as const
const MODIFIER_KEYCODE: Record<(typeof MODIFIER_ORDER)[number], number> = {
  ctrl: KEYCODES.Ctrl,
  shift: KEYCODES.Shift,
  alt: KEYCODES.Alt
}

const HOOK_CONSUMER_ID = 'transmit'
/** A capture that nothing ever presses must not listen forever. */
const CAPTURE_TIMEOUT_MS = 10_000

export interface TransmitNotice {
  kind: 'info' | 'warn' | 'error'
  message: string
}

let targetWindow: BrowserWindow | null = null
let config: TransmitConfig = defaultTransmitConfig()
let suspended = false

const latched: Record<TransmitChannelId, boolean> = { local: false, discord: false }
const latchedSince: Record<TransmitChannelId, number | null> = { local: null, discord: null }
const autoReleaseTimers: Record<TransmitChannelId, NodeJS.Timeout | null> = {
  local: null,
  discord: null
}
/** Toggle keycodes physically held, so autorepeat can't flap the latch. */
const heldToggleCodes = new Set<number>()

let capture: {
  resolve: (combo: KeyCombo | null) => void
  timer: NodeJS.Timeout
} | null = null

export function initTransmit(win: BrowserWindow): void {
  targetWindow = win
}

// ------------------------------------------------------------------ state

export function getTransmitState(): TransmitState {
  const error = getHookError()
  const state: TransmitState = defaultTransmitState()
  state.available = error === null
  state.error = error
  for (const id of TRANSMIT_CHANNEL_IDS) {
    state.channels[id] = { latched: latched[id], since: latchedSince[id] }
  }
  return state
}

function emitState(): void {
  if (targetWindow && !targetWindow.isDestroyed()) {
    targetWindow.webContents.send('transmit:state', getTransmitState())
  }
}

function notify(notice: TransmitNotice): void {
  if (targetWindow && !targetWindow.isDestroyed()) {
    targetWindow.webContents.send('transmit:notice', notice)
  }
}

// ------------------------------------------------------------ key posting

/** Press (or release) a combo: modifiers first on the way down, last on the way up. */
function postCombo(combo: KeyCombo, direction: 'down' | 'up'): boolean {
  const mods = MODIFIER_ORDER.filter((m) => combo[m])
  let ok = true
  if (direction === 'down') {
    for (const mod of mods) ok = postKey(MODIFIER_KEYCODE[mod], 'down') && ok
    ok = postKey(combo.keycode, 'down') && ok
  } else {
    ok = postKey(combo.keycode, 'up') && ok
    for (const mod of [...mods].reverse()) ok = postKey(MODIFIER_KEYCODE[mod], 'up') && ok
  }
  return ok
}

// --------------------------------------------------------------- latching

function clearAutoRelease(id: TransmitChannelId): void {
  const timer = autoReleaseTimers[id]
  if (timer) clearTimeout(timer)
  autoReleaseTimers[id] = null
}

function armAutoRelease(id: TransmitChannelId): void {
  clearAutoRelease(id)
  const seconds = config.channels[id].autoReleaseSeconds
  if (seconds <= 0) return
  autoReleaseTimers[id] = setTimeout(() => {
    autoReleaseTimers[id] = null
    if (!latched[id]) return
    setLatched(id, false)
    notify({
      kind: 'warn',
      message: `${TRANSMIT_CHANNEL_LABELS[id]} transmit released automatically after ${seconds}s.`
    })
  }, seconds * 1000)
}

/**
 * The combo actually pressed down per channel. Tracked separately from the
 * config so a rebind mid-hold still releases the key that is really down.
 */
const heldCombos: Record<TransmitChannelId, KeyCombo | null> = { local: null, discord: null }

/**
 * Latch a channel on or off. Returns the resulting latch state, which can
 * differ from what was asked (no PTT key bound, channel disabled, no hook).
 */
export function setLatched(id: TransmitChannelId, on: boolean): TransmitState {
  const channel = config.channels[id]

  if (on) {
    if (latched[id]) return getTransmitState()
    if (!channel.enabled) {
      notify({
        kind: 'warn',
        message: `${TRANSMIT_CHANNEL_LABELS[id]} transmit is turned off.`
      })
      return getTransmitState()
    }
    if (!channel.pttKey) {
      notify({
        kind: 'warn',
        message: `${TRANSMIT_CHANNEL_LABELS[id]} has no push-to-talk key set.`
      })
      return getTransmitState()
    }
    // Never key two channels open at once when the user asked for exclusive.
    if (config.exclusive) {
      for (const other of TRANSMIT_CHANNEL_IDS) {
        if (other !== id && latched[other]) setLatched(other, false)
      }
    }
    if (!postCombo(channel.pttKey, 'down')) {
      notify({
        kind: 'error',
        message: `Could not hold ${formatCombo(channel.pttKey)} — key injection failed.`
      })
      return getTransmitState()
    }
    latched[id] = true
    latchedSince[id] = Date.now()
    heldCombos[id] = channel.pttKey
    armAutoRelease(id)
    // Console marker consumed by scripts/test-transmit.ps1.
    console.log(`TRANSMIT_LATCH ${id} on ${formatCombo(channel.pttKey)}`)
  } else {
    if (!latched[id]) return getTransmitState()
    clearAutoRelease(id)
    latched[id] = false
    latchedSince[id] = null
    // Release whatever is actually held, even if the config changed under us.
    const held = heldCombos[id]
    heldCombos[id] = null
    if (held) postCombo(held, 'up')
    console.log(`TRANSMIT_LATCH ${id} off`)
  }

  emitState()
  return getTransmitState()
}

export function toggleLatch(id: TransmitChannelId): TransmitState {
  return setLatched(id, !latched[id])
}

export function releaseAllLatches(): void {
  for (const id of TRANSMIT_CHANNEL_IDS) setLatched(id, false)
}

// ------------------------------------------------------------- key events

function comboMatches(combo: KeyCombo, e: UiohookKeyboardEvent): boolean {
  return (
    combo.keycode === e.keycode &&
    combo.ctrl === e.ctrlKey &&
    combo.shift === e.shiftKey &&
    combo.alt === e.altKey
  )
}

function onKeyDown(e: UiohookKeyboardEvent): void {
  if (capture) {
    finishCapture(e)
    return
  }

  const repeat = heldToggleCodes.has(e.keycode)
  heldToggleCodes.add(e.keycode)
  if (repeat) return

  for (const id of TRANSMIT_CHANNEL_IDS) {
    const channel = config.channels[id]
    if (!channel.enabled || !channel.toggleKey) continue
    if (!comboMatches(channel.toggleKey, e)) continue
    // Typing suppression (spec §5): a toggle key that types characters must
    // not fire while a text field in this app has focus. Keys that type
    // nothing (Caps Lock, F-keys) stay live so a latch is always releasable.
    if (suspended && isTypingKey(e.keycode)) continue
    if (config.restoreCapsLock && e.keycode === KEYCODES.CapsLock) {
      // Windows flips caps state on the press we just saw; tap it back so
      // latching doesn't leave the user typing in capitals. The tap is
      // suppressed as our own echo, so it can't re-enter this handler.
      tapKey(KEYCODES.CapsLock)
    }
    toggleLatch(id)
  }
}

function onKeyUp(e: UiohookKeyboardEvent): void {
  heldToggleCodes.delete(e.keycode)
}

// ---------------------------------------------------------- key capturing

function finishCapture(e: UiohookKeyboardEvent): void {
  const pending = capture
  if (!pending) return
  // Escape cancels; bare modifiers are held down to build a combo, not the
  // combo itself, so they never end a capture.
  if (e.keycode === KEYCODES.Escape) {
    capture = null
    clearTimeout(pending.timer)
    pending.resolve(null)
    syncHook()
    return
  }
  // Ctrl/Shift/Alt are pressed to BUILD a combo; they arrive as their own
  // keydowns first and must not be mistaken for the key being bound.
  if (MODIFIER_KEYCODES.has(e.keycode)) return
  const combo = makeCombo(e.keycode, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey })
  if (combo.keycode === KEYCODES.CapsLock && config.restoreCapsLock) tapKey(KEYCODES.CapsLock)
  capture = null
  clearTimeout(pending.timer)
  pending.resolve(combo)
  // The capture may have been the only reason the hook was running.
  syncHook()
}

/** Resolve with the next key pressed anywhere, or null on Escape/timeout. */
export function captureKey(): Promise<KeyCombo | null> {
  cancelCapture()
  if (!syncHook(true)) return Promise.resolve(null)
  return new Promise<KeyCombo | null>((resolve) => {
    capture = {
      resolve,
      timer: setTimeout(() => {
        capture = null
        resolve(null)
        syncHook()
      }, CAPTURE_TIMEOUT_MS)
    }
  })
}

export function cancelCapture(): void {
  const pending = capture
  if (!pending) return
  capture = null
  clearTimeout(pending.timer)
  pending.resolve(null)
  syncHook()
}

// ----------------------------------------------------------------- config

/** Does anything still need the listener running? */
function needsHook(): boolean {
  if (capture) return true
  return TRANSMIT_CHANNEL_IDS.some((id) => {
    const channel = config.channels[id]
    return channel.enabled && channel.toggleKey !== null
  })
}

/** Acquire or drop the shared hook to match what's configured. */
function syncHook(force = false): boolean {
  if (force || needsHook()) {
    return acquireHook({ id: HOOK_CONSUMER_ID, onKeyDown, onKeyUp })
  }
  releaseHook(HOOK_CONSUMER_ID)
  heldToggleCodes.clear()
  return true
}

/**
 * Replace the configuration. Any channel whose key or enablement changed is
 * released first — silently swapping the held key would strand the old one
 * in the down state.
 */
export function setTransmitConfig(raw: unknown): TransmitState {
  const next = normalizeTransmitConfig(raw)
  for (const id of TRANSMIT_CHANNEL_IDS) {
    if (!latched[id]) continue
    const before = config.channels[id]
    const after = next.channels[id]
    const keyChanged = JSON.stringify(before.pttKey) !== JSON.stringify(after.pttKey)
    if (!after.enabled || keyChanged) setLatched(id, false)
  }
  config = next
  for (const id of TRANSMIT_CHANNEL_IDS) {
    // Re-arm timers against the new durations for anything still latched.
    if (latched[id]) armAutoRelease(id)
  }
  syncHook()
  emitState()
  return getTransmitState()
}

export function getTransmitConfig(): TransmitConfig {
  return config
}

/** Mirror of hotkeys' typing suppression (spec §5). */
export function setTransmitSuspended(value: boolean): void {
  suspended = value
}

/** Release every held key and let go of the hook (quit, renderer crash). */
export function shutdownTransmit(): void {
  cancelCapture()
  releaseAllLatches()
  releaseHook(HOOK_CONSUMER_ID)
  heldToggleCodes.clear()
}
