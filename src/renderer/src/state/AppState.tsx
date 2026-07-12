import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { audioEngine, TEST_CLIP_ID } from '../audio/engine'
import { invalidateImages } from './imageCache'
import type { DeviceLists } from '../audio/AudioEngine'
import {
  STOP_ALL_BINDING,
  hasSupportedExtension,
  type Bindings,
  type Settings,
  type SoundInfo
} from '../../../shared/types'

export interface Toast {
  id: number
  kind: 'info' | 'warn' | 'error'
  message: string
}

export interface AppStateValue {
  ready: boolean
  fatalError: string | null

  settings: Settings
  updateSettings: (partial: Partial<Settings>) => Promise<void>

  devices: DeviceLists
  refreshDevices: () => Promise<void>

  sounds: SoundInfo[]
  undecodable: Set<string>
  importPaths: (paths: string[]) => Promise<void>
  importViaPicker: () => Promise<void>
  removeSound: (id: string) => Promise<void>
  relinkSound: (id: string) => Promise<void>
  updateSoundMeta: (
    id: string,
    patch: Partial<Pick<SoundInfo, 'alias' | 'emoji' | 'imagePath'>>
  ) => Promise<void>
  pickImage: (id: string) => Promise<void>

  bindings: Bindings
  assignBinding: (bindingKey: string, soundId: string | null) => Promise<void>
  unavailableHotkeys: Set<string>

  playingSoundIds: Set<string>
  /** Increments on every trigger of a sound (including retriggers) — drives key press animations. */
  playCounts: Record<string, number>
  play: (soundId: string) => void
  playTestClip: () => void
  stopAll: () => void

  toasts: Toast[]
  notify: (kind: Toast['kind'], message: string) => void
  dismissToast: (id: number) => void
}

const AppStateContext = createContext<AppStateValue | null>(null)

export function useAppState(): AppStateValue {
  const value = useContext(AppStateContext)
  if (!value) throw new Error('useAppState outside provider')
  return value
}

let toastCounter = 0

export function AppStateProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [ready, setReady] = useState(false)
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [devices, setDevices] = useState<DeviceLists>({ inputs: [], outputs: [] })
  const [sounds, setSounds] = useState<SoundInfo[]>([])
  const [undecodable, setUndecodable] = useState<Set<string>>(new Set())
  const [bindings, setBindings] = useState<Bindings>({})
  const [unavailableHotkeys, setUnavailableHotkeys] = useState<Set<string>>(new Set())
  const [playingSoundIds, setPlayingSoundIds] = useState<Set<string>>(new Set())
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({})
  const [toasts, setToasts] = useState<Toast[]>([])

  const bindingsRef = useRef<Bindings>({})
  bindingsRef.current = bindings
  const bootRef = useRef(false)

  const notify = useCallback((kind: Toast['kind'], message: string) => {
    const id = ++toastCounter
    setToasts((prev) => [...prev.slice(-4), { id, kind, message }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6500)
  }, [])

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const applyHotkeyResult = useCallback(
    (result: { registered: string[]; unavailable: string[]; stopAllRegistered: boolean }) => {
      setUnavailableHotkeys(new Set(result.unavailable))
      if (result.unavailable.length > 0) {
        notify(
          'warn',
          `${result.unavailable.length} hotkey(s) are in use by another app and are shown as unavailable.`
        )
      }
      if (!result.stopAllRegistered) {
        notify('warn', 'The global Stop All hotkey (Ctrl+Alt+Num0) is in use by another app.')
      }
    },
    [notify]
  )

  const registerHotkeys = useCallback(
    async (nextBindings: Bindings) => {
      try {
        const result = await window.soundboard.hotkeys.register(Object.keys(nextBindings))
        applyHotkeyResult(result)
      } catch (err) {
        notify('error', `Failed to register hotkeys: ${String(err)}`)
      }
    },
    [applyHotkeyResult, notify]
  )

  /** Load one sound's bytes into the engine cache. Returns false on decode failure. */
  const cacheSoundFile = useCallback(async (sound: SoundInfo): Promise<boolean> => {
    const bytes = await window.soundboard.sounds.readFile(sound.id)
    if (!bytes) return false
    try {
      await audioEngine.cacheSound(sound.id, bytes)
      return true
    } catch {
      return false
    }
  }, [])

  // ------------------------------------------------------------------ boot
  useEffect(() => {
    if (bootRef.current) return
    bootRef.current = true
    const offs: Array<() => void> = []

    void (async () => {
      try {
        const store = await window.soundboard.store.load()
        await audioEngine.init(store.settings)

        // The engine may have fallen back if a saved device vanished; keep
        // settings state (and the persisted file) in line with reality.
        const effective: Settings = {
          ...store.settings,
          selectedInputDeviceId: audioEngine.getSelectedInputDeviceId(),
          selectedOutputDeviceId: audioEngine.getSelectedOutputDeviceId()
        }
        setSettings(effective)
        if (
          effective.selectedInputDeviceId !== store.settings.selectedInputDeviceId ||
          effective.selectedOutputDeviceId !== store.settings.selectedOutputDeviceId
        ) {
          await window.soundboard.store.save({
            settings: {
              selectedInputDeviceId: effective.selectedInputDeviceId,
              selectedOutputDeviceId: effective.selectedOutputDeviceId
            }
          })
        }

        setDevices(await audioEngine.enumerateDevices())

        // Bundled test clip for the settings page test-play button.
        try {
          await audioEngine.cacheSound(TEST_CLIP_ID, await window.soundboard.app.readTestClip())
        } catch {
          notify('warn', 'Bundled test clip failed to load.')
        }

        // Preload the sound library (spec §3.5): bytes over IPC, decoded once.
        const scanned = await window.soundboard.sounds.scan()
        setSounds(scanned)
        const bad = new Set<string>()
        await Promise.all(
          scanned
            .filter((s) => !s.missing)
            .map(async (s) => {
              if (!(await cacheSoundFile(s))) bad.add(s.id)
            })
        )
        if (bad.size > 0) {
          setUndecodable(new Set(bad))
          notify('warn', `${bad.size} sound file(s) could not be decoded and are unplayable.`)
        }

        setBindings(store.bindings)
        await registerHotkeys(store.bindings)

        setReady(true)
      } catch (err) {
        console.error('[app] boot failed', err)
        setFatalError(err instanceof Error ? err.message : String(err))
      }
    })()

    // Engine events → UI state
    offs.push(
      audioEngine.on('devicesChanged', (lists) => setDevices(lists)),
      audioEngine.on('inputFallback', (e) => {
        setSettings((s) => (s ? { ...s, selectedInputDeviceId: 'default' } : s))
        void window.soundboard.store.save({ settings: { selectedInputDeviceId: 'default' } })
        notify('warn', e.message)
      }),
      audioEngine.on('outputFallback', (e) => {
        setSettings((s) => (s ? { ...s, selectedOutputDeviceId: 'default' } : s))
        void window.soundboard.store.save({ settings: { selectedOutputDeviceId: 'default' } })
        notify('warn', e.message)
      }),
      audioEngine.on('micError', (e) => notify('error', e.message)),
      audioEngine.on('playbackChanged', ({ soundId, playing }) => {
        setPlayingSoundIds((prev) => {
          const next = new Set(prev)
          if (playing) next.add(soundId)
          else next.delete(soundId)
          return next
        })
        if (playing) {
          setPlayCounts((prev) => ({ ...prev, [soundId]: (prev[soundId] ?? 0) + 1 }))
        }
      })
    )

    // Global hotkeys fired from the main process.
    offs.push(
      window.soundboard.hotkeys.onTriggered((bindingKey) => {
        if (bindingKey === STOP_ALL_BINDING) {
          audioEngine.stopAll()
          return
        }
        const soundId = bindingsRef.current[bindingKey]
        if (soundId) audioEngine.play(soundId)
      })
    )

    // Typing suppression (spec §5): while any text field in this app has
    // focus, global shortcuts are unregistered so keystrokes reach the field.
    const isTypingTarget = (el: EventTarget | null): boolean =>
      el instanceof HTMLElement &&
      (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
    const onFocusIn = (e: FocusEvent): void => {
      if (isTypingTarget(e.target)) void window.soundboard.hotkeys.suspend()
    }
    const onFocusOut = (e: FocusEvent): void => {
      if (isTypingTarget(e.target)) void window.soundboard.hotkeys.resume()
    }
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('focusout', onFocusOut)
    // Alt-tabbing away with a text field still focused must not leave the
    // board dead: resume on window blur, re-suspend if the field regains focus.
    const onWindowBlur = (): void => void window.soundboard.hotkeys.resume()
    const onWindowFocus = (): void => {
      if (isTypingTarget(document.activeElement)) void window.soundboard.hotkeys.suspend()
    }
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('focus', onWindowFocus)
    offs.push(() => {
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('focus', onWindowFocus)
    })

    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // -------------------------------------------------------------- settings

  const updateSettings = useCallback(
    async (partial: Partial<Settings>) => {
      // Apply engine side effects first; only persist what actually took.
      const applied: Partial<Settings> = {}
      try {
        if (partial.selectedInputDeviceId !== undefined) {
          await audioEngine.setInputDevice(partial.selectedInputDeviceId)
          applied.selectedInputDeviceId = partial.selectedInputDeviceId
        }
        if (partial.selectedOutputDeviceId !== undefined) {
          await audioEngine.setOutputDevice(partial.selectedOutputDeviceId)
          applied.selectedOutputDeviceId = partial.selectedOutputDeviceId
        }
      } catch (err) {
        notify('error', err instanceof Error ? err.message : String(err))
      }
      if (partial.microphoneGain !== undefined) {
        audioEngine.setMicGain(partial.microphoneGain)
        applied.microphoneGain = partial.microphoneGain
      }
      if (partial.soundboardVolume !== undefined) {
        audioEngine.setSoundboardVolume(partial.soundboardVolume)
        applied.soundboardVolume = partial.soundboardVolume
      }
      if (partial.masterVolume !== undefined) {
        audioEngine.setMasterVolume(partial.masterVolume)
        applied.masterVolume = partial.masterVolume
      }
      if (partial.microphoneMuted !== undefined) {
        audioEngine.setMicMuted(partial.microphoneMuted)
        applied.microphoneMuted = partial.microphoneMuted
      }
      if (partial.localMonitorEnabled !== undefined) {
        try {
          await audioEngine.setLocalMonitorEnabled(partial.localMonitorEnabled)
          applied.localMonitorEnabled = partial.localMonitorEnabled
        } catch (err) {
          notify('error', `Local monitor failed: ${String(err)}`)
        }
      }

      if (Object.keys(applied).length === 0) return
      setSettings((s) => (s ? { ...s, ...applied } : s))
      await window.soundboard.store.save({ settings: applied })
    },
    [notify]
  )

  const refreshDevices = useCallback(async () => {
    setDevices(await audioEngine.enumerateDevices())
  }, [])

  // ---------------------------------------------------------------- sounds

  const importPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      const valid: string[] = []
      for (const p of paths) {
        const name = p.split(/[\\/]/).pop() ?? p
        if (!hasSupportedExtension(name)) {
          notify('error', `"${name}" was rejected — only .mp3 and .wav files are supported.`)
          continue
        }
        // Decode-validate BEFORE the file is copied/registered (spec §6):
        // a file that won't decode is rejected, never half-added.
        const bytes = await window.soundboard.sounds.readExternal(p)
        if (!bytes) {
          notify('error', `"${name}" could not be read.`)
          continue
        }
        if (!(await audioEngine.validateAudio(bytes))) {
          notify('error', `"${name}" was rejected — the file could not be decoded as audio.`)
          continue
        }
        valid.push(p)
      }
      if (valid.length === 0) return

      const result = await window.soundboard.sounds.import(valid)
      for (const rejection of result.rejected) {
        notify('error', `${rejection.path.split(/[\\/]/).pop()}: ${rejection.reason}`)
      }
      if (result.imported.length > 0) {
        const newSounds = result.imported.map((i) => i.sound)
        setSounds((prev) => [...prev, ...newSounds])
        await Promise.all(newSounds.map((s) => cacheSoundFile(s)))
        notify('info', `Imported ${newSounds.length} sound(s).`)
      }
    },
    [cacheSoundFile, notify]
  )

  const importViaPicker = useCallback(async () => {
    const paths = await window.soundboard.sounds.pickFiles()
    await importPaths(paths)
  }, [importPaths])

  const removeSound = useCallback(
    async (id: string) => {
      audioEngine.evictSound(id)
      const remaining = await window.soundboard.sounds.remove(id)
      setSounds(remaining)
      // Main already dropped this sound's bindings from the store; mirror it
      // locally and re-register so the freed hotkeys release immediately.
      const nextBindings: Bindings = {}
      for (const [key, soundId] of Object.entries(bindingsRef.current)) {
        if (soundId !== id) nextBindings[key] = soundId
      }
      setBindings(nextBindings)
      await registerHotkeys(nextBindings)
    },
    [registerHotkeys]
  )

  const relinkSound = useCallback(
    async (id: string) => {
      const paths = await window.soundboard.sounds.pickFiles()
      if (paths.length === 0) return
      const p = paths[0]
      const bytes = await window.soundboard.sounds.readExternal(p)
      if (!bytes || !(await audioEngine.validateAudio(bytes))) {
        notify('error', 'That file could not be decoded as audio.')
        return
      }
      const updated = await window.soundboard.sounds.relink(id, p)
      if (!updated) {
        notify('error', 'Relink failed.')
        return
      }
      setSounds((prev) => prev.map((s) => (s.id === id ? updated : s)))
      if (await cacheSoundFile(updated)) {
        setUndecodable((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
        notify('info', `Relinked "${updated.alias}".`)
      }
    },
    [cacheSoundFile, notify]
  )

  const updateSoundMeta = useCallback(
    async (id: string, patch: Partial<Pick<SoundInfo, 'alias' | 'emoji' | 'imagePath'>>) => {
      const updated = await window.soundboard.sounds.updateMeta(id, patch)
      if (patch.imagePath === null) invalidateImages(id)
      if (updated) setSounds((prev) => prev.map((s) => (s.id === id ? updated : s)))
    },
    []
  )

  const pickImage = useCallback(async (id: string) => {
    const updated = await window.soundboard.sounds.pickImage(id)
    if (updated) {
      invalidateImages(id)
      setSounds((prev) => prev.map((s) => (s.id === id ? updated : s)))
    }
  }, [])

  // -------------------------------------------------------------- bindings

  const assignBinding = useCallback(
    async (bindingKey: string, soundId: string | null) => {
      const next = { ...bindingsRef.current }
      if (soundId === null) delete next[bindingKey]
      else next[bindingKey] = soundId
      setBindings(next)
      await window.soundboard.store.save({ bindings: next })
      await registerHotkeys(next)
    },
    [registerHotkeys]
  )

  // -------------------------------------------------------------- playback

  const play = useCallback(
    (soundId: string) => {
      if (!audioEngine.play(soundId)) {
        const sound = sounds.find((s) => s.id === soundId)
        if (sound?.missing) notify('warn', `"${sound.alias}" is missing its file.`)
      }
    },
    [notify, sounds]
  )

  const playTestClip = useCallback(() => {
    audioEngine.play(TEST_CLIP_ID)
  }, [])

  const stopAll = useCallback(() => audioEngine.stopAll(), [])

  const value = useMemo<AppStateValue | null>(() => {
    if (!settings) return null
    return {
      ready,
      fatalError,
      settings,
      updateSettings,
      devices,
      refreshDevices,
      sounds,
      undecodable,
      importPaths,
      importViaPicker,
      removeSound,
      relinkSound,
      updateSoundMeta,
      pickImage,
      bindings,
      assignBinding,
      unavailableHotkeys,
      playingSoundIds,
      playCounts,
      play,
      playTestClip,
      stopAll,
      toasts,
      notify,
      dismissToast
    }
  }, [
    ready,
    fatalError,
    settings,
    updateSettings,
    devices,
    refreshDevices,
    sounds,
    undecodable,
    importPaths,
    importViaPicker,
    removeSound,
    relinkSound,
    updateSoundMeta,
    pickImage,
    bindings,
    assignBinding,
    unavailableHotkeys,
    playingSoundIds,
    playCounts,
    play,
    playTestClip,
    stopAll,
    toasts,
    notify,
    dismissToast
  ])

  if (fatalError) {
    return (
      <div style={{ padding: 32 }}>
        <h2>Soundboard failed to start</h2>
        <p style={{ color: 'var(--red)' }}>{fatalError}</p>
      </div>
    )
  }

  if (!value) {
    return <div style={{ padding: 32, color: 'var(--text-dim)' }}>Starting audio engine…</div>
  }

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}
