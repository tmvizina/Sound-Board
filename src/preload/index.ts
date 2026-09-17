import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  Bindings,
  HotkeyRegistrationResult,
  ImportResult,
  Settings,
  SoundInfo,
  SoundMeta,
  StoreData,
  TransmitChannelId,
  TransmitConfig,
  TransmitState
} from '../shared/types'
import type { KeyCombo } from '../shared/keys'

/**
 * Typed contextBridge API (spec §1/§4). This is the only channel between the
 * renderer and the main process; the renderer has no Node access.
 */
const api = {
  store: {
    load: (): Promise<StoreData> => ipcRenderer.invoke('store:load'),
    save: (
      partial: Partial<{
        settings: Partial<Settings>
        bindings: Bindings
        sounds: SoundMeta[]
        transmit: TransmitConfig
      }>
    ): Promise<void> => ipcRenderer.invoke('store:save', partial)
  },

  sounds: {
    scan: (): Promise<SoundInfo[]> => ipcRenderer.invoke('sounds:scan'),
    import: (paths: string[]): Promise<ImportResult> => ipcRenderer.invoke('sounds:import', paths),
    readFile: (id: string): Promise<ArrayBuffer | null> =>
      ipcRenderer.invoke('sounds:readFile', id),
    readExternal: (path: string): Promise<ArrayBuffer | null> =>
      ipcRenderer.invoke('sounds:readExternal', path),
    remove: (id: string): Promise<SoundInfo[]> => ipcRenderer.invoke('sounds:remove', id),
    relink: (id: string, newPath: string): Promise<SoundInfo | null> =>
      ipcRenderer.invoke('sounds:relink', id, newPath),
    updateMeta: (
      id: string,
      patch: Partial<Pick<SoundMeta, 'alias' | 'emoji' | 'imagePath' | 'volume'>>
    ): Promise<SoundInfo | null> => ipcRenderer.invoke('sounds:updateMeta', id, patch),
    pickFiles: (): Promise<string[]> => ipcRenderer.invoke('sounds:pickFiles'),
    pickImage: (id: string): Promise<SoundInfo | null> =>
      ipcRenderer.invoke('sounds:pickImage', id),
    readImage: (id: string): Promise<ArrayBuffer | null> =>
      ipcRenderer.invoke('sounds:readImage', id),
    /**
     * Dropped File objects carry no .path in modern Electron/Chromium;
     * webUtils.getPathForFile is the supported way to resolve them.
     */
    getPathForFile: (file: File): string => webUtils.getPathForFile(file)
  },

  hotkeys: {
    register: (bindingKeys: string[]): Promise<HotkeyRegistrationResult> =>
      ipcRenderer.invoke('hotkeys:register', bindingKeys),
    suspend: (): Promise<void> => ipcRenderer.invoke('hotkeys:suspend'),
    resume: (): Promise<HotkeyRegistrationResult> => ipcRenderer.invoke('hotkeys:resume'),
    onTriggered: (callback: (bindingKey: string) => void): (() => void) => {
      const listener = (_e: unknown, bindingKey: string): void => callback(bindingKey)
      ipcRenderer.on('hotkey:triggered', listener)
      return () => ipcRenderer.removeListener('hotkey:triggered', listener)
    }
  },

  /** Push-to-talk latching (§PTT): see src/main/transmit.ts. */
  transmit: {
    getState: (): Promise<TransmitState> => ipcRenderer.invoke('transmit:getState'),
    setConfig: (config: TransmitConfig): Promise<TransmitState> =>
      ipcRenderer.invoke('transmit:setConfig', config),
    toggle: (id: TransmitChannelId): Promise<TransmitState> =>
      ipcRenderer.invoke('transmit:toggle', id),
    setLatched: (id: TransmitChannelId, on: boolean): Promise<TransmitState> =>
      ipcRenderer.invoke('transmit:setLatched', id, on),
    releaseAll: (): Promise<TransmitState> => ipcRenderer.invoke('transmit:releaseAll'),
    /** Resolves with the next key pressed anywhere, or null (Escape/timeout). */
    captureKey: (): Promise<KeyCombo | null> => ipcRenderer.invoke('transmit:captureKey'),
    cancelCapture: (): Promise<void> => ipcRenderer.invoke('transmit:cancelCapture'),
    onState: (callback: (state: TransmitState) => void): (() => void) => {
      const listener = (_e: unknown, state: TransmitState): void => callback(state)
      ipcRenderer.on('transmit:state', listener)
      return () => ipcRenderer.removeListener('transmit:state', listener)
    },
    onNotice: (
      callback: (notice: { kind: 'info' | 'warn' | 'error'; message: string }) => void
    ): (() => void) => {
      const listener = (_e: unknown, notice: { kind: 'info' | 'warn' | 'error'; message: string }): void =>
        callback(notice)
      ipcRenderer.on('transmit:notice', listener)
      return () => ipcRenderer.removeListener('transmit:notice', listener)
    }
  },

  app: {
    readTestClip: (): Promise<ArrayBuffer> => ipcRenderer.invoke('app:readTestClip'),
    getLaunchFlags: (): Promise<{ selfTest: boolean; initialPage: string | null }> =>
      ipcRenderer.invoke('app:getLaunchFlags'),
    selfTestReport: (report: { ok: boolean; results: unknown }): void =>
      ipcRenderer.send('app:selfTestReport', report)
  }
}

export type SoundboardApi = typeof api

contextBridge.exposeInMainWorld('soundboard', api)
