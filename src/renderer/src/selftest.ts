import { AudioEngine } from './audio/AudioEngine'
import { DEFAULT_SETTINGS } from '../../shared/types'

/**
 * Automated M0 acceptance check (dev tooling, run via `npm run selftest`).
 *
 * Verifies, without human ears:
 *  1. decode      — the bundled clip decodes through decodeAudioData
 *  2. labels      — devices enumerate WITH labels (permission plumbing works)
 *  3. mic         — getUserMedia capture with raw constraints succeeded
 *  4. graphMix    — playing the clip produces signal at the output analyser
 *  5. loopback    — with a virtual cable pair present: route the mix to the
 *                   cable's render side via setSinkId, capture its capture
 *                   side with a second getUserMedia, and confirm the clip
 *                   arrives — the same path Discord/OBS would consume.
 *
 * The human acceptance test from the spec (Sound Recorder on CABLE Output)
 * remains the final word; this catches regressions automatically.
 */

const TEST_ID = '__selftest__'

interface StageResult {
  pass: boolean
  [key: string]: unknown
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Poll a level getter for `ms`, returning the highest RMS observed. */
async function peakRms(read: () => { rms: number }, ms: number): Promise<number> {
  let max = 0
  const end = performance.now() + ms
  while (performance.now() < end) {
    max = Math.max(max, read().rms)
    await sleep(16)
  }
  return max
}

/** Virtual cable pairs: match render + capture sides of the same driver. */
const CABLE_PATTERNS = [/voicemod/i, /vb-audio/i, /\bcable\b/i, /steam streaming/i, /virtual/i]

export async function runSelfTest(): Promise<void> {
  const results: Record<string, StageResult | unknown> = {}
  let ok = true
  const engine = new AudioEngine()
  let micFailure: string | null = null
  engine.on('micError', (e) => {
    micFailure = e.message
  })

  const stage = (name: string, result: StageResult, required: boolean): void => {
    results[name] = result
    if (required && !result.pass) ok = false
    console.log(`[selftest] ${name}: ${result.pass ? 'PASS' : 'FAIL'} ${JSON.stringify(result)}`)
  }

  try {
    await engine.init({ ...DEFAULT_SETTINGS })

    // 1. decode
    const clipBytes = await window.soundboard.app.readTestClip()
    await engine.cacheSound(TEST_ID, clipBytes)
    stage('decode', { pass: true, duration: engine.getDuration(TEST_ID) }, true)

    // 2. device labels (proves the main-process permission handlers work)
    const lists = await engine.enumerateDevices()
    const labelled =
      lists.outputs.length > 0 &&
      lists.inputs.length > 0 &&
      lists.outputs.every((d) => d.label.length > 0) &&
      lists.inputs.every((d) => d.label.length > 0)
    stage(
      'labels',
      {
        pass: labelled,
        inputs: lists.inputs.map((d) => d.label),
        outputs: lists.outputs.map((d) => d.label)
      },
      true
    )

    // 3. mic capture
    stage('mic', { pass: micFailure === null, error: micFailure }, true)

    // 4. graph mix — route to a silent sink if supported so the test makes no
    // noise on real speakers, then confirm the clip registers on the output
    // analyser (which sits before the sink and is unaffected by sink type).
    try {
      await (
        engine.getContext() as AudioContext & {
          setSinkId(s: { type: 'none' }): Promise<void>
        }
      ).setSinkId({ type: 'none' })
    } catch {
      /* silent sink unsupported — plays briefly on default output instead */
    }
    engine.play(TEST_ID)
    const mixRms = await peakRms(() => engine.getOutputLevel(), 700)
    engine.stopAll()
    stage('graphMix', { pass: mixRms > 0.01, rms: Number(mixRms.toFixed(4)) }, true)

    // 5. end-to-end loopback through a virtual cable pair, if one exists
    let loopbackRan = false
    for (const pattern of CABLE_PATTERNS) {
      const out = lists.outputs.find((d) => pattern.test(d.label) && d.deviceId !== 'default')
      const cap = lists.inputs.find((d) => pattern.test(d.label) && d.deviceId !== 'default')
      if (!out || !cap) continue
      loopbackRan = true
      try {
        await engine.setOutputDevice(out.deviceId)
        // Capture the cable's mic side exactly like a consuming app would.
        const capStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: cap.deviceId },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        })
        const ctx = engine.getContext()
        const src = ctx.createMediaStreamSource(capStream)
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 2048
        src.connect(analyser) // analysis only — never into the mix bus
        const data = new Float32Array(analyser.fftSize)
        engine.play(TEST_ID)
        const capRms = await peakRms(() => {
          analyser.getFloatTimeDomainData(data)
          let sum = 0
          for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
          return { rms: Math.sqrt(sum / data.length) }
        }, 1200)
        engine.stopAll()
        capStream.getTracks().forEach((t) => t.stop())
        src.disconnect()
        stage(
          'loopback',
          {
            pass: capRms > 0.005,
            output: out.label,
            capture: cap.label,
            rms: Number(capRms.toFixed(4))
          },
          false // informational: some virtual drivers only pass audio when their app runs
        )
        if (capRms > 0.005) break
      } catch (err) {
        stage('loopback', { pass: false, output: out.label, error: String(err) }, false)
      }
    }
    if (!loopbackRan) {
      results.loopback = { pass: false, skipped: true, reason: 'no virtual cable pair found' }
    }
  } catch (err) {
    ok = false
    results.fatal = String(err instanceof Error ? (err.stack ?? err.message) : err)
    console.log(`[selftest] FATAL ${results.fatal}`)
  }

  window.soundboard.app.selfTestReport({ ok, results })
}
