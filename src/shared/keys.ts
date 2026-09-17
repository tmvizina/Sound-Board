/**
 * Keyboard vocabulary shared by main, preload and renderer.
 *
 * Push-to-talk latching (§PTT) works in raw scancode space: the low-level
 * listener reports uiohook keycodes, and the same keycodes are posted back
 * when a key is held for the game / Discord. The renderer needs to *show*
 * those keys, so the code→label table lives here rather than behind the
 * native module (which can't be imported into the renderer bundle).
 *
 * Values mirror `UiohookKey` from uiohook-napi verbatim; they are stable
 * libuiohook scancodes, not DOM key codes.
 */

export const KEYCODES = {
  Escape: 1,
  Digit1: 2,
  Digit2: 3,
  Digit3: 4,
  Digit4: 5,
  Digit5: 6,
  Digit6: 7,
  Digit7: 8,
  Digit8: 9,
  Digit9: 10,
  Digit0: 11,
  Minus: 12,
  Equal: 13,
  Backspace: 14,
  Tab: 15,
  Q: 16,
  W: 17,
  E: 18,
  R: 19,
  T: 20,
  Y: 21,
  U: 22,
  I: 23,
  O: 24,
  P: 25,
  BracketLeft: 26,
  BracketRight: 27,
  Enter: 28,
  Ctrl: 29,
  A: 30,
  S: 31,
  D: 32,
  F: 33,
  G: 34,
  H: 35,
  J: 36,
  K: 37,
  L: 38,
  Semicolon: 39,
  Quote: 40,
  Backquote: 41,
  Shift: 42,
  Backslash: 43,
  Z: 44,
  X: 45,
  C: 46,
  V: 47,
  B: 48,
  N: 49,
  M: 50,
  Comma: 51,
  Period: 52,
  Slash: 53,
  ShiftRight: 54,
  NumpadMultiply: 55,
  Alt: 56,
  Space: 57,
  CapsLock: 58,
  F1: 59,
  F2: 60,
  F3: 61,
  F4: 62,
  F5: 63,
  F6: 64,
  F7: 65,
  F8: 66,
  F9: 67,
  F10: 68,
  NumLock: 69,
  ScrollLock: 70,
  Numpad7: 71,
  Numpad8: 72,
  Numpad9: 73,
  NumpadSubtract: 74,
  Numpad4: 75,
  Numpad5: 76,
  Numpad6: 77,
  NumpadAdd: 78,
  Numpad1: 79,
  Numpad2: 80,
  Numpad3: 81,
  Numpad0: 82,
  NumpadDecimal: 83,
  F11: 87,
  F12: 88,
  F13: 91,
  F14: 92,
  F15: 93,
  F16: 99,
  F17: 100,
  F18: 101,
  F19: 102,
  F20: 103,
  F21: 104,
  F22: 105,
  F23: 106,
  F24: 107,
  NumpadEnter: 3612,
  CtrlRight: 3613,
  NumpadDivide: 3637,
  PrintScreen: 3639,
  AltRight: 3640,
  Home: 3655,
  PageUp: 3657,
  End: 3663,
  PageDown: 3665,
  Insert: 3666,
  Delete: 3667,
  Meta: 3675,
  MetaRight: 3676,
  ArrowUp: 57416,
  ArrowLeft: 57419,
  ArrowRight: 57421,
  ArrowDown: 57424
} as const

/** Pretty names for the keys whose label isn't just the identifier above. */
const KEY_LABELS: Record<number, string> = {
  [KEYCODES.Escape]: 'Esc',
  [KEYCODES.Digit1]: '1',
  [KEYCODES.Digit2]: '2',
  [KEYCODES.Digit3]: '3',
  [KEYCODES.Digit4]: '4',
  [KEYCODES.Digit5]: '5',
  [KEYCODES.Digit6]: '6',
  [KEYCODES.Digit7]: '7',
  [KEYCODES.Digit8]: '8',
  [KEYCODES.Digit9]: '9',
  [KEYCODES.Digit0]: '0',
  [KEYCODES.Minus]: '-',
  [KEYCODES.Equal]: '=',
  [KEYCODES.BracketLeft]: '[',
  [KEYCODES.BracketRight]: ']',
  [KEYCODES.Semicolon]: ';',
  [KEYCODES.Quote]: "'",
  [KEYCODES.Backquote]: '` (tilde)',
  [KEYCODES.Backslash]: '\\',
  [KEYCODES.Comma]: ',',
  [KEYCODES.Period]: '.',
  [KEYCODES.Slash]: '/',
  [KEYCODES.Ctrl]: 'Ctrl',
  [KEYCODES.CtrlRight]: 'Right Ctrl',
  [KEYCODES.Shift]: 'Shift',
  [KEYCODES.ShiftRight]: 'Right Shift',
  [KEYCODES.Alt]: 'Alt',
  [KEYCODES.AltRight]: 'Right Alt',
  [KEYCODES.Meta]: 'Win',
  [KEYCODES.MetaRight]: 'Right Win',
  [KEYCODES.CapsLock]: 'Caps Lock',
  [KEYCODES.NumLock]: 'Num Lock',
  [KEYCODES.ScrollLock]: 'Scroll Lock',
  [KEYCODES.PrintScreen]: 'Print Screen',
  [KEYCODES.Space]: 'Space',
  [KEYCODES.Enter]: 'Enter',
  [KEYCODES.Backspace]: 'Backspace',
  [KEYCODES.Tab]: 'Tab',
  [KEYCODES.Insert]: 'Insert',
  [KEYCODES.Delete]: 'Delete',
  [KEYCODES.Home]: 'Home',
  [KEYCODES.End]: 'End',
  [KEYCODES.PageUp]: 'Page Up',
  [KEYCODES.PageDown]: 'Page Down',
  [KEYCODES.ArrowUp]: 'Up',
  [KEYCODES.ArrowDown]: 'Down',
  [KEYCODES.ArrowLeft]: 'Left',
  [KEYCODES.ArrowRight]: 'Right',
  [KEYCODES.Numpad0]: 'Num 0',
  [KEYCODES.Numpad1]: 'Num 1',
  [KEYCODES.Numpad2]: 'Num 2',
  [KEYCODES.Numpad3]: 'Num 3',
  [KEYCODES.Numpad4]: 'Num 4',
  [KEYCODES.Numpad5]: 'Num 5',
  [KEYCODES.Numpad6]: 'Num 6',
  [KEYCODES.Numpad7]: 'Num 7',
  [KEYCODES.Numpad8]: 'Num 8',
  [KEYCODES.Numpad9]: 'Num 9',
  [KEYCODES.NumpadAdd]: 'Num +',
  [KEYCODES.NumpadSubtract]: 'Num -',
  [KEYCODES.NumpadMultiply]: 'Num *',
  [KEYCODES.NumpadDivide]: 'Num /',
  [KEYCODES.NumpadDecimal]: 'Num .',
  [KEYCODES.NumpadEnter]: 'Num Enter'
}

/** Identifier fallback for anything not in KEY_LABELS (letters, F-keys). */
const CODE_TO_NAME: Record<number, string> = Object.fromEntries(
  Object.entries(KEYCODES).map(([name, code]) => [code, name])
)

export function keyLabel(keycode: number): string {
  return KEY_LABELS[keycode] ?? CODE_TO_NAME[keycode] ?? `Key ${keycode}`
}

/** Bare modifier keys — valid as part of a combo, never as its main key. */
export const MODIFIER_KEYCODES = new Set<number>([
  KEYCODES.Ctrl,
  KEYCODES.CtrlRight,
  KEYCODES.Shift,
  KEYCODES.ShiftRight,
  KEYCODES.Alt,
  KEYCODES.AltRight,
  KEYCODES.Meta,
  KEYCODES.MetaRight
])

/**
 * A physical key plus the modifier state it must be pressed with. Used both
 * for the key that TOGGLES a channel (observed) and the key the app HOLDS
 * DOWN for that channel (posted).
 */
export interface KeyCombo {
  keycode: number
  ctrl: boolean
  shift: boolean
  alt: boolean
}

export function makeCombo(
  keycode: number,
  mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}
): KeyCombo {
  return {
    keycode,
    ctrl: mods.ctrl === true,
    shift: mods.shift === true,
    alt: mods.alt === true
  }
}

export function formatCombo(combo: KeyCombo | null): string {
  if (!combo) return 'Not set'
  const parts: string[] = []
  if (combo.ctrl) parts.push('Ctrl')
  if (combo.shift) parts.push('Shift')
  if (combo.alt) parts.push('Alt')
  parts.push(keyLabel(combo.keycode))
  return parts.join(' + ')
}

export function sameCombo(a: KeyCombo | null, b: KeyCombo | null): boolean {
  if (!a || !b) return false
  return a.keycode === b.keycode && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt
}

/** Coerce a persisted/IPC-supplied combo, rejecting anything malformed. */
export function normalizeCombo(raw: unknown): KeyCombo | null {
  if (typeof raw !== 'object' || raw === null) return null
  const c = raw as Partial<KeyCombo>
  if (typeof c.keycode !== 'number' || !Number.isInteger(c.keycode) || c.keycode <= 0) return null
  if (MODIFIER_KEYCODES.has(c.keycode)) return null
  return makeCombo(c.keycode, { ctrl: c.ctrl === true, shift: c.shift === true, alt: c.alt === true })
}

/**
 * Keys that produce text. While one of this app's own text fields has focus,
 * hotkeys are suspended (spec §5) — a toggle key that types must obey that
 * too, or typing "v" in an alias field would key Discord open. Keys that
 * type nothing (Caps Lock, F-keys, Scroll Lock, …) stay live so a latch can
 * always be released, even mid-edit.
 */
export function isTypingKey(keycode: number): boolean {
  if (keycode >= KEYCODES.F1 && keycode <= KEYCODES.F10) return false
  if (keycode === KEYCODES.F11 || keycode === KEYCODES.F12) return false
  if (keycode >= KEYCODES.F13 && keycode <= KEYCODES.F24) return false
  const nonTyping = new Set<number>([
    KEYCODES.Escape,
    KEYCODES.CapsLock,
    KEYCODES.NumLock,
    KEYCODES.ScrollLock,
    KEYCODES.PrintScreen,
    KEYCODES.Insert,
    KEYCODES.Delete,
    KEYCODES.Home,
    KEYCODES.End,
    KEYCODES.PageUp,
    KEYCODES.PageDown,
    KEYCODES.ArrowUp,
    KEYCODES.ArrowDown,
    KEYCODES.ArrowLeft,
    KEYCODES.ArrowRight
  ])
  return !nonTyping.has(keycode)
}
