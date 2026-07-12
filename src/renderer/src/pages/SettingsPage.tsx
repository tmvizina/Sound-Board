import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppState } from '../state/AppState'
import { audioEngine } from '../audio/engine'
import { Meter } from '../components/Meter'

const readInput = (): { rms: number; peak: number } => audioEngine.getInputLevel()
const readOutput = (): { rms: number; peak: number } => audioEngine.getOutputLevel()

export function SettingsPage(): React.JSX.Element {
  const { settings, updateSettings, devices, playTestClip } = useAppState()

  return (
    <div className="page">
      <h1>Audio settings</h1>

      <section className="card">
        <h2>Devices</h2>
        <div className="field-row">
          <label htmlFor="input-device">Microphone</label>
          <select
            id="input-device"
            value={settings.selectedInputDeviceId}
            onChange={(e) => void updateSettings({ selectedInputDeviceId: e.target.value })}
          >
            <option value="default">System default</option>
            {devices.inputs
              .filter((d) => d.deviceId !== 'default')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Unnamed input'}
                </option>
              ))}
          </select>
        </div>
        <div className="field-row">
          <label htmlFor="output-device">Output device</label>
          <select
            id="output-device"
            value={settings.selectedOutputDeviceId}
            onChange={(e) => void updateSettings({ selectedOutputDeviceId: e.target.value })}
          >
            <option value="default">System default</option>
            {devices.outputs
              .filter((d) => d.deviceId !== 'default')
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || 'Unnamed output'}
                </option>
              ))}
          </select>
        </div>
        <p className="hint">
          To feed voice chat, pick your virtual cable here (e.g. “CABLE Input”), then set
          Discord/Zoom/OBS to use the cable’s other end as its microphone. Device lists update
          automatically when you plug or unplug hardware.
        </p>
      </section>

      <section className="card">
        <h2>Levels</h2>
        <Meter label="Input (mic, pre-gain)" read={readInput} />
        <Meter label="Output (mix)" read={readOutput} />

        <VolumeSlider
          label="Microphone gain"
          value={settings.microphoneGain}
          onChange={(v) => void updateSettings({ microphoneGain: v })}
        />
        <VolumeSlider
          label="Soundboard volume"
          value={settings.soundboardVolume}
          onChange={(v) => void updateSettings({ soundboardVolume: v })}
        />
        <VolumeSlider
          label="Master volume"
          value={settings.masterVolume}
          onChange={(v) => void updateSettings({ masterVolume: v })}
        />

        <div className="field-row toggles">
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.microphoneMuted}
              onChange={(e) => void updateSettings({ microphoneMuted: e.target.checked })}
            />
            Mute microphone
          </label>
          <label className="toggle" title="Hear your clips on the system default output while the mix goes to the cable. Soundboard only — never your own voice.">
            <input
              type="checkbox"
              checked={settings.localMonitorEnabled}
              onChange={(e) => void updateSettings({ localMonitorEnabled: e.target.checked })}
            />
            Local clip monitor
          </label>
        </div>
      </section>

      <section className="card">
        <h2>Tests</h2>
        <div className="field-row">
          <button onClick={playTestClip}>▶ Play test clip</button>
          <span className="hint">Plays a bundled chime through the full mix to the selected output.</span>
        </div>
        <MicTest muted={settings.microphoneMuted} />
      </section>
    </div>
  )
}

function VolumeSlider({
  label,
  value,
  onChange
}: {
  label: string
  value: number
  onChange: (v: number) => void
}): React.JSX.Element {
  return (
    <div className="field-row">
      <label>{label}</label>
      <input
        type="range"
        min={0}
        max={2}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="slider-value">{Math.round(value * 100)}%</span>
    </div>
  )
}

/**
 * Mic test mode (spec §7.5): watches both meters for a few seconds and gives
 * a clear pass indication when live voice is present in the mix (input meter
 * active and the output meter responding while speaking).
 */
function MicTest({ muted }: { muted: boolean }): React.JSX.Element {
  const [running, setRunning] = useState(false)
  const [verdict, setVerdict] = useState<'idle' | 'listening' | 'pass' | 'fail'>('idle')
  const timerRef = useRef<number>(0)

  useEffect(() => {
    if (!running) return
    // A muted mic can never be in the mix — fail fast instead of latching a
    // false PASS off a playing clip's output level.
    if (muted) {
      setVerdict('fail')
      setRunning(false)
      return
    }
    setVerdict('listening')
    let raf = 0
    const deadline = performance.now() + 8000
    const tick = (): void => {
      // Require input AND output activity in the same frame: voice reaches
      // the output analyser within a couple of ms, so a genuine pass shows
      // both at once. Independent latching could pass on a clip + muted path.
      const inputActive = audioEngine.getInputLevel().rms > 0.02
      const outputActive = audioEngine.getOutputLevel().rms > 0.015
      if (inputActive && outputActive) {
        setVerdict('pass')
        setRunning(false)
        return
      }
      if (performance.now() > deadline) {
        setVerdict('fail')
        setRunning(false)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [running, muted])

  const start = useCallback(() => {
    window.clearTimeout(timerRef.current)
    setRunning(true)
  }, [])

  return (
    <div className="field-row">
      <button onClick={start} disabled={running}>
        🎤 Mic test
      </button>
      <span className="hint">
        {verdict === 'idle' && 'Checks that your live voice reaches the mix.'}
        {verdict === 'listening' && 'Speak into your microphone… (stop clips for a clean result)'}
        {verdict === 'pass' && (
          <strong style={{ color: 'var(--green)' }}>PASS — your voice is in the mix ✓</strong>
        )}
        {verdict === 'fail' && (
          <strong style={{ color: 'var(--red)' }}>
            No voice detected{muted ? ' — the microphone is muted.' : ' — check the input device and gain.'}
          </strong>
        )}
      </span>
    </div>
  )
}
