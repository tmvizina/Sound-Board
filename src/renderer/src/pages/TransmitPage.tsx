import { useEffect, useRef, useState } from 'react'
import { useAppState } from '../state/AppState'
import { Elapsed } from '../components/Elapsed'
import { formatCombo, sameCombo, type KeyCombo } from '../../../shared/keys'
import {
  MAX_AUTO_RELEASE_SECONDS,
  TRANSMIT_CHANNEL_IDS,
  TRANSMIT_CHANNEL_LABELS,
  clampAutoRelease,
  type TransmitChannelId
} from '../../../shared/types'

/**
 * Push-to-talk latching (§PTT).
 *
 * Voice chat wants a key HELD while you transmit; a three-minute track means
 * three minutes of holding it. Each channel here binds two keys: the one you
 * TAP to latch, and the one the app HOLDS DOWN for as long as the latch is
 * on. Capture runs through main's low-level hook, so Caps Lock, numpad and
 * navigation keys are all bindable exactly as the game sees them.
 */

const CHANNEL_HINTS: Record<TransmitChannelId, string> = {
  local:
    'The in-game voice key — e.g. War Thunder’s local chat push-to-talk. Latch it and the whole track goes out over local chat.',
  discord: 'Your Discord push-to-talk key, exactly as bound in Discord’s Voice & Video settings.'
}

export function TransmitPage(): React.JSX.Element {
  const { transmitConfig, transmitState, updateTransmitConfig, releaseAllTransmit } = useAppState()
  const anyLatched = TRANSMIT_CHANNEL_IDS.some((id) => transmitState.channels[id].latched)

  return (
    <div className="page">
      <h1>Push-to-talk</h1>

      {!transmitState.available && (
        <div className="feedback-warning">
          <span>
            ⚠️ The low-level keyboard driver isn’t available, so latching can’t run:{' '}
            {transmitState.error}
          </span>
        </div>
      )}

      <p className="hint" style={{ maxWidth: 760, marginBottom: 18 }}>
        Tap a toggle key and the app holds that channel’s push-to-talk key down until you tap
        again — no more holding tilde through a whole song. Toggle keys are only watched, never
        swallowed, so they keep doing whatever they normally do.
      </p>

      {TRANSMIT_CHANNEL_IDS.map((id) => (
        <ChannelCard key={id} id={id} />
      ))}

      <section className="card">
        <h2>Behaviour</h2>
        <div className="field-row toggles">
          <label className="toggle" title="Latching one channel releases the other.">
            <input
              type="checkbox"
              checked={transmitConfig.exclusive}
              onChange={(e) => void updateTransmitConfig({ exclusive: e.target.checked })}
            />
            One channel at a time
          </label>
          <label
            className="toggle"
            title="Caps Lock flips the OS caps state on every press; tap it back so latching doesn’t leave you typing in capitals."
          >
            <input
              type="checkbox"
              checked={transmitConfig.restoreCapsLock}
              onChange={(e) => void updateTransmitConfig({ restoreCapsLock: e.target.checked })}
            />
            Undo Caps Lock when it’s a toggle key
          </label>
        </div>
        <div className="field-row">
          <button className="danger-btn" disabled={!anyLatched} onClick={() => void releaseAllTransmit()}>
            ⏏ Release everything
          </button>
          <span className="hint">
            Panic button — drops every held key. Latches are also released when the app quits.
          </span>
        </div>
      </section>

      <section className="card">
        <h2>Notes</h2>
        <ul className="hint notes-list">
          <li>
            The held key is injected at OS level. Discord and most games accept that; anything
            reading raw HID (or an anti-cheat that blocks injected input) will not.
          </li>
          <li>
            Bind the game’s voice key to something you don’t type — tilde or Caps Lock is ideal,
            a letter key means the letter gets stuck down in every chat box.
          </li>
          <li>
            A latch survives alt-tabbing on purpose: the key stays down while you play clips into
            another window.
          </li>
        </ul>
      </section>
    </div>
  )
}

function ChannelCard({ id }: { id: TransmitChannelId }): React.JSX.Element {
  const { transmitConfig, transmitState, updateTransmitChannel, toggleTransmit } = useAppState()
  const channel = transmitConfig.channels[id]
  const state = transmitState.channels[id]
  const selfConflict = sameCombo(channel.toggleKey, channel.pttKey)
  const otherId = TRANSMIT_CHANNEL_IDS.find((other) => other !== id)
  const crossConflict =
    otherId !== undefined &&
    sameCombo(channel.toggleKey, transmitConfig.channels[otherId].toggleKey)

  return (
    <section className={`card transmit-card ${state.latched ? 'latched' : ''}`}>
      <div className="transmit-head">
        <h2>{TRANSMIT_CHANNEL_LABELS[id]}</h2>
        {state.latched && (
          <span className="transmit-live">
            ● LIVE <Elapsed since={state.since} />
          </span>
        )}
      </div>

      <div className="field-row toggles">
        <label className="toggle">
          <input
            type="checkbox"
            checked={channel.enabled}
            onChange={(e) => void updateTransmitChannel(id, { enabled: e.target.checked })}
          />
          Enable this channel
        </label>
        <button
          disabled={!channel.enabled || !channel.pttKey || !transmitState.available}
          onClick={() => void toggleTransmit(id)}
        >
          {state.latched ? '⏹ Stop transmitting' : '🎙 Start transmitting'}
        </button>
      </div>

      <p className="hint">{CHANNEL_HINTS[id]}</p>

      <KeyField
        label="Toggle key"
        combo={channel.toggleKey}
        onChange={(combo) => updateTransmitChannel(id, { toggleKey: combo })}
        hint="Tap this key anywhere to latch and unlatch."
      />
      <KeyField
        label="Held key"
        combo={channel.pttKey}
        onChange={(combo) => updateTransmitChannel(id, { pttKey: combo })}
        hint="The push-to-talk key the app holds down while latched."
      />

      <div className="field-row">
        <label htmlFor={`auto-release-${id}`}>Auto-release</label>
        <input
          id={`auto-release-${id}`}
          type="number"
          min={0}
          max={MAX_AUTO_RELEASE_SECONDS}
          step={10}
          value={channel.autoReleaseSeconds}
          onChange={(e) =>
            void updateTransmitChannel(id, {
              autoReleaseSeconds: clampAutoRelease(Number(e.target.value))
            })
          }
          style={{ width: 90 }}
        />
        <span className="hint">
          Seconds before the latch drops on its own. 0 keeps it open until you toggle it off.
        </span>
      </div>

      {selfConflict && (
        <p className="hint conflict">
          ⚠️ The toggle key and the held key are the same — tapping it would fight the key the app
          is holding. Pick different keys.
        </p>
      )}
      {crossConflict && (
        <p className="hint conflict">
          ⚠️ Both channels use this toggle key, so one tap latches both.
        </p>
      )}
    </section>
  )
}

function KeyField({
  label,
  combo,
  onChange,
  hint
}: {
  label: string
  combo: KeyCombo | null
  onChange: (combo: KeyCombo | null) => Promise<void>
  hint: string
}): React.JSX.Element {
  const { captureTransmitKey, cancelTransmitCapture, notify } = useAppState()
  const [capturing, setCapturing] = useState(false)
  const capturingRef = useRef(false)

  // Leaving the page mid-capture must not bind whatever key is pressed next.
  useEffect(
    () => () => {
      if (capturingRef.current) void cancelTransmitCapture()
    },
    [cancelTransmitCapture]
  )

  const startCapture = async (): Promise<void> => {
    capturingRef.current = true
    setCapturing(true)
    try {
      const captured = await captureTransmitKey()
      if (captured) await onChange(captured)
      else notify('info', 'Key capture cancelled.')
    } catch (err) {
      notify('error', `Key capture failed: ${String(err)}`)
    } finally {
      capturingRef.current = false
      setCapturing(false)
    }
  }

  return (
    <div className="field-row">
      <label>{label}</label>
      <span className={`key-chip ${combo ? '' : 'unset'} ${capturing ? 'capturing' : ''}`}>
        {capturing ? 'Press any key… (Esc cancels)' : formatCombo(combo)}
      </span>
      <button disabled={capturing} onClick={() => void startCapture()}>
        {combo ? 'Change' : 'Set key'}
      </button>
      <button disabled={capturing || !combo} onClick={() => void onChange(null)}>
        Clear
      </button>
      <span className="hint">{hint}</span>
    </div>
  )
}
