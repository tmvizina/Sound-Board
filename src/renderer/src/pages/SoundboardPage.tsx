import { useCallback, useEffect, useState } from 'react'
import { useAppState } from '../state/AppState'
import { Keycap } from '../components/Keycap'
import { LayerBar, layerLabel } from '../components/LayerBar'
import { SoundThumb } from '../components/SoundThumb'
import { makeBindingKey, type Layer, type NumpadKey } from '../../../shared/types'

/**
 * Main soundboard screen (spec §7.1/§7.2/§7.4): 3×3 numpad grid in physical
 * phone-pad orientation (7-8-9 on top), modifier layer buttons below, a
 * prominent Stop All, and the binding assignment flow (click an empty key or
 * right-click / ⚙ any key).
 */
const GRID_ROWS: NumpadKey[][] = [
  [7, 8, 9],
  [4, 5, 6],
  [1, 2, 3]
]

export function SoundboardPage(): React.JSX.Element {
  const {
    sounds,
    bindings,
    assignBinding,
    unavailableHotkeys,
    playingSoundIds,
    playCounts,
    play,
    stopAll,
    undecodable
  } = useAppState()

  const [layer, setLayer] = useState<Layer>('none')
  const [assignPad, setAssignPad] = useState<NumpadKey | null>(null)

  const soundById = useCallback(
    (id: string | undefined) => sounds.find((s) => s.id === id) ?? null,
    [sounds]
  )

  const onKeyPress = useCallback(
    (pad: NumpadKey) => {
      const soundId = bindings[makeBindingKey(layer, pad)]
      if (soundId) play(soundId)
      else setAssignPad(pad) // empty key: clicking starts assignment
    },
    [bindings, layer, play]
  )

  const playingCount = playingSoundIds.size

  return (
    <div className="page soundboard-page">
      <div className="board-left">
        <h1>Soundboard</h1>

        <button className="stop-all" onClick={stopAll}>
          ⏹ Stop All Sounds
          <span className="stop-all-hint">Ctrl + Alt + Num0 — works everywhere</span>
        </button>

        <div className="board-status">
          {playingCount > 0 ? `${playingCount} clip${playingCount > 1 ? 's' : ''} playing` : 'idle'}
        </div>

        <div className="board-hints">
          <p>
            <strong>Viewing layer: {layerLabel(layer)}.</strong> Layer buttons choose which layer
            you see and edit here. When triggering, hold the real modifier keys with the numpad
            key — e.g. Ctrl+Shift+Num4 always plays the Ctrl+Shift layer, whatever is shown.
          </p>
          <p>Click a key to play it (empty keys open assignment). Right-click or ⚙ to rebind.</p>
          <p>
            Global hotkeys need <strong>NumLock ON</strong>, and registered combos are consumed
            system-wide while the app runs.
          </p>
        </div>
      </div>

      <div className="board-right">
        <div className="grid-wrap" key={layer}>
          {GRID_ROWS.map((row) => (
            <div className="grid-row" key={row[0]}>
              {row.map((pad) => {
                const bindingKey = makeBindingKey(layer, pad)
                const sound = soundById(bindings[bindingKey])
                return (
                  <Keycap
                    key={pad}
                    pad={pad}
                    sound={sound}
                    playing={sound ? playingSoundIds.has(sound.id) : false}
                    playCount={sound ? (playCounts[sound.id] ?? 0) : 0}
                    hotkeyUnavailable={unavailableHotkeys.has(bindingKey)}
                    broken={sound ? sound.missing || undecodable.has(sound.id) : false}
                    onPress={() => onKeyPress(pad)}
                    onEdit={() => setAssignPad(pad)}
                  />
                )
              })}
            </div>
          ))}
        </div>
        <LayerBar layer={layer} onChange={setLayer} />
      </div>

      {assignPad !== null && (
        <AssignMenu
          layer={layer}
          pad={assignPad}
          currentSoundId={bindings[makeBindingKey(layer, assignPad)] ?? null}
          onAssign={(soundId) => {
            void assignBinding(makeBindingKey(layer, assignPad), soundId)
            setAssignPad(null)
          }}
          onClose={() => setAssignPad(null)}
        />
      )}
    </div>
  )
}

/** Compact assignment flow (spec §7.4): pick a sound for the chosen key. */
function AssignMenu({
  layer,
  pad,
  currentSoundId,
  onAssign,
  onClose
}: {
  layer: Layer
  pad: NumpadKey
  currentSoundId: string | null
  onAssign: (soundId: string | null) => void
  onClose: () => void
}): React.JSX.Element {
  const { sounds } = useAppState()
  const [filter, setFilter] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Closing via Esc removes the focused filter input without a focusout
  // event, which would leave global hotkeys suspended. Resume explicitly if
  // focus isn't in another text field when the menu unmounts.
  useEffect(() => {
    return () => {
      const el = document.activeElement
      const typing =
        el instanceof HTMLElement &&
        (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (!typing) void window.soundboard.hotkeys.resume()
    }
  }, [])

  const shown = sounds.filter(
    (s) => !s.missing && s.alias.toLowerCase().includes(filter.toLowerCase())
  )

  return (
    <div className="assign-backdrop" onClick={onClose}>
      <div className="assign-menu" onClick={(e) => e.stopPropagation()}>
        <h3>
          Assign — {layerLabel(layer)} · Num{pad}
        </h3>
        <input
          type="text"
          placeholder="Filter sounds…"
          value={filter}
          autoFocus
          onChange={(e) => setFilter(e.target.value)}
        />
        <div className="assign-list">
          {shown.length === 0 && (
            <div className="hint" style={{ padding: 12 }}>
              No sounds{filter ? ' match' : ' imported yet — add some on the Sounds page'}.
            </div>
          )}
          {shown.map((s) => (
            <button
              key={s.id}
              className={`assign-item ${s.id === currentSoundId ? 'current' : ''}`}
              onClick={() => onAssign(s.id)}
            >
              <SoundThumb sound={s} size={26} />
              <span className="assign-alias">{s.alias}</span>
              {s.id === currentSoundId && <span className="hint">current</span>}
            </button>
          ))}
        </div>
        {currentSoundId && (
          <button className="assign-clear" onClick={() => onAssign(null)}>
            Clear binding
          </button>
        )}
      </div>
    </div>
  )
}
