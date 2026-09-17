import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron'
import path from 'node:path'
import fsp from 'node:fs/promises'
import type { StoreData } from '../shared/types'
import { ensureDataDirs, getTestClipPath } from './paths'
import { flushStore, loadStore, saveStore } from './store'
import {
  importSounds,
  readExternalFile,
  readSoundFile,
  readSoundImage,
  relinkSound,
  removeSound,
  scanSounds,
  setSoundImage,
  updateSoundMeta
} from './sounds'
import {
  initHotkeys,
  registerBindings,
  releaseHotkeys,
  resumeHotkeys,
  suspendHotkeys
} from './hotkeys'
import {
  cancelCapture,
  captureKey,
  getTransmitState,
  initTransmit,
  releaseAllLatches,
  setLatched,
  setTransmitConfig,
  setTransmitSuspended,
  shutdownTransmit,
  toggleLatch
} from './transmit'
import type { TransmitChannelId } from '../shared/types'

/**
 * Self-test mode (dev tooling): SOUNDBOARD_SELFTEST=1 (or --selftest) makes
 * the renderer run an automated audio-graph check instead of the UI, report
 * results over IPC, and exit. Used to verify the M0 audio spine end-to-end.
 */
const selfTest = process.env.SOUNDBOARD_SELFTEST === '1' || process.argv.includes('--selftest')

/**
 * Screenshot mode (dev tooling): SOUNDBOARD_SCREENSHOT=<path.png> captures
 * the window a few seconds after load and exits. SOUNDBOARD_PAGE picks the
 * page the renderer opens on, and SOUNDBOARD_CLICK=<css selector> clicks an
 * element before capturing (e.g. to open a modal). Used for automated UI
 * verification.
 */
const screenshotPath = process.env.SOUNDBOARD_SCREENSHOT || null
const initialPage = process.env.SOUNDBOARD_PAGE || null
const screenshotClick = process.env.SOUNDBOARD_CLICK || null

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 940,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#101014',
    title: 'Soundboard',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      // Security defaults (spec §1): isolated renderer, no Node in the page,
      // everything goes through the typed contextBridge API in the preload.
      // The preload only uses ipcRenderer/contextBridge/webUtils, all of
      // which work in a sandboxed preload, so the Chromium sandbox stays on.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Never open new Electron windows; external links go to the OS browser.
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  // A file dropped outside the Sounds page dropzone must never navigate the
  // window off the app (the renderer also cancels drops; this is the backstop).
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (!app.isPackaged && devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
  })

  // If the renderer crashes or is killed, its global shortcuts would stay
  // registered and consumed system-wide while doing nothing — release them.
  // The renderer re-registers on its next boot.
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] renderer gone:', details.reason)
    releaseHotkeys()
    // A latched push-to-talk key is physically held down in every other app
    // until something releases it — never leave one behind on a crash.
    shutdownTransmit()
  })

  if (selfTest) {
    // Relay renderer console to stdout so the self-test transcript is visible.
    mainWindow.webContents.on('console-message', (event) => {
      console.log(`[renderer] ${event.message}`)
    })
  }

  if (screenshotPath) {
    const win = mainWindow
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (screenshotClick) {
            await win.webContents.executeJavaScript(
              `document.querySelector(${JSON.stringify(screenshotClick)})?.click()`
            )
            await new Promise((resolve) => setTimeout(resolve, 600))
          }
          const image = await win.webContents.capturePage()
          await fsp.writeFile(screenshotPath, image.toPNG())
          console.log(`SCREENSHOT_SAVED ${screenshotPath}`)
        } catch (err) {
          console.error('screenshot failed:', err)
        }
        app.exit(0)
      }, 3500)
    })
  }

  initHotkeys(mainWindow)
  initTransmit(mainWindow)

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpc(): void {
  ipcMain.handle('store:load', () => loadStore())
  ipcMain.handle('store:save', (_e, partial: Partial<StoreData>) => {
    saveStore(partial)
  })

  ipcMain.handle('sounds:scan', () => scanSounds())
  ipcMain.handle('sounds:import', (_e, paths: string[]) => importSounds(paths))
  ipcMain.handle('sounds:readFile', (_e, id: string) => readSoundFile(id))
  ipcMain.handle('sounds:readExternal', (_e, filePath: string) => readExternalFile(filePath))
  ipcMain.handle('sounds:remove', (_e, id: string) => removeSound(id))
  ipcMain.handle('sounds:relink', (_e, id: string, newPath: string) => relinkSound(id, newPath))
  ipcMain.handle('sounds:updateMeta', (_e, id: string, patch) => updateSoundMeta(id, patch))
  ipcMain.handle('sounds:readImage', (_e, id: string) => readSoundImage(id))
  ipcMain.handle('sounds:pickImage', async (_e, id: string) => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a key image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return setSoundImage(id, result.filePaths[0])
  })
  ipcMain.handle('sounds:pickFiles', async () => {
    if (!mainWindow) return []
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio (mp3, wav)', extensions: ['mp3', 'wav'] }]
    })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle('hotkeys:register', (_e, bindingKeys: string[]) =>
    registerBindings(bindingKeys)
  )
  ipcMain.handle('hotkeys:suspend', () => {
    suspendHotkeys()
    setTransmitSuspended(true)
  })
  ipcMain.handle('hotkeys:resume', () => {
    setTransmitSuspended(false)
    return resumeHotkeys()
  })

  ipcMain.handle('transmit:getState', () => getTransmitState())
  ipcMain.handle('transmit:setConfig', (_e, config: unknown) => setTransmitConfig(config))
  ipcMain.handle('transmit:toggle', (_e, id: TransmitChannelId) => toggleLatch(id))
  ipcMain.handle('transmit:setLatched', (_e, id: TransmitChannelId, on: boolean) =>
    setLatched(id, on)
  )
  ipcMain.handle('transmit:releaseAll', () => {
    releaseAllLatches()
    return getTransmitState()
  })
  ipcMain.handle('transmit:captureKey', () => captureKey())
  ipcMain.handle('transmit:cancelCapture', () => cancelCapture())

  ipcMain.handle('app:readTestClip', async () => {
    const buf = await fsp.readFile(getTestClipPath())
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  })
  ipcMain.handle('app:getLaunchFlags', () => ({ selfTest, initialPage }))

  // Self-test result sink: print a machine-readable report and exit with a
  // meaningful code so scripts/run-selftest.mjs can gate on it.
  ipcMain.on('app:selfTestReport', (_e, report: { ok: boolean }) => {
    console.log(`SELFTEST_RESULT ${JSON.stringify(report)}`)
    flushStore()
    app.exit(report.ok ? 0 : 1)
  })
}

app.whenReady().then(() => {
  /**
   * Permission plumbing (spec §3.4) — REQUIRED, or device enumeration returns
   * unlabeled/empty results, getUserMedia fails, and AudioContext.setSinkId()
   * is rejected with NotAllowedError:
   * - 'media' / 'audioCapture' gate microphone capture.
   * - 'speaker-selection' gates selectAudioOutput/setSinkId output routing.
   * Everything else stays denied.
   */
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(['media', 'speaker-selection'].includes(permission))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    ['media', 'audioCapture', 'speaker-selection'].includes(permission)
  )

  ensureDataDirs()
  const store = loadStore()
  registerIpc()
  createWindow()
  // Latching starts from the persisted config but never from a latched
  // state: the app always boots with every key released.
  setTransmitConfig(store.transmit)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('will-quit', () => {
  // Unregister all global shortcuts on quit (spec §5), release any held
  // push-to-talk key, and flush pending saves.
  releaseHotkeys()
  shutdownTransmit()
  flushStore()
})

app.on('window-all-closed', () => {
  app.quit()
})
