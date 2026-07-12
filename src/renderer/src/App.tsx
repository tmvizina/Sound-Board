import { useCallback, useEffect, useRef, useState } from 'react'
import { audioEngine, TEST_CLIP_ID } from './audio/engine'
import type { DeviceLists } from './audio/AudioEngine'

/**
 * M0 harness — deliberately minimal (spec M0: "no real UI"). Proves the audio
 * spine: default mic capture, mixed with one hardcoded test clip, routed to a
 * user-selectable output device via AudioContext.setSinkId().
 * Replaced by the full UI in M1–M3.
 */
export default function App(): React.JSX.Element {
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState('starting audio engine…')
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([])
  const [outputId, setOutputId] = useState('default')
  const [playing, setPlaying] = useState(false)
  const [levels, setLevels] = useState({ input: 0, output: 0 })
  const bootRef = useRef(false)

  useEffect(() => {
    if (bootRef.current) return
    bootRef.current = true

    const offs: Array<() => void> = []
    void (async () => {
      try {
        const store = await window.soundboard.store.load()
        await audioEngine.init(store.settings)
        const clip = await window.soundboard.app.readTestClip()
        await audioEngine.cacheSound(TEST_CLIP_ID, clip)
        const lists = await audioEngine.enumerateDevices()
        setOutputs(lists.outputs)
        setOutputId(audioEngine.getSelectedOutputDeviceId())
        offs.push(
          audioEngine.on('devicesChanged', (l: DeviceLists) => setOutputs(l.outputs)),
          audioEngine.on('playbackChanged', (e) => {
            if (e.soundId === TEST_CLIP_ID) setPlaying(e.playing)
          }),
          audioEngine.on('micError', (e) => setStatus(`mic error: ${e.message}`)),
          audioEngine.on('outputFallback', (e) => setStatus(e.message))
        )
        setReady(true)
        setStatus('engine running — mic is live in the mix')
      } catch (err) {
        setStatus(`engine failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    })()

    let raf = 0
    const tick = (): void => {
      setLevels({
        input: audioEngine.getInputLevel().rms,
        output: audioEngine.getOutputLevel().rms
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      offs.forEach((off) => off())
    }
  }, [])

  const selectOutput = useCallback(async (deviceId: string) => {
    try {
      await audioEngine.setOutputDevice(deviceId)
      setOutputId(deviceId)
      await window.soundboard.store.save({ settings: { selectedOutputDeviceId: deviceId } })
      setStatus(`output → ${deviceId === 'default' ? 'system default' : 'selected device'}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err))
    }
  }, [])

  return (
    <div style={{ padding: 24, maxWidth: 560 }}>
      <h2 style={{ marginTop: 0 }}>Soundboard — M0 audio spine</h2>
      <p style={{ color: 'var(--text-dim)' }}>{status}</p>

      <label style={{ display: 'block', margin: '16px 0 4px' }}>Output device</label>
      <select
        value={outputId}
        disabled={!ready}
        onChange={(e) => void selectOutput(e.target.value)}
        style={{ width: '100%' }}
      >
        <option value="default">System default</option>
        {outputs
          .filter((d) => d.deviceId !== 'default')
          .map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || d.deviceId}
            </option>
          ))}
      </select>

      <div style={{ display: 'flex', gap: 8, margin: '16px 0' }}>
        <button disabled={!ready} onClick={() => audioEngine.play(TEST_CLIP_ID)}>
          {playing ? 'Retrigger test clip' : 'Play test clip'}
        </button>
        <button disabled={!ready} onClick={() => audioEngine.stopAll()}>
          Stop All
        </button>
      </div>

      <Meter label="Input (mic, pre-gain)" value={levels.input} />
      <Meter label="Output (mix)" value={levels.output} />
    </div>
  )
}

function Meter({ label, value }: { label: string; value: number }): React.JSX.Element {
  const pct = Math.min(100, Math.round(value * 300))
  return (
    <div style={{ margin: '8px 0' }}>
      <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>{label}</div>
      <div style={{ background: 'var(--meter-track)', borderRadius: 4, height: 10 }}>
        <div
          style={{
            width: `${pct}%`,
            height: '100%',
            borderRadius: 4,
            background: pct > 80 ? 'var(--red)' : 'var(--green)',
            transition: 'width 60ms linear'
          }}
        />
      </div>
    </div>
  )
}
