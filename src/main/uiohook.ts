import { createRequire } from 'node:module'
import type { UiohookKeyboardEvent } from 'uiohook-napi'

/**
 * Shared owner of the low-level keyboard hook (uiohook-napi).
 *
 * Two features need it and neither may fight the other over start/stop:
 * - hotkeys.ts observes Shift-layer numpad presses that RegisterHotKey can
 *   never see (see the KP_NAV_TO_PAD comment there);
 * - transmit.ts observes the push-to-talk toggle keys AND posts synthetic
 *   key events to hold a game / Discord PTT key down.
 *
 * Consumers acquire by id, so a second acquire is idempotent and the hook
 * stops only once the last consumer lets go.
 *
 * Echo suppression: on Windows, events posted with keyToggle come straight
 * back through the same hook. Without it, our own injection would re-enter
 * our handlers (a PTT key that is also a sound binding would machine-gun
 * that sound; a toggle key tapped back would flap the latch).
 *
 * Suppression matches one posted event to one incoming event — same keycode
 * AND same direction — rather than muting the keycode for a window of time.
 * That distinction matters: tapping Caps Lock back while the user still has
 * it physically down means their real key-up arrives milliseconds later, and
 * muting the keycode would eat it, leaving the key stuck "held" forever and
 * killing every second toggle. Unclaimed expectations expire so a platform
 * that doesn't echo at all can't swallow a later real keystroke.
 */

type UiohookModule = typeof import('uiohook-napi')

const nativeRequire = createRequire(__filename)

/** How long an unmatched echo expectation lingers before it's discarded. */
const ECHO_TTL_MS = 250

export interface HookConsumer {
  id: string
  onKeyDown?: (e: UiohookKeyboardEvent) => void
  onKeyUp?: (e: UiohookKeyboardEvent) => void
}

let moduleState: 'idle' | 'loaded' | 'failed' = 'idle'
let hookModule: UiohookModule | null = null
let loadError: string | null = null
let started = false
let handlersAttached = false

const consumers = new Map<string, HookConsumer>()

/** One entry per posted event still waiting for its echo to come back. */
interface PendingEcho {
  keycode: number
  direction: 'down' | 'up'
  expiresAt: number
}
const pendingEchoes: PendingEcho[] = []

/** Claim an incoming event as the echo of something we posted. */
function claimEcho(keycode: number, direction: 'down' | 'up'): boolean {
  const now = Date.now()
  for (let i = pendingEchoes.length - 1; i >= 0; i--) {
    if (pendingEchoes[i].expiresAt <= now) pendingEchoes.splice(i, 1)
  }
  const index = pendingEchoes.findIndex(
    (echo) => echo.keycode === keycode && echo.direction === direction
  )
  if (index === -1) return false
  pendingEchoes.splice(index, 1)
  return true
}

function loadModule(): UiohookModule | null {
  if (moduleState === 'loaded') return hookModule
  if (moduleState === 'failed') return null
  try {
    // Lazy require: a missing or broken native module must degrade to
    // "these features are unavailable", never block app startup.
    hookModule = nativeRequire('uiohook-napi') as UiohookModule
    moduleState = 'loaded'
    return hookModule
  } catch (err) {
    moduleState = 'failed'
    loadError = err instanceof Error ? err.message : String(err)
    console.error('[uiohook] native key module failed to load:', err)
    return null
  }
}

function dispatch(kind: 'down' | 'up', e: UiohookKeyboardEvent): void {
  if (claimEcho(e.keycode, kind)) return
  // Snapshot: a handler may acquire/release during dispatch.
  for (const consumer of [...consumers.values()]) {
    try {
      if (kind === 'down') consumer.onKeyDown?.(e)
      else consumer.onKeyUp?.(e)
    } catch (err) {
      console.error(`[uiohook] consumer "${consumer.id}" threw on key${kind}:`, err)
    }
  }
}

function ensureStarted(): boolean {
  if (started) return true
  const mod = loadModule()
  if (!mod) return false
  try {
    if (!handlersAttached) {
      mod.uIOhook.on('keydown', (e) => dispatch('down', e))
      mod.uIOhook.on('keyup', (e) => dispatch('up', e))
      handlersAttached = true
    }
    mod.uIOhook.start()
    started = true
    return true
  } catch (err) {
    moduleState = 'failed'
    loadError = err instanceof Error ? err.message : String(err)
    console.error('[uiohook] key listener failed to start:', err)
    return false
  }
}

/** Register a consumer and start the hook. False when it can't run at all. */
export function acquireHook(consumer: HookConsumer): boolean {
  consumers.set(consumer.id, consumer)
  const ok = ensureStarted()
  if (!ok) consumers.delete(consumer.id)
  return ok
}

/** Drop a consumer; the hook stops once nobody is listening. */
export function releaseHook(id: string): void {
  if (!consumers.delete(id)) return
  if (consumers.size === 0) stopHook()
}

export function stopHook(): void {
  if (!started) return
  try {
    hookModule?.uIOhook.stop()
  } catch (err) {
    console.error('[uiohook] failed to stop key listener:', err)
  }
  started = false
}

/** Tear everything down (app quit). */
export function shutdownHook(): void {
  consumers.clear()
  stopHook()
  pendingEchoes.length = 0
}

export function isHookRunning(): boolean {
  return started
}

/** Can the hook run here? Reports the load/start failure when it can't. */
export function getHookError(): string | null {
  return moduleState === 'failed' ? (loadError ?? 'key listener unavailable') : null
}

/**
 * Post a synthetic key press or release, and expect exactly one echo of it
 * back through the hook.
 */
export function postKey(keycode: number, direction: 'down' | 'up'): boolean {
  const mod = loadModule()
  if (!mod) return false
  const echo: PendingEcho = { keycode, direction, expiresAt: Date.now() + ECHO_TTL_MS }
  pendingEchoes.push(echo)
  try {
    mod.uIOhook.keyToggle(keycode, direction)
  } catch (err) {
    console.error(`[uiohook] keyToggle(${keycode}, ${direction}) threw:`, err)
    const index = pendingEchoes.indexOf(echo)
    if (index !== -1) pendingEchoes.splice(index, 1)
    return false
  }
  return true
}

/** Post a full press+release of one key (no modifiers). */
export function tapKey(keycode: number): boolean {
  return postKey(keycode, 'down') && postKey(keycode, 'up')
}
