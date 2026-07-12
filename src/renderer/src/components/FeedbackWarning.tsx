import { useMemo, useState } from 'react'
import { useAppState } from '../state/AppState'
import { looksLikeVirtualCable } from '../../../shared/types'

/**
 * Feedback heuristic (spec §3.8): if the selected output looks like real
 * speakers (system default, or a label with no virtual-cable markers), warn
 * that the mic may pick the soundboard back up. Dismissible per selection;
 * never blocks.
 */
export function FeedbackWarning(): React.JSX.Element | null {
  const { settings, devices } = useAppState()
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)

  const outputId = settings.selectedOutputDeviceId
  const risky = useMemo(() => {
    if (outputId === 'default') return true
    const device = devices.outputs.find((d) => d.deviceId === outputId)
    return device ? !looksLikeVirtualCable(device.label) : false
  }, [outputId, devices.outputs])

  if (!risky || dismissedFor === outputId) return null

  return (
    <div className="feedback-warning">
      <span>
        ⚠️ The selected output looks like real speakers, so your microphone may pick up the
        soundboard (or itself). Use headphones — or pick a virtual audio cable as the output and
        let Discord/OBS listen to it.
      </span>
      <button className="feedback-dismiss" onClick={() => setDismissedFor(outputId)}>
        Dismiss
      </button>
    </div>
  )
}
