import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  Menu,
  dialog,
  session,
  shell,
  type MenuItemConstructorOptions,
} from 'electron'
import { autoUpdater } from 'electron-updater'
import { resolveDesktopConfig, type ResolvedDesktopConfig } from './config'
import {
  classifyNavigationTarget,
  DESKTOP_PARTITION,
  getBrowserWindowWebPreferences,
} from './security'

const APP_USER_MODEL_ID = 'com.lifeflow.desktop'
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
  'notifications',
])

let mainWindow: BrowserWindow | null = null
let activeConfig: ResolvedDesktopConfig | null = null
let lastFailedTargetUrl: string | null = null
let updaterInitialized = false
let manualUpdateCheckInFlight = false

function resolveAssetPath(filename: string): string {
  const candidates = [
    path.join(__dirname, '..', 'assets', filename),
    path.join(process.resourcesPath ?? '', 'assets', filename),
  ]

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate
    }
  }

  return path.join(__dirname, '..', 'assets', filename)
}

function getOfflineHtmlFileUrl(offlinePath: string): string {
  return pathToFileURL(offlinePath).href
}

function isOfflinePageUrl(rawUrl: string, offlineFileUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'file:' && `${parsed.origin}${parsed.pathname}` === offlineFileUrl
  } catch {
    return false
  }
}

function navigateToTarget(win: BrowserWindow, targetUrl: string): void {
  if (win.isDestroyed()) return
  lastFailedTargetUrl = null
  void win.loadURL(targetUrl)
}

function loadOfflineScreen(
  win: BrowserWindow,
  offlinePath: string,
  targetUrl: string,
  errorCode: number,
  errorDescription: string,
): void {
  if (win.isDestroyed()) return
  lastFailedTargetUrl = targetUrl

  void win.loadFile(offlinePath, {
    query: {
      target: targetUrl,
      code: String(errorCode),
      reason: errorDescription || 'Unable to reach the LifeFlow server.',
    },
  })
}

function setupSessionSecurityAndDownloads(
  config: ResolvedDesktopConfig,
): void {
  const persistentSession = session.fromPartition(DESKTOP_PARTITION)

  persistentSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission))
    },
  )

  // Support standard file downloads (receipts, exports) through native Save prompt
  persistentSession.on('will-download', (_event, item) => {
    item.once('done', (_doneEvent, state) => {
      if (state === 'interrupted' || state === 'cancelled') {
        console.warn(`[LifeFlow Desktop] Download ${state}: ${item.getFilename()}`)
      }
    })
  })

  // Ensure navigation target origin is pre-logged cleanly in dev
  if (!app.isPackaged) {
    console.info(`[LifeFlow Desktop] Target origin: ${config.appOrigin}`)
  }
}

function createApplicationMenu(config: ResolvedDesktopConfig): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return
            if (lastFailedTargetUrl) {
              navigateToTarget(mainWindow, lastFailedTargetUrl)
            } else {
              mainWindow.webContents.reload()
            }
          },
        },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return
            if (lastFailedTargetUrl) {
              navigateToTarget(mainWindow, lastFailedTargetUrl)
            } else {
              mainWindow.webContents.reloadIgnoringCache()
            }
          },
        },
        { type: 'separator' },
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForUpdates(true)
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Back',
          accelerator: 'Alt+Left',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.canGoBack()) {
              mainWindow.webContents.goBack()
            }
          },
        },
        {
          label: 'Forward',
          accelerator: 'Alt+Right',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.canGoForward()) {
              mainWindow.webContents.goForward()
            }
          },
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForUpdates(true)
          },
        },
        {
          label: 'Release Notes on GitHub',
          click: () => {
            void shell.openExternal(config.releasesUrl)
          },
        },
        { type: 'separator' },
        {
          label: `LifeFlow v${app.getVersion()}`,
          enabled: false,
        },
      ],
    },
  ]

  return Menu.buildFromTemplate(template)
}

function initAutoUpdater(): void {
  if (updaterInitialized || !app.isPackaged) return
  updaterInitialized = true

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  autoUpdater.on('update-available', async (info) => {
    const manual = manualUpdateCheckInFlight
    manualUpdateCheckInFlight = false

    const result = await dialog.showMessageBox(mainWindow ?? undefined as unknown as BrowserWindow, {
      type: 'info',
      buttons: ['Download Update', 'Later'],
      defaultId: 0,
      cancelId: 1,
      title: 'LifeFlow Update Available',
      message: `LifeFlow v${info.version} is available.`,
      detail: 'Download the update in the background? Your current work will not be interrupted.',
    })

    if (result.response === 0) {
      try {
        await autoUpdater.downloadUpdate()
      } catch (err) {
        if (manual) {
          void dialog.showMessageBox({
            type: 'warning',
            title: 'Update Download Failed',
            message: 'Unable to download the update right now.',
            detail: err instanceof Error ? err.message : String(err),
          })
        }
      }
    }
  })

  autoUpdater.on('update-not-available', () => {
    if (!manualUpdateCheckInFlight) return
    manualUpdateCheckInFlight = false
    void dialog.showMessageBox({
      type: 'info',
      title: 'Up to Date',
      message: `You are using the latest version of LifeFlow (v${app.getVersion()}).`,
    })
  })

  autoUpdater.on('update-downloaded', async (info) => {
    const result = await dialog.showMessageBox(mainWindow ?? undefined as unknown as BrowserWindow, {
      type: 'question',
      buttons: ['Restart & Install Now', 'Install on Quit'],
      defaultId: 0,
      cancelId: 1,
      title: 'Update Ready to Install',
      message: `LifeFlow v${info.version} has finished downloading.`,
      detail: 'You can install now or wait until you close LifeFlow.',
    })

    if (result.response === 0) {
      autoUpdater.quitAndInstall(false, true)
    }
  })

  autoUpdater.on('error', (err) => {
    const manual = manualUpdateCheckInFlight
    manualUpdateCheckInFlight = false
    console.warn('[LifeFlow Updater]', err?.message ?? err)

    if (manual) {
      void dialog.showMessageBox({
        type: 'info',
        title: 'Update Check',
        message: 'Could not check for updates right now.',
        detail:
          'No published Windows release update feed was reachable. You can check GitHub Releases from Help -> Release Notes on GitHub.',
      })
    }
  })
}

async function checkForUpdates(manual: boolean): Promise<void> {
  if (!app.isPackaged) {
    if (manual) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Updates in Development Mode',
        message: 'Automatic updates run only in installed production builds of LifeFlow.',
      })
    }
    return
  }

  initAutoUpdater()
  manualUpdateCheckInFlight = manual
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    manualUpdateCheckInFlight = false
    if (manual) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Update Check Failed',
        message: 'Unable to contact the GitHub update feed.',
        detail: err instanceof Error ? err.message : String(err),
      })
    }
  }
}

function createMainWindow(config: ResolvedDesktopConfig): BrowserWindow {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const iconPath = resolveAssetPath(iconFile)
  const preloadPath = path.join(__dirname, 'preload.js')
  const offlinePath = resolveAssetPath('offline.html')
  const offlineFileUrl = getOfflineHtmlFileUrl(offlinePath)

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 600,
    title: 'LifeFlow',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#F4F5FA',
    autoHideMenuBar: true,
    show: true,
    webPreferences: getBrowserWindowWebPreferences(preloadPath),
  })

  // Append a benign desktop marker to the standard Chromium user agent so
  // PushRegistrar disables PWA service-worker offline shell caching inside Electron.
  const baseUa = win.webContents.userAgent.replace(/\sElectron\/[^\s]+/g, '')
  win.webContents.setUserAgent(`${baseUa} LifeFlowDesktop/${app.getVersion()}`)

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (isOfflinePageUrl(targetUrl, offlineFileUrl)) {
      return
    }

    const decision = classifyNavigationTarget(targetUrl, config.appOrigin)
    if (decision.action === 'allow-internal') {
      return
    }

    event.preventDefault()
    if (decision.action === 'open-external') {
      void shell.openExternal(decision.url)
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    const decision = classifyNavigationTarget(url, config.appOrigin)
    if (decision.action === 'allow-internal') {
      navigateToTarget(win, decision.url)
    } else if (decision.action === 'open-external') {
      void shell.openExternal(decision.url)
    }
    return { action: 'deny' }
  })

  win.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return
      // ERR_ABORTED (-3) occurs normally on client redirects or cancelled loads
      if (errorCode === -3) return
      if (validatedURL && isOfflinePageUrl(validatedURL, offlineFileUrl)) return

      const failedUrl =
        validatedURL && validatedURL.startsWith('http') ? validatedURL : config.appUrl
      loadOfflineScreen(win, offlinePath, failedUrl, errorCode, errorDescription)
    },
  )

  win.webContents.on('did-finish-load', () => {
    const currentUrl = win.webContents.getURL()
    if (!isOfflinePageUrl(currentUrl, offlineFileUrl)) {
      lastFailedTargetUrl = null
    }
  })

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null
    }
  })

  navigateToTarget(win, config.appUrl)
  return win
}

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID)
}
app.setName('LifeFlow')

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    activeConfig = resolveDesktopConfig()
    setupSessionSecurityAndDownloads(activeConfig)
    Menu.setApplicationMenu(createApplicationMenu(activeConfig))
    mainWindow = createMainWindow(activeConfig)

    if (app.isPackaged) {
      setTimeout(() => {
        void checkForUpdates(false)
      }, 8000)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && activeConfig) {
        mainWindow = createMainWindow(activeConfig)
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
