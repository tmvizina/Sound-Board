import { useMemo } from 'react'
import { useAppState } from '../state/AppState'
import { layerLabel } from '../components/LayerBar'
import { useSoundImageUrl } from '../components/SoundThumb'
import {
  LAYERS,
  makeBindingKey,
  type NumpadKey,
  type SoundInfo
} from '../../../shared/types'

/**
 * Read-only reference view: every layer that has at least one bound key,
 * shown whole (3×3) and sized with container-query units so the board fills
 * whatever window it's given — meant to be parked on a second monitor as a
 * cheat sheet. Unused layers are hidden so the used ones render larger; the
 * panel grid shape adapts to how many layers survive (.ov-n1 … .ov-n8).
 * No click handlers on purpose; triggering stays on the global hotkeys and
 * the Soundboard page.
 */
const GRID_ROWS: NumpadKey[][] = [
  [7, 8, 9],
  [4, 5, 6],
  [1, 2, 3]
]

export function OverviewPage(): React.JSX.Element {
  const { sounds, bindings, playingSoundIds, undecodable, unavailableHotkeys } = useAppState()

  const soundById = useMemo(() => new Map(sounds.map((s) => [s.id, s])), [sounds])

  const boundLayers = useMemo(
    () =>
      LAYERS.filter((layer) =>
        GRID_ROWS.flat().some((pad) => bindings[makeBindingKey(layer, pad)])
      ),
    [bindings]
  )

  if (boundLayers.length === 0) {
    return (
      <div className="overview-page">
        <div className="empty-state">
          <p>No keys bound yet.</p>
          <p className="hint">Bind sounds to numpad keys on the Soundboard page and they show up here.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="overview-page">
      <div className={`ov-layers ov-n${boundLayers.length}`}>
        {boundLayers.map((layer) => (
          <section className="ov-layer" key={layer}>
            <h3>{layerLabel(layer)}</h3>
            <div className="ov-grid">
              {GRID_ROWS.flat().map((pad) => {
                const bindingKey = makeBindingKey(layer, pad)
                const sound = soundById.get(bindings[bindingKey] ?? '')
                const broken = sound ? sound.missing || undecodable.has(sound.id) : false
                const playing = sound ? playingSoundIds.has(sound.id) : false
                return (
                  <div
                    key={pad}
                    className={`ov-cell ${sound ? '' : 'empty'} ${playing ? 'playing' : ''} ${broken ? 'broken' : ''}`}
                  >
                    <span className="ov-num">{pad}</span>
                    {unavailableHotkeys.has(bindingKey) && (
                      <span className="ov-warn" title="Hotkey in use by another app">
                        ⚠
                      </span>
                    )}
                    {sound && (
                      <>
                        <SlotArt sound={sound} />
                        <span className="ov-alias">{sound.alias}</span>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

/** Like SoundThumb, but sized by CSS (container units) instead of a px prop. */
function SlotArt({ sound }: { sound: SoundInfo }): React.JSX.Element {
  const url = useSoundImageUrl(sound)
  if (url) return <img className="ov-art" src={url} alt="" draggable={false} />
  return <span className="ov-art-emoji">{sound.emoji || '🎵'}</span>
}
