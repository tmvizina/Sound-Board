import { useAppState } from '../state/AppState'
import { Elapsed } from './Elapsed'
import { formatCombo } from '../../../shared/keys'
import { TRANSMIT_CHANNEL_IDS, TRANSMIT_CHANNEL_LABELS } from '../../../shared/types'

/**
 * Always-visible latch state (§PTT). A key held down system-wide must never
 * be invisible: whatever page you're on, this says which channel is open,
 * for how long, and lets you drop it in one click.
 */
export function TransmitBar(): React.JSX.Element | null {
  const { transmitConfig, transmitState, toggleTransmit } = useAppState()
  const channels = TRANSMIT_CHANNEL_IDS.filter((id) => transmitConfig.channels[id].enabled)
  if (channels.length === 0) return null

  return (
    <div className="transmit-bar">
      {channels.map((id) => {
        const channel = transmitConfig.channels[id]
        const state = transmitState.channels[id]
        return (
          <button
            key={id}
            className={`transmit-pill ${state.latched ? 'live' : ''}`}
            disabled={!channel.pttKey || !transmitState.available}
            title={
              channel.pttKey
                ? `Holds ${formatCombo(channel.pttKey)}${
                    channel.toggleKey ? ` — toggle with ${formatCombo(channel.toggleKey)}` : ''
                  }`
                : 'No push-to-talk key set'
            }
            onClick={() => void toggleTransmit(id)}
          >
            <span className="transmit-dot" />
            {TRANSMIT_CHANNEL_LABELS[id]}
            {state.latched && <Elapsed since={state.since} />}
          </button>
        )
      })}
    </div>
  )
}
