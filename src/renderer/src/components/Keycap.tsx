import { useEffect, useRef, useState } from 'react'
import type { SoundInfo } from '../../../shared/types'
import { SoundThumb } from './SoundThumb'

/**
 * Custom SVG-style keycap (spec §7.1): a square key drawn as layered SVG
 * faces with an HTML overlay for content. Same size whether empty or
 * assigned; alias text steps down in size to fit. Press animation fires on
 * every trigger (hotkey or click); a playing clip keeps the key lit.
 */
export function Keycap({
  pad,
  sound,
  playing,
  playCount,
  hotkeyUnavailable,
  broken,
  onPress,
  onEdit
}: {
  pad: number
  sound: SoundInfo | null
  playing: boolean
  playCount: number
  hotkeyUnavailable: boolean
  broken: boolean
  onPress: () => void
  onEdit: () => void
}): React.JSX.Element {
  const [pressed, setPressed] = useState(false)
  const pressTimer = useRef<number>(0)
  const firstRender = useRef(true)

  // Pulse the pressed state on every trigger — including retriggers, where
  // `playing` never flips false.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    if (playCount === 0) return
    setPressed(true)
    window.clearTimeout(pressTimer.current)
    pressTimer.current = window.setTimeout(() => setPressed(false), 140)
    return () => window.clearTimeout(pressTimer.current)
  }, [playCount])

  const alias = sound?.alias ?? ''
  const aliasSize =
    alias.length <= 6 ? 16 : alias.length <= 10 ? 14 : alias.length <= 16 ? 12 : 10.5

  return (
    <div
      className={[
        'keycap',
        pressed ? 'pressed' : '',
        playing ? 'active' : '',
        sound ? '' : 'empty',
        broken ? 'broken' : ''
      ].join(' ')}
      role="button"
      tabIndex={-1}
      title={
        sound
          ? `${sound.alias} — click to play, right-click to change`
          : 'Empty — click to assign a sound'
      }
      onClick={onPress}
      onContextMenu={(e) => {
        e.preventDefault()
        onEdit()
      }}
    >
      <svg className="keycap-svg" viewBox="0 0 100 100" preserveAspectRatio="none">
        {/* base / side of the cap */}
        <rect x="2" y="6" width="96" height="92" rx="14" className="cap-base" />
        {/* top face — shifts down when pressed via CSS transform */}
        <rect x="6" y="2" width="88" height="86" rx="11" className="cap-face" />
      </svg>

      <div className="keycap-content">
        {sound ? (
          <>
            <div className="key-art">
              <SoundThumb sound={sound} size={30} />
            </div>
            <div className="key-alias" style={{ fontSize: aliasSize }}>
              {alias}
            </div>
          </>
        ) : (
          <div className="key-empty-label">(empty)</div>
        )}
        <span className="key-num">{pad}</span>
        {hotkeyUnavailable && (
          <span className="key-unavailable" title="Hotkey unavailable — another app owns this combo">
            ⛔
          </span>
        )}
        {sound && (
          <button
            className="key-edit"
            title="Change binding"
            onClick={(e) => {
              e.stopPropagation()
              onEdit()
            }}
          >
            ⚙
          </button>
        )}
      </div>
    </div>
  )
}
