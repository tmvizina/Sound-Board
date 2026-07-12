import type { Settings } from '../../../shared/types'

/**
 * AudioEngine — the audio spine (spec §3). Framework-free: no React imports;
 * the UI talks to this class through its public interface only.
 *
 * Graph:
 *   micSource ─┬─▶ inputAnalyser                     (input meter, pre-gain)
 *              └─▶ micGain ─▶ micMute ──────────────────┐
 *                                                       ├─▶ mixBus ─▶ masterGain ─▶ outputAnalyser ─▶ ctx.destination
 *   clipSource(s) ─▶ clipFade ─▶ clipVolume ─▶ sbGain ──┘             (sink = selected output device)
 *
 * micGain is the gain slider; micMute is a separate GainNode toggled 1/0 so
 * mute and gain never fight over the same value.
 */

/** Gain ramp time for pop-free clip stops (spec §3.5: ~8ms). */
const STOP_FADE_SECONDS = 0.008
/** Small ramp for slider/mute changes so they are click-free too. */
const CONTROL_RAMP_SECONDS = 0.015

export interface DeviceLists {
  inputs: MediaDeviceInfo[]
  outputs: MediaDeviceInfo[]
}

export type EngineEventMap = {
  /** Device list changed (plug/unplug); payload is the fresh lists. */
  devicesChanged: DeviceLists
  /** Selected input vanished; engine fell back to the system default mic. */
  inputFallback: { message: string }
  /** Selected output vanished; engine fell back to the system default output. */
  outputFallback: { message: string }
  /** A clip started or stopped; UI uses this for key active states. */
  playbackChanged: { soundId: string; playing: boolean }
  /** Microphone capture failed (no device / denied). Engine keeps running. */
  micError: { message: string }
}

type EngineEventName = keyof EngineEventMap
type Listener<K extends EngineEventName> = (payload: EngineEventMap[K]) => void

interface ActiveClip {
  source: AudioBufferSourceNode
  fade: GainNode
  /** Per-sound volume stage, driven by setSoundVolume (0–2). */
  volume: GainNode
}

/** AudioContext.setSinkId exists in Chromium 110+; TS dom lib may lag. */
type SinkableAudioContext = AudioContext & {
  setSinkId(sinkId: string | { type: 'none' }): Promise<void>
}

export class AudioEngine {
  private ctx!: SinkableAudioContext

  // Mic path
  private micStream: MediaStream | null = null
  private micSource: MediaStreamAudioSourceNode | null = null
  private inputAnalyser!: AnalyserNode
  private micGain!: GainNode
  private micMute!: GainNode

  // Mix path
  private mixBus!: GainNode
  private sbGain!: GainNode
  private masterGain!: GainNode
  private outputAnalyser!: AnalyserNode

  // Output element fallback (only used if AudioContext.setSinkId misbehaves)
  private fallbackDest: MediaStreamAudioDestinationNode | null = null
  private fallbackAudio: HTMLAudioElement | null = null
  private usingElementFallback = false

  // Local monitor (spec §3.7): soundboard-only tap so the user can hear clips
  // when the main output is a virtual cable. Never carries the mic.
  private monitorDest: MediaStreamAudioDestinationNode | null = null
  private monitorAudio: HTMLAudioElement | null = null
  private monitorEnabled = false

  private buffers = new Map<string, AudioBuffer>()
  private active = new Map<string, ActiveClip>()
  /** Per-sound volume (SoundMeta.volume), applied to every play of that sound. */
  private soundVolumes = new Map<string, number>()

  private selectedInputDeviceId = 'default'
  private selectedOutputDeviceId = 'default'

  private inputMeterData: Float32Array<ArrayBuffer> | null = null
  private outputMeterData: Float32Array<ArrayBuffer> | null = null

  private listeners = new Map<EngineEventName, Set<Listener<EngineEventName>>>()
  private deviceChangeHandler: (() => void) | null = null
  private initialized = false

  // ---------------------------------------------------------------- events

  on<K extends EngineEventName>(event: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener as Listener<EngineEventName>)
    return () => set.delete(listener as Listener<EngineEventName>)
  }

  private emit<K extends EngineEventName>(event: K, payload: EngineEventMap[K]): void {
    this.listeners.get(event)?.forEach((fn) => {
      try {
        fn(payload)
      } catch (err) {
        console.error(`[engine] listener for ${event} threw`, err)
      }
    })
  }

  // ------------------------------------------------------------------ init

  async init(settings: Settings): Promise<void> {
    if (this.initialized) return
    this.initialized = true

    // One context for the whole app; 'interactive' asks Chromium/WASAPI for
    // its lowest shared-mode latency (typically 20–40ms on Windows, spec §3.7).
    this.ctx = new AudioContext({ latencyHint: 'interactive' }) as SinkableAudioContext

    this.inputAnalyser = this.ctx.createAnalyser()
    this.inputAnalyser.fftSize = 2048
    this.micGain = this.ctx.createGain()
    this.micMute = this.ctx.createGain()
    this.mixBus = this.ctx.createGain()
    this.sbGain = this.ctx.createGain()
    this.masterGain = this.ctx.createGain()
    this.outputAnalyser = this.ctx.createAnalyser()
    this.outputAnalyser.fftSize = 2048

    this.micGain.gain.value = settings.microphoneGain
    this.micMute.gain.value = settings.microphoneMuted ? 0 : 1
    this.sbGain.gain.value = settings.soundboardVolume
    this.masterGain.gain.value = settings.masterVolume

    this.micGain.connect(this.micMute)
    this.micMute.connect(this.mixBus)
    this.sbGain.connect(this.mixBus)
    this.mixBus.connect(this.masterGain)
    this.masterGain.connect(this.outputAnalyser)
    this.outputAnalyser.connect(this.ctx.destination)

    this.inputMeterData = new Float32Array(this.inputAnalyser.fftSize)
    this.outputMeterData = new Float32Array(this.outputAnalyser.fftSize)

    // The context can start suspended (autoplay heuristics); resume explicitly.
    if (this.ctx.state === 'suspended') await this.ctx.resume()

    this.selectedInputDeviceId = settings.selectedInputDeviceId
    this.selectedOutputDeviceId = settings.selectedOutputDeviceId

    // Start the mic first: device *labels* only populate after a successful
    // getUserMedia call (spec §3.4), so enumeration waits for capture.
    // A persisted device that has since vanished falls back to the default
    // rather than leaving the app silent (spec §3.6).
    try {
      await this.startMic(this.selectedInputDeviceId)
    } catch (err) {
      if (this.selectedInputDeviceId !== 'default') {
        this.selectedInputDeviceId = 'default'
        try {
          await this.startMic('default')
          this.emit('inputFallback', {
            message: 'The saved microphone is unavailable — using the default microphone.'
          })
        } catch (err2) {
          this.emit('micError', { message: describeMicError(err2) })
        }
      } else {
        this.emit('micError', { message: describeMicError(err) })
      }
    }

    try {
      await this.applyOutputDevice(this.selectedOutputDeviceId)
    } catch {
      if (this.selectedOutputDeviceId !== 'default') {
        this.selectedOutputDeviceId = 'default'
        try {
          await this.applyOutputDevice('default')
        } catch {
          /* context default remains active */
        }
        this.emit('outputFallback', {
          message: 'The saved output device is unavailable — using the system default output.'
        })
      }
    }

    await this.setLocalMonitorEnabled(settings.localMonitorEnabled)

    // Live device lifecycle (spec §3.6): refresh lists and recover from the
    // selected device disappearing without tearing the graph down.
    this.deviceChangeHandler = () => void this.handleDeviceChange()
    navigator.mediaDevices.addEventListener('devicechange', this.deviceChangeHandler)
  }

  // ------------------------------------------------------------------- mic

  /**
   * (Re)build only the microphone source node; the rest of the graph keeps
   * running (spec §3.6). Throws if capture fails — callers decide fallback.
   */
  private async startMic(deviceId: string): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId === 'default' ? undefined : { exact: deviceId },
        /**
         * REQUIRED (spec §3.2): all three Chromium voice processors must be
         * off. With them on, the echo canceller treats soundboard clips as
         * far-end echo and ducks/mangles the mix, and each stage adds
         * latency. The user controls gain manually via micGain.
         */
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    })

    this.stopMicTracks()
    this.micStream = stream
    this.micSource = this.ctx.createMediaStreamSource(stream)
    // Pre-gain analyser branch for the input meter, plus the mix branch.
    this.micSource.connect(this.inputAnalyser)
    this.micSource.connect(this.micGain)

    // If Windows kills the track (device unplugged / exclusive-mode grab),
    // devicechange usually fires too, but this catches the cases it doesn't.
    for (const track of stream.getAudioTracks()) {
      track.onended = () => void this.recoverInput('Microphone stream ended')
    }
  }

  private stopMicTracks(): void {
    if (this.micSource) {
      try {
        this.micSource.disconnect()
      } catch {
        /* already disconnected */
      }
      this.micSource = null
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.onended = null
        track.stop()
      }
      this.micStream = null
    }
  }

  async setInputDevice(deviceId: string): Promise<void> {
    const previous = this.selectedInputDeviceId
    this.selectedInputDeviceId = deviceId
    try {
      await this.startMic(deviceId)
    } catch (err) {
      this.selectedInputDeviceId = previous
      throw new Error(describeMicError(err))
    }
  }

  private async recoverInput(reason: string): Promise<void> {
    if (this.selectedInputDeviceId === 'default') {
      // Already on default: try to re-acquire it (default device may have
      // switched to another physical mic).
      try {
        await this.startMic('default')
      } catch (err) {
        this.emit('micError', { message: describeMicError(err) })
      }
      return
    }
    this.selectedInputDeviceId = 'default'
    try {
      await this.startMic('default')
      this.emit('inputFallback', {
        message: `${reason} — switched to the default microphone.`
      })
    } catch (err) {
      this.emit('micError', { message: describeMicError(err) })
    }
  }

  // ---------------------------------------------------------------- output

  /**
   * Output routing (spec §3.3). Primary: AudioContext.setSinkId — the
   * supported Chromium mechanism for pointing a Web Audio graph at a
   * non-default device ('' = system default). Fallback (only if setSinkId
   * rejects for a real device): masterGain → MediaStreamAudioDestinationNode
   * → hidden <audio> element → HTMLMediaElement.setSinkId. Slightly more
   * latency, still acceptable.
   */
  private async applyOutputDevice(deviceId: string): Promise<void> {
    const sinkId = deviceId === 'default' ? '' : deviceId

    try {
      await this.ctx.setSinkId(sinkId)
      this.teardownElementFallback()
      return
    } catch (primaryErr) {
      console.warn('[engine] AudioContext.setSinkId failed, trying <audio> fallback', primaryErr)
    }

    // Element fallback: reroute the (post-analyser) mix into a stream and
    // let an invisible <audio> element do the device routing.
    if (!this.fallbackDest) this.fallbackDest = this.ctx.createMediaStreamDestination()
    if (!this.fallbackAudio) {
      this.fallbackAudio = new Audio()
      this.fallbackAudio.srcObject = this.fallbackDest.stream
    }
    await this.fallbackAudio.setSinkId(sinkId)
    if (!this.usingElementFallback) {
      this.outputAnalyser.disconnect(this.ctx.destination)
      this.outputAnalyser.connect(this.fallbackDest)
      // Silence the context's own destination while the element is routing.
      try {
        await this.ctx.setSinkId({ type: 'none' })
      } catch {
        /* not supported: destination keeps playing on default; acceptable */
      }
      this.usingElementFallback = true
    }
    await this.fallbackAudio.play()
  }

  private teardownElementFallback(): void {
    if (!this.usingElementFallback) return
    this.usingElementFallback = false
    if (this.fallbackAudio) this.fallbackAudio.pause()
    try {
      this.outputAnalyser.disconnect(this.fallbackDest!)
    } catch {
      /* not connected */
    }
    try {
      this.outputAnalyser.connect(this.ctx.destination)
    } catch {
      /* already connected */
    }
  }

  async setOutputDevice(deviceId: string): Promise<void> {
    const previous = this.selectedOutputDeviceId
    this.selectedOutputDeviceId = deviceId
    try {
      await this.applyOutputDevice(deviceId)
    } catch (err) {
      this.selectedOutputDeviceId = previous
      try {
        await this.applyOutputDevice(previous)
      } catch {
        /* previous also failed; stay on context default */
      }
      throw new Error(
        `Could not route audio to that output: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  // --------------------------------------------------------------- devices

  async enumerateDevices(): Promise<DeviceLists> {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return {
      inputs: devices.filter((d) => d.kind === 'audioinput'),
      outputs: devices.filter((d) => d.kind === 'audiooutput')
    }
  }

  private async handleDeviceChange(): Promise<void> {
    const lists = await this.enumerateDevices()
    this.emit('devicesChanged', lists)

    // Spec §3.6: if a selected device disappears, fall back to default, keep
    // the graph alive, and notify — never crash or go silently dead.
    if (
      this.selectedInputDeviceId !== 'default' &&
      !lists.inputs.some((d) => d.deviceId === this.selectedInputDeviceId)
    ) {
      await this.recoverInput('The selected microphone was disconnected')
    }

    if (
      this.selectedOutputDeviceId !== 'default' &&
      !lists.outputs.some((d) => d.deviceId === this.selectedOutputDeviceId)
    ) {
      this.selectedOutputDeviceId = 'default'
      try {
        await this.applyOutputDevice('default')
        this.emit('outputFallback', {
          message: 'The selected output device was disconnected — switched to the system default.'
        })
      } catch (err) {
        console.error('[engine] failed to fall back to default output', err)
      }
    }
  }

  getSelectedInputDeviceId(): string {
    return this.selectedInputDeviceId
  }

  getSelectedOutputDeviceId(): string {
    return this.selectedOutputDeviceId
  }

  // --------------------------------------------------------------- controls

  private rampGain(param: AudioParam, value: number): void {
    const t = this.ctx.currentTime
    param.cancelScheduledValues(t)
    param.setValueAtTime(param.value, t)
    param.linearRampToValueAtTime(value, t + CONTROL_RAMP_SECONDS)
  }

  setMicGain(value: number): void {
    this.rampGain(this.micGain.gain, value)
  }

  setSoundboardVolume(value: number): void {
    this.rampGain(this.sbGain.gain, value)
  }

  setMasterVolume(value: number): void {
    this.rampGain(this.masterGain.gain, value)
  }

  setMicMuted(muted: boolean): void {
    this.rampGain(this.micMute.gain, muted ? 0 : 1)
  }

  /**
   * Per-sound volume (0–2). Applies to future plays of this sound and ramps
   * any currently playing instance live, so slider drags are audible.
   */
  setSoundVolume(soundId: string, volume: number): void {
    this.soundVolumes.set(soundId, volume)
    const clip = this.active.get(soundId)
    if (clip) this.rampGain(clip.volume.gain, volume)
  }

  async setLocalMonitorEnabled(enabled: boolean): Promise<void> {
    this.monitorEnabled = enabled
    if (enabled) {
      if (!this.monitorDest) this.monitorDest = this.ctx.createMediaStreamDestination()
      if (!this.monitorAudio) {
        this.monitorAudio = new Audio()
        this.monitorAudio.srcObject = this.monitorDest.stream
      }
      // Monitor taps sbGain only — the user hears their clips, never their own
      // voice echoed back (spec §3.7). Always plays on the system default.
      this.sbGain.connect(this.monitorDest)
      try {
        await this.monitorAudio.setSinkId('')
      } catch {
        /* default sink is fine */
      }
      await this.monitorAudio.play()
    } else {
      if (this.monitorDest) {
        try {
          this.sbGain.disconnect(this.monitorDest)
        } catch {
          /* not connected */
        }
      }
      this.monitorAudio?.pause()
    }
  }

  isLocalMonitorEnabled(): boolean {
    return this.monitorEnabled
  }

  // --------------------------------------------------------------- playback

  /** Decode and cache a clip (spec §3.5: preloaded, never file:// URLs). */
  async cacheSound(soundId: string, bytes: ArrayBuffer): Promise<void> {
    const buffer = await this.ctx.decodeAudioData(bytes)
    this.buffers.set(soundId, buffer)
  }

  /** Validate that bytes decode as audio without caching (import gate, spec §6). */
  async validateAudio(bytes: ArrayBuffer): Promise<boolean> {
    try {
      await this.ctx.decodeAudioData(bytes)
      return true
    } catch {
      return false
    }
  }

  hasSound(soundId: string): boolean {
    return this.buffers.has(soundId)
  }

  evictSound(soundId: string): void {
    this.stop(soundId)
    this.buffers.delete(soundId)
    this.soundVolumes.delete(soundId)
  }

  getDuration(soundId: string): number | null {
    return this.buffers.get(soundId)?.duration ?? null
  }

  /**
   * Play a clip. Retrigger semantics (spec §3.5): if this sound is already
   * playing, its current instance is faded out and it restarts from the top;
   * different sounds overlap freely.
   */
  play(soundId: string): boolean {
    const buffer = this.buffers.get(soundId)
    if (!buffer) return false

    this.stop(soundId) // retrigger: fade out any existing instance

    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    const fade = this.ctx.createGain()
    const volume = this.ctx.createGain()
    volume.gain.value = this.soundVolumes.get(soundId) ?? 1
    source.connect(fade)
    fade.connect(volume)
    volume.connect(this.sbGain)

    const clip: ActiveClip = { source, fade, volume }
    this.active.set(soundId, clip)

    source.onended = () => {
      // Only clean up if this instance is still the current one — a retrigger
      // may already have replaced it in the map.
      if (this.active.get(soundId) === clip) {
        this.active.delete(soundId)
        this.emit('playbackChanged', { soundId, playing: false })
      }
      try {
        fade.disconnect()
        volume.disconnect()
      } catch {
        /* already disconnected */
      }
    }

    source.start()
    this.emit('playbackChanged', { soundId, playing: true })
    return true
  }

  /** Fade a clip to silence over ~8ms and stop it — never an audible pop. */
  private fadeOutAndStop(clip: ActiveClip): void {
    const t = this.ctx.currentTime
    clip.fade.gain.cancelScheduledValues(t)
    clip.fade.gain.setValueAtTime(clip.fade.gain.value, t)
    clip.fade.gain.linearRampToValueAtTime(0, t + STOP_FADE_SECONDS)
    try {
      clip.source.stop(t + STOP_FADE_SECONDS + 0.004)
    } catch {
      /* already stopped */
    }
  }

  stop(soundId: string): void {
    const clip = this.active.get(soundId)
    if (!clip) return
    this.active.delete(soundId)
    this.fadeOutAndStop(clip)
    this.emit('playbackChanged', { soundId, playing: false })
  }

  /** Stop All (spec §3.5): silences every clip; never touches the mic path. */
  stopAll(): void {
    const playing = [...this.active.keys()]
    for (const soundId of playing) this.stop(soundId)
  }

  getPlayingSoundIds(): string[] {
    return [...this.active.keys()]
  }

  // ----------------------------------------------------------------- meters

  /** RMS + peak of the pre-gain mic signal. Poll from rAF for the input meter. */
  getInputLevel(): { rms: number; peak: number } {
    return readLevel(this.inputAnalyser, this.inputMeterData)
  }

  /** RMS + peak of the final mix (post master gain). */
  getOutputLevel(): { rms: number; peak: number } {
    return readLevel(this.outputAnalyser, this.outputMeterData)
  }

  // ---------------------------------------------------------------- teardown

  async destroy(): Promise<void> {
    if (this.deviceChangeHandler) {
      navigator.mediaDevices.removeEventListener('devicechange', this.deviceChangeHandler)
      this.deviceChangeHandler = null
    }
    this.stopAll()
    this.stopMicTracks()
    this.monitorAudio?.pause()
    this.fallbackAudio?.pause()
    await this.ctx.close()
    this.initialized = false
  }

  /** Exposed for the self-test: the shared AudioContext. */
  getContext(): AudioContext {
    return this.ctx
  }
}

function readLevel(
  analyser: AnalyserNode,
  data: Float32Array<ArrayBuffer> | null
): { rms: number; peak: number } {
  if (!data) return { rms: 0, peak: 0 }
  analyser.getFloatTimeDomainData(data)
  let sum = 0
  let peak = 0
  for (let i = 0; i < data.length; i++) {
    const v = data[i]
    sum += v * v
    const abs = Math.abs(v)
    if (abs > peak) peak = abs
  }
  return { rms: Math.sqrt(sum / data.length), peak }
}

function describeMicError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case 'NotFoundError':
        return 'No microphone was found.'
      case 'NotAllowedError':
        return 'Microphone access was denied.'
      case 'NotReadableError':
        return 'The microphone is in use by another application or unavailable.'
      case 'OverconstrainedError':
        return 'The selected microphone is no longer available.'
    }
  }
  return `Microphone error: ${err instanceof Error ? err.message : String(err)}`
}
