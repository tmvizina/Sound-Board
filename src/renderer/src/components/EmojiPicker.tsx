import { useEffect, useMemo, useState } from 'react'
import { isTypingTarget } from '../state/AppState'
import { EMOJI_CATEGORIES, type EmojiEntry } from './emojiData'

/**
 * Modal emoji picker for a sound's emoji: the full built-in set grouped by
 * category, keyword search across all of it, and a custom-text fallback so
 * anything the old free-text field accepted can still be entered.
 */
export function EmojiPicker({
  current,
  onPick,
  onClose
}: {
  current: string | null
  onPick: (emoji: string | null) => void
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState(0)

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Closing via Esc removes the focused search input without a focusout
  // event, which would leave global hotkeys suspended. Resume explicitly if
  // focus isn't in another text field when the picker unmounts.
  useEffect(() => {
    return () => {
      if (!isTypingTarget(document.activeElement)) void window.soundboard.hotkeys.resume()
    }
  }, [])

  const trimmed = query.trim()
  const searching = trimmed.length > 0
  const shown = useMemo<EmojiEntry[]>(() => {
    if (!searching) return EMOJI_CATEGORIES[category].emojis
    const q = trimmed.toLowerCase()
    return EMOJI_CATEGORIES.flatMap((c) =>
      c.emojis.filter(([emoji, keywords]) => keywords.includes(q) || emoji === trimmed)
    )
  }, [searching, trimmed, category])

  // Enter picks the first match; with no matches the typed text itself is
  // committed, preserving the old free-text field's paste-anything ability.
  const pickFromQuery = (): void => {
    if (shown.length > 0) onPick(shown[0][0])
    else if (searching) onPick(trimmed.slice(0, 16))
  }

  return (
    <div className="assign-backdrop" onClick={onClose}>
      <div className="assign-menu emoji-picker" onClick={(e) => e.stopPropagation()}>
        <h3>Choose emoji</h3>
        <input
          type="text"
          placeholder="Search emoji…"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && searching) pickFromQuery()
          }}
        />
        {!searching && (
          <div className="emoji-cats">
            {EMOJI_CATEGORIES.map((c, i) => (
              <button
                key={c.name}
                className={`emoji-cat ${i === category ? 'on' : ''}`}
                title={c.name}
                onClick={() => setCategory(i)}
              >
                {c.icon}
              </button>
            ))}
          </div>
        )}
        <div className="emoji-grid">
          {shown.map(([emoji, keywords]) => (
            <button
              key={emoji}
              className={`emoji-cell ${emoji === current ? 'current' : ''}`}
              title={keywords}
              onClick={() => onPick(emoji)}
            >
              {emoji}
            </button>
          ))}
          {shown.length === 0 && (
            <div className="hint emoji-no-match">
              No match.{' '}
              <button className="emoji-use-custom" onClick={pickFromQuery}>
                Use “{trimmed.slice(0, 16)}” anyway
              </button>
            </div>
          )}
        </div>
        {current && (
          <button className="assign-clear" onClick={() => onPick(null)}>
            Clear emoji
          </button>
        )}
      </div>
    </div>
  )
}
