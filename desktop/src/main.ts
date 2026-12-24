import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  Menu,
  Notification,
  dialog,
  powerMonitor,
  safeStorage,
  session,
  shell,
  type MenuItemConstructorOptions,
} from 'electron'
import { autoUpdater } from 'electron-updater'
import {
  addDaysYmd,
  expandDesktopEventOccurrences,
  formatYmdInTz,
  localDateTimeToUtc,
} from './calendarEngine'
import {
  resolveDesktopBackendCandidates,
  resolveDesktopConfig,
  type ResolvedDesktopConfig,
} from './config'
import { DesktopConnectionManager } from './connectionManager'
import { extractSetCookieList, mergeCookieStrings } from './cookieUtils'
import {
  getDesktopDeviceId,
  isDesktopCategoryEnabled,
  isDesktopWithinQuietHours,
  postDesktopDeliveryAck,
} from './notificationPolicy'
import { loadOrCreateDesktopMasterKey } from './crypto'
import { DesktopLocalBridge } from './localBridge'
import {
  configureWindowsFirewallForPort,
  DesktopControlServer,
  detectLanIpv4Addresses,
} from './lanManager'
import {
  loadDesktopRuntimeSettings,
  resolveBackendRuntimeEnv,
  saveDesktopRuntimeSettings,
  type DesktopRuntimeSettings,
} from './runtimeEnv'
import {
  classifyNavigationTarget,
  DESKTOP_PARTITION,
  getBrowserWindowWebPreferences,
} from './security'
import { DesktopSqliteStore } from './sqliteStore'
import {
  checkBackendHealth,
  findStandaloneDir,
  startStandaloneNextServer,
  type StandaloneServerHandle,
} from './standaloneRunner'
import { DesktopSyncWorker } from './syncWorker'
import { DesktopAgentClient } from './desktopAgent'
import { DesktopFocusMonitor } from './focusMonitor'
import { IslandDataService } from './islandDataService'
import { DynamicIslandManager } from './islandManager'
import { StudyTimerManager } from './studyTimerManager'
import {
  loadRegisteredLocalMusicLibrary,
  removeLocalMusicFromLibrary,
  selectAndRegisterLocalMovie,
  selectAndRegisterLocalMusic,
  stopLocalMediaServer,
} from './localMediaServer'

const APP_USER_MODEL_ID = 'com.lifeflow.desktop'
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'notifications',
  'media',
  'display-capture',
  'fullscreen',
])

const MAX_DESKTOP_LOG_BYTES = 2 * 1024 * 1024

function sanitizeLogUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    return `${u.origin}${u.pathname}`
  } catch {
    return rawUrl.split('?')[0] || rawUrl
  }
}

function writeDesktopLog(
  level: 'info' | 'warn' | 'error',
  message: string,
  meta?: Record<string, unknown>,
): void {
  try {
    const logsDir = path.join(app.getPath('userData'), 'logs')
    fs.mkdirSync(logsDir, { recursive: true })
    const logPath = path.join(logsDir, 'desktop.log')
    try {
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_DESKTOP_LOG_BYTES) {
        const oldPath = path.join(logsDir, 'desktop.old.log')
        if (fs.existsSync(oldPath)) fs.rmSync(oldPath, { force: true })
        fs.renameSync(logPath, oldPath)
      }
    } catch {
      // ignore rotation failure
    }
    const entry = JSON.stringify({
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(meta ? { meta } : {}),
    })
    fs.appendFileSync(logPath, entry + '\n', 'utf8')
  } catch {
    // Never throw from logger
  }
}

process.on('uncaughtException', (err) => {
  writeDesktopLog('error', 'Main process uncaughtException', {
    error: err instanceof Error ? err.message : String(err),
  })
})

process.on('unhandledRejection', (reason) => {
  writeDesktopLog('error', 'Main process unhandledRejection', {
    error: reason instanceof Error ? reason.message : String(reason),
  })
})

let mainWindow: BrowserWindow | null = null
let activeConfig: ResolvedDesktopConfig | null = null
let activeUiUrl: string | null = null
let activeUiOrigin: string | null = null
let lastFailedTargetUrl: string | null = null
let updaterInitialized = false
let manualUpdateCheckInFlight = false
let lastNotifiedUpdateVersion: string | null = null

function formatDesktopUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.includes('ENOSPC')) {
    return 'Not enough free disk space to download the update.'
  }
  if (raw.includes('ERR_INTERNET_DISCONNECTED') || raw.includes('ENOTFOUND') || raw.includes('ETIMEDOUT') || raw.includes('ECONNREFUSED')) {
    return 'Unable to reach GitHub Releases. Check your internet connection.'
  }
  if (raw.includes('404') || raw.includes('No published versions')) {
    return 'No published Windows desktop release found.'
  }
  if (raw.toLowerCase().includes('sha512') || raw.toLowerCase().includes('checksum') || raw.toLowerCase().includes('signature')) {
    return 'Update integrity verification failed. Download discarded.'
  }
  return raw.slice(0, 220) || 'Update check failed.'
}

export interface DesktopUpdateState {
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  isPackaged: boolean
  currentVersion: string
  availableVersion: string | null
  releaseNotes: string | null
  downloadPercent: number
  bytesPerSecond: number
  transferred: number
  total: number
  error: string | null
  lastCheckedAt: string | null
}

let updateState: DesktopUpdateState = {
  status: 'idle',
  isPackaged: false,
  currentVersion: '',
  availableVersion: null,
  releaseNotes: null,
  downloadPercent: 0,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0,
  error: null,
  lastCheckedAt: null,
}

let sqliteStore: DesktopSqliteStore | null = null
let syncWorker: DesktopSyncWorker | null = null
let localBridge: DesktopLocalBridge | null = null
let connectionManager: DesktopConnectionManager | null = null
let standaloneServer: StandaloneServerHandle | null = null
let controlServer: DesktopControlServer | null = null
let activeLanToggleHandler: ((enabled: boolean) => Promise<void>) | null = null
let runtimeSettings: DesktopRuntimeSettings = {
  port: 43921,
  lanModeEnabled: false,
  firewallConfigured: false,
}
let crashRestartCount = 0
let isShuttingDown = false
let isQuitting = false
let islandDataService: IslandDataService | null = null
let islandManager: DynamicIslandManager | null = null
let focusMonitor: DesktopFocusMonitor | null = null
let studyTimerManager: StudyTimerManager | null = null
let desktopAgent: DesktopAgentClient | null = null
const isBackgroundLaunch = process.argv.includes('--island-background')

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
      reason: errorDescription || 'Unable to start local LifeFlow desktop server.',
    },
  })
}

function setupSessionSecurityAndDownloads(uiOrigin: string): void {
  const persistentSession = session.fromPartition(DESKTOP_PARTITION)

  persistentSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_PERMISSIONS.has(permission)
  })

  persistentSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission))
    },
  )

  persistentSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] })
        if (sources.length === 0) {
          callback({})
          return
        }
        callback({
          video: sources[0],
          ...(process.platform === 'win32' ? { audio: 'loopback' } : {}),
        })
      } catch {
        callback({})
      }
    },
    { useSystemPicker: true },
  )

  persistentSession.on('will-download', (_event, item) => {
    item.once('done', (_doneEvent, state) => {
      if (state === 'interrupted' || state === 'cancelled') {
        console.warn(`[LifeFlow Desktop] Download ${state}: ${item.getFilename()}`)
      }
    })
  })

  persistentSession.webRequest.onCompleted((details) => {
    if (
      details.url.includes('/api/auth/logout') &&
      details.statusCode >= 200 &&
      details.statusCode < 400
    ) {
      if (sqliteStore && !sqliteStore.isClosed()) {
        for (const active of sqliteStore.listActiveSessions()) {
          sqliteStore.revokeSessionBySid(active.sid)
        }
      }
      if (activeUiOrigin) {
        void Promise.all([
          persistentSession.cookies.remove(activeUiOrigin, 'lifeflow_session').catch(() => {}),
          persistentSession.cookies.remove(activeUiOrigin, 'lifeflow_refresh').catch(() => {}),
          persistentSession.cookies.remove(activeUiOrigin, 'lifeflow_desktop_sid').catch(() => {}),
        ])
      }
      islandManager?.pushStateUpdate()
    }
    if (details.statusCode >= 500) {
      writeDesktopLog('error', 'HTTP 5xx response', {
        statusCode: details.statusCode,
        method: details.method,
        url: sanitizeLogUrl(details.url),
        resourceType: details.resourceType,
      })
    }
  })

  persistentSession.webRequest.onErrorOccurred((details) => {
    if (details.error === 'net::ERR_ABORTED') return
    writeDesktopLog('error', 'Network request failed', {
      error: details.error,
      method: details.method,
      url: sanitizeLogUrl(details.url),
      resourceType: details.resourceType,
    })
  })

  if (!app.isPackaged) {
    console.info(`[LifeFlow Desktop] Local UI origin: ${uiOrigin}`)
  }
}

function createApplicationMenu(config: ResolvedDesktopConfig): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Sync Now',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => {
            if (syncWorker) void syncWorker.syncNow()
          },
        },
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
          label: 'Service Status & LAN...',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed() && activeUiOrigin) {
              navigateToTarget(mainWindow, `${activeUiOrigin}/app/settings/desktop`)
            }
          },
        },
        {
          label: 'Check for Updates...',
          click: () => {
            void checkForUpdates(true)
          },
        },
        { type: 'separator' },
        {
          label: 'Quit LifeFlow',
          accelerator: 'CmdOrCtrl+Q',
          click: () => {
            isQuitting = true
            app.quit()
          },
        },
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
          label: 'Service Status & LAN...',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed() && activeUiOrigin) {
              navigateToTarget(mainWindow, `${activeUiOrigin}/app/settings/desktop`)
            }
          },
        },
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
          label: `LifeFlow v${app.getVersion()} (Offline-First)`,
          enabled: false,
        },
      ],
    },
  ]

  return Menu.buildFromTemplate(template)
}

function emitUpdateState(): void {
  const payload = {
    ...updateState,
    isPackaged: app.isPackaged,
    currentVersion: app.getVersion(),
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('lifeflow:desktop:update-state', payload)
    } catch {
      // ignore closed webContents
    }
  }
}

async function safeQuitAndInstall(): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged || updateState.status !== 'downloaded') {
    return { ok: false, error: 'No downloaded update ready to install.' }
  }
  await shutdownDesktopServices()
  setImmediate(() => {
    autoUpdater.quitAndInstall(false, true)
  })
  return { ok: true }
}

function initAutoUpdater(): void {
  if (updaterInitialized || !app.isPackaged) return
  updaterInitialized = true

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false

  autoUpdater.on('checking-for-update', () => {
    updateState = {
      ...updateState,
      status: 'checking',
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
      error: null,
      lastCheckedAt: new Date().toISOString(),
    }
    emitUpdateState()
  })

  autoUpdater.on('update-available', (info) => {
    manualUpdateCheckInFlight = false
    const notes =
      typeof info.releaseNotes === 'string'
        ? info.releaseNotes.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 280)
        : null
    updateState = {
      ...updateState,
      status: 'available',
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
      availableVersion: info.version,
      releaseNotes: notes,
      downloadPercent: 0,
      error: null,
      lastCheckedAt: new Date().toISOString(),
    }
    emitUpdateState()

    if (
      Notification.isSupported() &&
      info.version &&
      lastNotifiedUpdateVersion !== info.version &&
      (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isFocused())
    ) {
      lastNotifiedUpdateVersion = info.version
      const n = new Notification({
        title: `LifeFlow v${info.version} Available`,
        body: 'Downloading update in the background. Click to view progress.',
      })
      n.on('click', () => {
        focusAndNavigateNotification('/app/updates')
      })
      n.show()
    }
  })

  autoUpdater.on('download-progress', (progress) => {
    updateState = {
      ...updateState,
      status: 'downloading',
      downloadPercent: Math.round(progress.percent * 10) / 10,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
      error: null,
    }
    emitUpdateState()
  })

  autoUpdater.on('update-not-available', () => {
    updateState = {
      ...updateState,
      status: 'not-available',
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
      availableVersion: null,
      downloadPercent: 0,
      error: null,
      lastCheckedAt: new Date().toISOString(),
    }
    emitUpdateState()
    if (!manualUpdateCheckInFlight) return
    manualUpdateCheckInFlight = false
    void dialog.showMessageBox({
      type: 'info',
      title: 'Up to Date',
      message: `You are using the latest version of LifeFlow (v${app.getVersion()}).`,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    updateState = {
      ...updateState,
      status: 'downloaded',
      availableVersion: info.version,
      downloadPercent: 100,
      error: null,
    }
    emitUpdateState()
    if (
      Notification.isSupported() &&
      info.version &&
      (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || !mainWindow.isFocused())
    ) {
      const n = new Notification({
        title: `LifeFlow v${info.version} Ready to Install`,
        body: 'Click to open LifeFlow and restart to apply the update.',
      })
      n.on('click', () => {
        focusAndNavigateNotification('/app/updates')
      })
      n.show()
    }
  })

  autoUpdater.on('error', (err) => {
    const manual = manualUpdateCheckInFlight
    manualUpdateCheckInFlight = false
    const msg = formatDesktopUpdateError(err)
    updateState = {
      ...updateState,
      status: 'error',
      error: msg,
    }
    emitUpdateState()
    writeDesktopLog('warn', 'Desktop updater error', { errorMessage: msg })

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

async function checkForUpdates(manual: boolean): Promise<DesktopUpdateState> {
  updateState = {
    ...updateState,
    isPackaged: app.isPackaged,
    currentVersion: app.getVersion(),
  }
  if (!app.isPackaged) {
    updateState = {
      ...updateState,
      status: 'not-available',
      lastCheckedAt: new Date().toISOString(),
    }
    if (manual) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Updates in Development Mode',
        message: 'Automatic updates run only in installed production builds of LifeFlow.',
      })
    }
    return updateState
  }

  initAutoUpdater()
  manualUpdateCheckInFlight = manual
  updateState = {
    ...updateState,
    status: 'checking',
    error: null,
    lastCheckedAt: new Date().toISOString(),
  }
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    manualUpdateCheckInFlight = false
    const msg = err instanceof Error ? err.message : String(err)
    updateState = {
      ...updateState,
      status: 'error',
      error: msg,
    }
    if (manual) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Update Check Failed',
        message: 'Unable to contact the GitHub update feed.',
        detail: msg,
      })
    }
  }
  return updateState
}

function createMainWindow(
  targetUrl: string,
  allowedOrigin: string,
  options?: { deferLoad?: boolean; show?: boolean },
): BrowserWindow {
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const iconPath = resolveAssetPath(iconFile)
  const preloadPath = path.join(__dirname, 'preload.js')
  const offlinePath = resolveAssetPath('offline.html')
  const offlineFileUrl = getOfflineHtmlFileUrl(offlinePath)
  const loadingPath = resolveAssetPath('loading.html')
  const loadingFileUrl = getOfflineHtmlFileUrl(loadingPath)

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 600,
    title: 'LifeFlow',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    show: options?.show !== false,
    webPreferences: getBrowserWindowWebPreferences(preloadPath),
  })

  const baseUa = win.webContents.userAgent.replace(/\sElectron\/[^\s]+/g, '')
  win.webContents.setUserAgent(`${baseUa} LifeFlowDesktop/${app.getVersion()}`)

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  win.webContents.on('will-navigate', (event, navUrl) => {
    if (isOfflinePageUrl(navUrl, offlineFileUrl) || isOfflinePageUrl(navUrl, loadingFileUrl)) {
      return
    }

    const decision = classifyNavigationTarget(navUrl, allowedOrigin)
    if (decision.action === 'allow-internal') {
      return
    }

    event.preventDefault()
    if (decision.action === 'open-external') {
      void shell.openExternal(decision.url)
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    const decision = classifyNavigationTarget(url, allowedOrigin)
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
      if (errorCode === -3) return
      if (
        validatedURL &&
        (isOfflinePageUrl(validatedURL, offlineFileUrl) ||
          isOfflinePageUrl(validatedURL, loadingFileUrl))
      ) {
        return
      }

      const failedUrl =
        validatedURL && validatedURL.startsWith('http') ? validatedURL : targetUrl
      writeDesktopLog('error', 'Renderer did-fail-load', {
        url: sanitizeLogUrl(failedUrl),
        errorCode,
        errorDescription,
      })
      loadOfflineScreen(win, offlinePath, failedUrl, errorCode, errorDescription)
    },
  )

  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    // 2 = warning, 3 = error in Electron console-message
    if (level >= 2) {
      writeDesktopLog(level >= 3 ? 'error' : 'warn', 'Renderer console message', {
        message: String(message).slice(0, 500),
        line,
        source: sanitizeLogUrl(String(sourceId || '')),
      })
    }
  })

  win.webContents.on('render-process-gone', (_event, details) => {
    writeDesktopLog('error', 'Renderer process gone', {
      reason: details.reason,
      exitCode: details.exitCode,
    })
  })

  win.webContents.on('did-finish-load', () => {
    const currentUrl = win.webContents.getURL()
    if (!isOfflinePageUrl(currentUrl, offlineFileUrl) && !isOfflinePageUrl(currentUrl, loadingFileUrl)) {
      lastFailedTargetUrl = null
      if (currentUrl.startsWith(allowedOrigin)) {
        void hydrateSessionFromMainCookie()
      }
    }
  })

  win.on('focus', () => {
    if (connectionManager) {
      void connectionManager.ensureFresh({ maxAgeMs: 60_000 })
    }
    if (syncWorker) void syncWorker.syncNow()
    void hydrateSessionFromMainCookie(true)
  })

  win.on('close', (event) => {
    if (!isQuitting && islandManager?.isEnabled()) {
      event.preventDefault()
      win.hide()
    }
  })

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null
    }
  })

  if (options?.deferLoad && fs.existsSync(loadingPath)) {
    void win.loadFile(loadingPath)
  } else {
    navigateToTarget(win, targetUrl)
  }
  return win
}

async function hydrateSessionFromMainCookie(forceRefresh = false): Promise<void> {
  if (!sqliteStore || sqliteStore.isClosed() || !activeUiOrigin) return
  if (!forceRefresh && sqliteStore.getActiveSession()) return
  try {
    const persistentSession = session.fromPartition(DESKTOP_PARTITION)
    const cookies = await persistentSession.cookies.get({ url: activeUiOrigin })
    if (!cookies || cookies.length === 0) return
    const hasSessionCookie = cookies.some(
      (c) =>
        c.name === 'lifeflow_session' ||
        c.name === 'lifeflow_desktop_sid' ||
        c.name === 'lifeflow_refresh',
    )
    if (!hasSessionCookie) return

    let cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
    const targetOrigin = connectionManager?.getActiveOrigin() || activeUiOrigin
    let res = await fetch(`${targetOrigin}/api/auth/me`, {
      headers: { Cookie: cookieHeader, Accept: 'application/json' },
    })

    // If short-lived access session expired while Keep Me Signed In refresh cookie is valid,
    // exchange the refresh token to restore the authenticated session seamlessly.
    if (res.status === 401 && cookies.some((c) => c.name === 'lifeflow_refresh')) {
      const refreshRes = await fetch(`${targetOrigin}/api/auth/refresh`, {
        method: 'POST',
        headers: { Cookie: cookieHeader, Accept: 'application/json' },
      })
      if (refreshRes.ok) {
        const setCookies = extractSetCookieList(refreshRes.headers)
        if (setCookies.length > 0) {
          cookieHeader = mergeCookieStrings(cookieHeader, setCookies)
        }
        res = await fetch(`${targetOrigin}/api/auth/me`, {
          headers: { Cookie: cookieHeader, Accept: 'application/json' },
        })
      }
    }

    if (res.status === 401) {
      for (const active of sqliteStore.listActiveSessions()) {
        sqliteStore.revokeSessionBySid(active.sid)
      }
      islandManager?.pushStateUpdate()
      return
    }

    if (!res.ok) return
    const data = (await res.json().catch(() => ({}))) as { user?: Record<string, unknown> }
    const u = data.user
    const userId = String(u?._id ?? u?.userId ?? '').trim()
    if (!u || !userId) return

    sqliteStore.createOrUpdateSession({
      sid: `desktop_web_${userId}`,
      user: {
        userId,
        lifeFlowId: String(u.lifeFlowId ?? ''),
        name: String(u.name ?? 'LifeFlow User'),
        email: String(u.email ?? ''),
        role: typeof u.role === 'string' ? u.role : undefined,
        currency: typeof u.currency === 'string' ? u.currency : 'INR',
        timezone: typeof u.timezone === 'string' ? u.timezone : 'Asia/Kolkata',
        appearancePreferences:
          u.appearancePreferences && typeof u.appearancePreferences === 'object'
            ? (u.appearancePreferences as Record<string, unknown>)
            : undefined,
        notificationPreferences:
          u.notificationPreferences && typeof u.notificationPreferences === 'object'
            ? (u.notificationPreferences as Record<string, unknown>)
            : undefined,
      },
      remoteCookieHeader: cookieHeader,
    })
    islandManager?.pushStateUpdate()
    if (syncWorker) void syncWorker.syncNow()
  } catch {
    // Best-effort session reuse
  }
}

async function initOfflineDesktopServices(config: ResolvedDesktopConfig): Promise<{
  targetUrl: string
  allowedOrigin: string
}> {
  const userDataDir = app.getPath('userData')
  const logsDir = path.join(userDataDir, 'logs')
  fs.mkdirSync(logsDir, { recursive: true })

  runtimeSettings = loadDesktopRuntimeSettings(userDataDir)
  const runtimeEnv = resolveBackendRuntimeEnv({
    userDataDir,
    isPackaged: app.isPackaged,
    safeStorage,
  })

  const masterKey = loadOrCreateDesktopMasterKey(userDataDir, safeStorage)
  const dbPath = path.join(userDataDir, 'lifeflow-offline.db')

  const candidates = resolveDesktopBackendCandidates({
    isPackaged: app.isPackaged,
    userDataDir,
    port: runtimeSettings.port,
    includeLanCandidates: runtimeSettings.lanModeEnabled,
  })
  connectionManager = new DesktopConnectionManager({
    candidates,
    fallbackOrigin: config.appUrl,
  })
  const activeRemoteOrigin = !config.isLoopback
    ? config.appOrigin
    : `http://127.0.0.1:${runtimeSettings.port}`

  sqliteStore = new DesktopSqliteStore(dbPath, masterKey)
  syncWorker = new DesktopSyncWorker({
    store: sqliteStore,
    remoteOrigin: activeRemoteOrigin,
    onNetworkUnavailable: (failedOrigin) =>
      connectionManager ? connectionManager.handleNetworkFailure(failedOrigin) : Promise.resolve(null),
    onNotificationsSynced: () => {
      runDesktopNotificationTick?.()
      islandManager?.pushStateUpdate()
    },
  })
  focusMonitor = new DesktopFocusMonitor({
    userDataDir,
    store: sqliteStore,
    getRemoteOrigin: () => connectionManager?.getActiveOrigin() || activeRemoteOrigin,
    isMainWindowActive: () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()),
    onStateChange: () => {
      islandManager?.pushStateUpdate()
    },
  })
  focusMonitor.start()
  powerMonitor.on('suspend', () => focusMonitor?.setScreenLockedOrSuspended(true))
  powerMonitor.on('resume', () => focusMonitor?.setScreenLockedOrSuspended(false))
  powerMonitor.on('lock-screen', () => focusMonitor?.setScreenLockedOrSuspended(true))
  powerMonitor.on('unlock-screen', () => focusMonitor?.setScreenLockedOrSuspended(false))

  studyTimerManager = new StudyTimerManager({
    userDataDir,
    store: sqliteStore,
    syncWorker,
    getRemoteOrigin: () => connectionManager?.getActiveOrigin() || activeRemoteOrigin,
    onTickOrChange: () => {
      islandManager?.pushTimerTick()
    },
    onSessionCompleted: () => {
      focusMonitor?.recordCompletedSession()
      islandManager?.pushNotification({
        id: `study_done_${Date.now()}`,
        title: 'Study session saved',
        message: 'Synced with Study Analytics',
        category: 'academic',
        deepLink: '/app/academic',
        timestamp: new Date().toISOString(),
      })
    },
  })

  islandDataService = new IslandDataService({
    store: sqliteStore,
    syncWorker,
    remoteOrigin: activeRemoteOrigin,
    connectionManager,
    focusMonitor,
    studyTimer: studyTimerManager,
  })
  islandManager = new DynamicIslandManager({
    userDataDir,
    islandHtmlPath: resolveAssetPath('island.html'),
    islandPreloadPath: path.join(__dirname, 'islandPreload.js'),
    trayIconPath: resolveAssetPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    dataService: islandDataService,
    studyTimer: studyTimerManager,
    callbacks: {
      onOpenMainApp: (deepLinkPath) => {
        if (deepLinkPath) {
          focusAndNavigateNotification(deepLinkPath)
          return
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore()
          if (!mainWindow.isVisible()) mainWindow.show()
          mainWindow.focus()
        } else if (activeUiUrl && activeUiOrigin) {
          mainWindow = createMainWindow(activeUiUrl, activeUiOrigin)
        }
      },
      onSyncNow: async () => {
        if (syncWorker) await syncWorker.syncNow()
      },
      onHydrateSession: async () => {
        await hydrateSessionFromMainCookie()
      },
      onQuitApp: () => {
        isQuitting = true
        app.quit()
      },
      onLog: writeDesktopLog,
    },
  })
  islandManager.start()

  desktopAgent = new DesktopAgentClient({
    store: sqliteStore,
    callbacks: {
      getOrigin: () => connectionManager?.getActiveOrigin() || activeRemoteOrigin,
      getAgentVersion: () => app.getVersion(),
      getLastSyncAt: () => syncWorker?.getState().lastSyncedAt ?? null,
      isSystemHealthEnabled: () => Boolean(islandManager?.getSettings().systemHealthEnabled),
      getIslandState: () => {
        const s = islandManager?.getSettings()
        return {
          enabled: s?.enabled ?? true,
          visible: s?.visible ?? true,
          expanded: islandManager?.isExpanded() ?? false,
          defaultPosition: s?.defaultPosition ?? 'top-center',
          position: s?.position ?? null,
          alwaysOnTop: s?.alwaysOnTop ?? true,
          snapToEdge: s?.snapToEdge ?? true,
          launchAtStartup: s?.launchAtStartup ?? false,
          shortcut: s?.shortcuts.toggleExpand ?? 'CommandOrControl+Shift+Space',
          themeMode: s?.themeMode ?? 'follow',
          density: s?.density ?? 'compact',
          visibleSections: s?.visibleSections ?? ['today', 'focus', 'study', 'tasks', 'ai'],
        }
      },
      getMonitoringState: () => {
        const fs = focusMonitor?.getSettings()
        const ds = focusMonitor?.getDailyState()
        const tv = studyTimerManager?.getPublicView()
        const adminDisabled = focusMonitor?.isAdminDisabled() ?? false
        return {
          desktopFocusEnabled: adminDisabled ? false : (fs?.desktopFocusEnabled ?? false),
          websiteTrackingEnabled: adminDisabled ? false : (fs?.websiteTrackingEnabled ?? false),
          trackingPaused: adminDisabled ? true : (fs?.trackingPaused ?? false),
          systemHealthEnabled: adminDisabled ? false : (islandManager?.getSettings().systemHealthEnabled ?? false),
          currentApp: adminDisabled ? null : (ds?.lastSampleApp ?? null),
          currentCategory: adminDisabled ? null : (ds?.lastSampleCategory ?? null),
          isIdle: adminDisabled ? false : (ds?.isIdle ?? false),
          timerStatus: tv?.status ?? 'idle',
          timerSubject: tv?.subjectName ?? null,
          timerElapsedSeconds: tv?.elapsedSeconds ?? 0,
        }
      },
      onGlobalEnabledChange: (enabled) => {
        focusMonitor?.setAdminDisabled(!enabled)
        islandManager?.setDesktopIntelligenceEnabled(enabled)
      },
      executeCommand: async (cmd) => {
        const p = cmd.params || {}
        switch (cmd.commandType) {
          case 'show_island':
            islandManager?.updateSettings({ enabled: true, visible: true })
            return { visible: true }
          case 'hide_island':
            islandManager?.updateSettings({ visible: false })
            return { visible: false }
          case 'expand_island':
            islandManager?.showAndFocus(typeof p.mode === 'string' ? p.mode : undefined)
            return { expanded: true }
          case 'collapse_island':
            islandManager?.setExpanded(false)
            return { expanded: false }
          case 'reset_island_position':
            islandManager?.centerOnPrimaryDisplay()
            return { reset: true }
          case 'move_island':
            if (
              p.preset === 'top-center' ||
              p.preset === 'top-left' ||
              p.preset === 'top-right' ||
              p.preset === 'bottom-right'
            ) {
              islandManager?.moveToPreset(p.preset)
              return { preset: p.preset }
            }
            return { ok: true }
          case 'change_appearance':
            islandManager?.updateSettings({
              ...(p.themeMode ? { themeMode: p.themeMode as 'follow' | 'light' | 'dark' } : {}),
              ...(p.density ? { density: p.density as 'compact' | 'comfortable' } : {}),
            })
            return { updated: true }
          case 'change_sections':
            if (Array.isArray(p.visibleSections)) {
              islandManager?.updateSettings({ visibleSections: p.visibleSections.map(String) })
            }
            return { updated: true }
          case 'start_focus':
            studyTimerManager?.start({
              subjectId: typeof p.subjectId === 'string' ? p.subjectId : null,
              subjectName: typeof p.subjectName === 'string' ? p.subjectName : 'General Study',
              plannedMinutes: Number(p.plannedMinutes) || 25,
            })
            islandManager?.pushTimerTick()
            return { timerStatus: 'running' }
          case 'pause_focus':
            studyTimerManager?.pause()
            islandManager?.pushTimerTick()
            return { timerStatus: 'paused' }
          case 'resume_focus':
            studyTimerManager?.resume()
            islandManager?.pushTimerTick()
            return { timerStatus: 'running' }
          case 'stop_focus':
            return await (studyTimerManager?.finish() ?? Promise.resolve({ ok: false }))
          case 'pause_monitoring':
            focusMonitor?.saveSettings({ trackingPaused: true })
            return { trackingPaused: true }
          case 'resume_monitoring':
            focusMonitor?.saveSettings({ trackingPaused: false })
            return { trackingPaused: false }
          case 'update_preferences':
            if (p.island && typeof p.island === 'object') {
              islandManager?.updateSettings(p.island as Record<string, unknown>)
            }
            if (p.focus && typeof p.focus === 'object') {
              focusMonitor?.saveSettings(p.focus as Record<string, unknown>)
            }
            return { updated: true }
          case 'refresh_analytics':
            if (syncWorker) await syncWorker.syncNow()
            await focusMonitor?.syncToServer()
            islandManager?.pushStateUpdate()
            return { refreshed: true }
          default:
            throw new Error(`Unsupported command: ${cmd.commandType}`)
        }
      },
    },
  })
  desktopAgent.start()
  localBridge = new DesktopLocalBridge({
    store: sqliteStore,
    syncWorker,
    remoteOrigin: activeRemoteOrigin,
    connectionManager,
    updateHandlers: {
      getState: () => ({
        ...updateState,
        isPackaged: app.isPackaged,
        currentVersion: app.getVersion(),
      }),
      check: async () => (await checkForUpdates(false)) as unknown as Record<string, unknown>,
      download: async () => {
        if (!app.isPackaged) return { ...updateState, error: 'Downloads only run in packaged builds.' }
        initAutoUpdater()
        await autoUpdater.downloadUpdate()
        return { ...updateState }
      },
      install: async () => await safeQuitAndInstall(),
    },
    notificationHandlers: {
      getStatus: () => {
        const active = sqliteStore?.getActiveSession()
        const supported = Notification.isSupported()
        const deviceId = active ? getDesktopDeviceId(active.userId) : null
        const deviceRegistered = Boolean(active && syncWorker?.isDeviceRegisteredForUser(active.userId))
        return {
          supported,
          osStatus: supported ? 'granted' : 'unsupported',
          deviceRegistered,
          deviceId,
        }
      },
      optIn: async () => {
        const supported = Notification.isSupported()
        if (!supported) {
          return {
            ok: false,
            supported: false,
            osStatus: 'unsupported',
            deviceRegistered: false,
            deviceId: null,
          }
        }
        const res = syncWorker
          ? await syncWorker.registerDesktopDeviceNow()
          : { ok: false, deviceId: null }
        return {
          ok: res.ok,
          supported: true,
          osStatus: 'granted',
          deviceRegistered: res.ok,
          deviceId: res.deviceId,
        }
      },
      syncNow: async () => {
        if (syncWorker) {
          await syncWorker.syncNow()
        }
        runDesktopNotificationTick?.()
      },
    },
  })

  const bridgeInfo = await localBridge.start()
  const standaloneDir = findStandaloneDir()

  const startLocalBackend = async (lanEnabled: boolean): Promise<StandaloneServerHandle> => {
    const handle = await startStandaloneNextServer({
      bridgeUrl: bridgeInfo.baseUrl,
      bridgeToken: bridgeInfo.token,
      standaloneDir: standaloneDir ?? undefined,
      preferredPort: runtimeSettings.port,
      lanModeEnabled: lanEnabled,
      controlUrl: controlServer?.getUrl(),
      controlToken: controlServer?.getToken(),
      logsDir,
      runtimeEnv,
      onUnexpectedExit: (code) => {
        if (isShuttingDown) return
        console.error(`[LifeFlow Desktop] Local backend exited unexpectedly (code=${code}).`)
        if (crashRestartCount < 3) {
          crashRestartCount += 1
          setTimeout(() => {
            if (isShuttingDown) return
            void startLocalBackend(runtimeSettings.lanModeEnabled)
              .then((nextHandle) => {
                standaloneServer = nextHandle
                if (mainWindow && !mainWindow.isDestroyed()) {
                  mainWindow.webContents.reload()
                }
              })
              .catch((err) => console.error('[LifeFlow Desktop] Backend recovery failed:', err))
          }, 1_500)
        }
      },
    })
    if (handle.port !== runtimeSettings.port) {
      runtimeSettings = saveDesktopRuntimeSettings(userDataDir, { port: handle.port })
    }
    return handle
  }

  activeLanToggleHandler = async (enabled: boolean) => {
    runtimeSettings = saveDesktopRuntimeSettings(userDataDir, { lanModeEnabled: enabled })
    if (standaloneDir && process.env.LIFEFLOW_REMOTE_DEV_MODE !== '1') {
      if (standaloneServer) {
        await standaloneServer.stop()
        standaloneServer = null
      }
      standaloneServer = await startLocalBackend(enabled)
      activeUiUrl = standaloneServer.uiUrl
      activeUiOrigin = standaloneServer.uiOrigin
    }
  }

  controlServer = new DesktopControlServer({
    getState: () => ({
      lanModeEnabled: runtimeSettings.lanModeEnabled,
      port: standaloneServer?.port ?? runtimeSettings.port,
      firewallConfigured: runtimeSettings.firewallConfigured,
      backendRunning: Boolean(standaloneServer),
      logsDir,
    }),
    onToggleLanMode: async (enabled: boolean) => {
      runtimeSettings = saveDesktopRuntimeSettings(userDataDir, { lanModeEnabled: enabled })
      if (standaloneDir && process.env.LIFEFLOW_REMOTE_DEV_MODE !== '1') {
        if (standaloneServer) {
          await standaloneServer.stop()
          standaloneServer = null
        }
        standaloneServer = await startLocalBackend(enabled)
        activeUiUrl = standaloneServer.uiUrl
        activeUiOrigin = standaloneServer.uiOrigin
      }
    },
    onConfigureFirewall: async (port: number) => {
      const choice = await dialog.showMessageBox(
        mainWindow ?? (undefined as unknown as BrowserWindow),
        {
          type: 'question',
          buttons: ['Allow Private Wi-Fi Access', 'Cancel'],
          defaultId: 0,
          cancelId: 1,
          title: 'Configure Windows Firewall',
          message: `Allow LifeFlow on Private Wi-Fi networks (TCP port ${port})?`,
          detail:
            'Windows may ask for administrator permission to add an inbound Private-network firewall rule. Public networks remain blocked.',
        }
      )
      if (choice.response !== 0) {
        return { ok: false, message: 'Windows Firewall setup cancelled by user.' }
      }
      const res = await configureWindowsFirewallForPort(port)
      if (res.ok) {
        runtimeSettings = saveDesktopRuntimeSettings(userDataDir, { firewallConfigured: true })
      }
      return res
    },
    onGetUpdateState: () => ({
      ...updateState,
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
    }),
    onCheckUpdates: async () => {
      return (await checkForUpdates(false)) as unknown as Record<string, unknown>
    },
    onDownloadUpdate: async () => {
      if (!app.isPackaged) {
        return { ...updateState, error: 'Downloads only run in packaged builds.' }
      }
      initAutoUpdater()
      try {
        await autoUpdater.downloadUpdate()
        return { ...updateState }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        updateState = { ...updateState, status: 'error', error: msg }
        return { ...updateState }
      }
    },
    onInstallUpdate: async () => {
      return await safeQuitAndInstall()
    },
  })
  await controlServer.start()

  const shouldUseLocalStandalone =
    Boolean(standaloneDir) &&
    process.env.LIFEFLOW_REMOTE_DEV_MODE !== '1' &&
    (!app.isPackaged || process.env.LIFEFLOW_FORCE_LOCAL_BACKEND === '1') &&
    (config.isLoopback || process.env.LIFEFLOW_FORCE_LOCAL_BACKEND === '1')

  if (shouldUseLocalStandalone) {
    standaloneServer = await startLocalBackend(runtimeSettings.lanModeEnabled)
    syncWorker.start(30_000)
    startDesktopReminderTicker()
    setTimeout(() => {
      if (syncWorker) void syncWorker.syncNow()
    }, 1_500)

    return {
      targetUrl: standaloneServer.uiUrl,
      allowedOrigin: standaloneServer.uiOrigin,
    }
  }

  syncWorker.start(30_000)
  startDesktopReminderTicker()
  setTimeout(() => {
    if (syncWorker) void syncWorker.syncNow()
  }, 1_500)

  return {
    targetUrl: config.appUrl,
    allowedOrigin: new URL(config.appUrl).origin,
  }
}

let reminderTicker: ReturnType<typeof setInterval> | null = null
let runDesktopNotificationTick: (() => void) | null = null
let pendingDeepLinkPath: string | null = null

function getDesktopNotificationIcon(): string | undefined {
  const candidate = path.join(__dirname, '..', 'assets', 'icon.png')
  return fs.existsSync(candidate) ? candidate : undefined
}

function sanitizeDesktopDeepLink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let candidate = raw.trim()
  if (!candidate) return null
  if (candidate.toLowerCase().startsWith('lifeflow://')) {
    candidate = '/' + candidate.slice('lifeflow://'.length).replace(/^\/+/, '')
  }
  if (candidate.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    return null
  }
  if (!candidate.startsWith('/')) candidate = '/' + candidate
  const pathname = candidate.split('?')[0].split('#')[0]
  if (!pathname.startsWith('/app/') && !pathname.startsWith('/verify/')) {
    return null
  }
  return candidate
}

function focusAndNavigateNotification(rawPath: string): void {
  const safePath = sanitizeDesktopDeepLink(rawPath) ?? '/app/notifications'
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
    if (activeUiOrigin && !mainWindow.webContents.isLoadingMainFrame()) {
      navigateToTarget(mainWindow, `${activeUiOrigin}${safePath}`)
      return
    }
  }
  pendingDeepLinkPath = safePath
}

function startDesktopReminderTicker(): void {
  if (reminderTicker) return
  const runTick = () => {
    if (!sqliteStore || sqliteStore.isClosed()) return
    const active = sqliteStore.getActiveSession()
    if (!active || !Notification.isSupported()) return
    const userId = active.userId
    const tz = active.user.timezone || 'Asia/Kolkata'
    const now = new Date()
    const nowMs = now.getTime()
    const todayYmd = formatYmdInTz(now, tz)
    const fromYmd = addDaysYmd(todayYmd, -1)
    const toYmd = addDaysYmd(todayYmd, 7)

    const calEvents = sqliteStore.listEntities(userId, 'calendarEvent')
    for (const ev of calEvents) {
      const offsets: number[] = Array.isArray(ev.reminderMinutesBefore) ? ev.reminderMinutesBefore : []
      if (offsets.length === 0) continue
      const occs = expandDesktopEventOccurrences(ev, fromYmd, toYmd)
      const startHm = ev.allDay ? '09:00' : String(ev.startTime || '09:00')
      const eventTz = String(ev.timezone || tz)
      for (const occ of occs) {
        const occStart = localDateTimeToUtc(String(occ.date), startHm, eventTz)
        for (const mins of offsets) {
          const triggerMs = occStart.getTime() - Number(mins) * 60_000
          if (nowMs >= triggerMs && nowMs - triggerMs <= 90_000) {
            const cacheKey = `desktop_rem:${ev._id}:${occ.date}:${mins}`
            if (sqliteStore.getCache(userId, cacheKey)) continue
            sqliteStore.setCache(userId, cacheKey, { firedAt: now.toISOString() })
            const notifTitle = `Calendar: ${ev.title}`
            const notifBody = `${occ.date}${ev.startTime ? ` at ${ev.startTime}` : ''}${ev.location ? ` · ${ev.location}` : ''}`
            const notifLink = `/app/calendar?eventId=${encodeURIComponent(String(ev._id))}`
            const notif = new Notification({
              title: notifTitle,
              body: notifBody,
            })
            notif.on('click', () => {
              focusAndNavigateNotification(notifLink)
            })
            notif.show()
            islandManager?.pushNotification({
              id: cacheKey,
              title: notifTitle,
              message: notifBody,
              category: 'calendar',
              deepLink: notifLink,
              timestamp: now.toISOString(),
            })
          }
        }
      }
    }

    // Habit & Routine local reminders
    const habitLogsToday = new Set(
      sqliteStore
        .listEntities(userId, 'habitLog')
        .filter((l) => l.date === todayYmd && (l.completed || l.status === 'completed' || l.status === 'skipped'))
        .map((l) => String(l.habitId)),
    )
    for (const h of sqliteStore.listEntities(userId, 'habit')) {
      if (h.paused || !h.reminderEnabled || habitLogsToday.has(String(h._id))) continue
      const hm = String(h.reminderTime || h.preferredTime || '09:00')
      if (!/^\d{2}:\d{2}$/.test(hm)) continue
      const triggerMs = localDateTimeToUtc(todayYmd, hm, tz).getTime()
      if (nowMs >= triggerMs && nowMs - triggerMs <= 90_000) {
        const cacheKey = `desktop_habit_rem:${h._id}:${todayYmd}:${hm}`
        if (sqliteStore.getCache(userId, cacheKey)) continue
        sqliteStore.setCache(userId, cacheKey, { firedAt: now.toISOString() })
        const notif = new Notification({
          title: `Habit: ${h.icon ?? '⭐'} ${h.name}`,
          body: h.description ? String(h.description) : `Scheduled at ${hm}`,
        })
        notif.on('click', () => {
          focusAndNavigateNotification(`/app/habits?habitId=${encodeURIComponent(String(h._id))}`)
        })
        notif.show()
      }
    }

    for (const r of sqliteStore.listEntities(userId, 'routine')) {
      if (r.paused || !r.reminderEnabled) continue
      const hm = String(r.reminderTime || r.preferredTime || (r.type === 'evening' ? '21:00' : '07:30'))
      if (!/^\d{2}:\d{2}$/.test(hm)) continue
      const triggerMs = localDateTimeToUtc(todayYmd, hm, tz).getTime()
      if (nowMs >= triggerMs && nowMs - triggerMs <= 90_000) {
        const cacheKey = `desktop_routine_rem:${r._id}:${todayYmd}:${hm}`
        if (sqliteStore.getCache(userId, cacheKey)) continue
        sqliteStore.setCache(userId, cacheKey, { firedAt: now.toISOString() })
        const notif = new Notification({
          title: `${r.icon ?? '🌅'} ${r.name}`,
          body: `Time for your ${r.type} routine (${hm})`,
        })
        notif.on('click', () => {
          focusAndNavigateNotification('/app/habits')
        })
        notif.show()
      }
    }

    // Relay unread server notifications to Windows Notification Center (deduplicated by notificationId)
    const prefs = (active.user.notificationPreferences ?? {}) as Record<string, unknown>
    const inQuietHours = isDesktopWithinQuietHours(now, tz, prefs)
    const serverNotifs = sqliteStore.listEntities(userId, 'notification')
    const remoteOrigin = connectionManager?.getActiveOrigin() || ''
    const deviceId = getDesktopDeviceId(userId)

    for (const n of serverNotifs.slice(0, 15)) {
      if (n.read) continue
      const nid = String(n._id ?? '')
      if (!nid) continue
      const cacheKey = `desktop_os_notif:${nid}`
      if (sqliteStore.getCache(userId, cacheKey)) continue
      const notifTarget = n.target as { module?: string } | undefined
      const notifMeta = n.metadata as { isTest?: boolean } | undefined
      const categoryKey = notifTarget?.module ?? (typeof n.type === 'string' ? n.type : 'general')
      const isSecurity = String(n.type ?? '').toLowerCase() === 'security'
      const isTestNotif = notifMeta?.isTest === true
      const allowDesktopPush = prefs?.pushAndInAppEnabled !== false && prefs?.desktopPushEnabled !== false
      if (!isSecurity && (!allowDesktopPush || (!isTestNotif && (inQuietHours || !isDesktopCategoryEnabled(prefs, categoryKey))))) {
        continue
      }
      sqliteStore.setCache(userId, cacheKey, { shownAt: now.toISOString() })

      const targetPath =
        (typeof n.deepLink === 'string' && sanitizeDesktopDeepLink(n.deepLink)) ||
        (n.type === 'task'
          ? '/app/tasks'
          : n.type === 'habit'
            ? '/app/habits'
            : n.type === 'expense'
              ? '/app/expenses'
              : n.type === 'project'
                ? '/app/projects'
                : n.type === 'reminder'
                  ? '/app/calendar'
                  : n.type === 'security'
                    ? '/app/settings/security'
                    : '/app/notifications')

      const osNotif = new Notification({
        title: String(n.title ?? 'LifeFlow'),
        body: String(n.message ?? ''),
        icon: getDesktopNotificationIcon(),
        urgency: isSecurity || n.priority === 'urgent' || n.priority === 'high' ? 'critical' : 'normal',
      })
      osNotif.on('click', () => {
        if (remoteOrigin && active.remoteCookieHeader) {
          void postDesktopDeliveryAck(remoteOrigin, active.remoteCookieHeader, nid, 'clicked', deviceId)
        }
        focusAndNavigateNotification(
          `${targetPath}${targetPath.includes('?') ? '&' : '?'}notifId=${encodeURIComponent(nid)}`,
        )
      })
      osNotif.show()
      islandManager?.pushNotification({
        id: nid,
        title: String(n.title ?? 'LifeFlow'),
        message: String(n.message ?? ''),
        category: categoryKey,
        deepLink: `${targetPath}${targetPath.includes('?') ? '&' : '?'}notifId=${encodeURIComponent(nid)}`,
        timestamp: now.toISOString(),
      })
      if (remoteOrigin && active.remoteCookieHeader) {
        void postDesktopDeliveryAck(remoteOrigin, active.remoteCookieHeader, nid, 'displayed', deviceId)
      }
    }
  }

  runDesktopNotificationTick = runTick
  reminderTicker = setInterval(runTick, 30_000)
  if (typeof reminderTicker.unref === 'function') reminderTicker.unref()
}

async function shutdownDesktopServices(): Promise<void> {
  isShuttingDown = true
  desktopAgent?.stop()
  desktopAgent = null
  studyTimerManager?.destroy()
  studyTimerManager = null
  focusMonitor?.stop()
  focusMonitor = null
  islandManager?.destroy()
  islandManager = null
  islandDataService = null
  if (reminderTicker) {
    clearInterval(reminderTicker)
    reminderTicker = null
  }
  syncWorker?.stop()
  syncWorker = null
  connectionManager = null
  if (controlServer) {
    await controlServer.stop()
    controlServer = null
  }
  if (standaloneServer) {
    await standaloneServer.stop()
    standaloneServer = null
  }
  if (localBridge) {
    await localBridge.stop()
    localBridge = null
  }
  sqliteStore?.close()
  sqliteStore = null
}

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID)
}
app.setName('LifeFlow')

const gotSingleInstanceLock = app.requestSingleInstanceLock()

const startupDeepLinkArg = process.argv.find((arg) => arg.toLowerCase().startsWith('lifeflow://'))
if (startupDeepLinkArg) {
  const safe = sanitizeDesktopDeepLink(startupDeepLinkArg)
  if (safe) pendingDeepLinkPath = safe
}

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('lifeflow', process.execPath, [process.argv[1]])
  } else {
    app.setAsDefaultProtocolClient('lifeflow')
  }

  app.on('open-url', (event, rawUrl) => {
    event.preventDefault()
    const safe = sanitizeDesktopDeepLink(rawUrl)
    if (safe) focusAndNavigateNotification(safe)
  })

  app.on('second-instance', (_event, argv) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      if (!mainWindow.isVisible()) mainWindow.show()
      mainWindow.focus()
    }
    const deepArg = Array.isArray(argv)
      ? argv.find((arg) => typeof arg === 'string' && arg.toLowerCase().startsWith('lifeflow://'))
      : undefined
    if (deepArg) {
      const safe = sanitizeDesktopDeepLink(deepArg)
      if (safe) focusAndNavigateNotification(safe)
    }
  })

  function registerDesktopIpcHandlers(): void {
    const buildLanSnapshot = () => {
      const port = standaloneServer?.port ?? runtimeSettings.port
      const ips = detectLanIpv4Addresses()
      const primaryLanIp = ips[0] ?? null
      const lanUrl = runtimeSettings.lanModeEnabled && primaryLanIp ? `http://${primaryLanIp}:${port}` : null
      const allLanUrls = runtimeSettings.lanModeEnabled ? ips.map((ip) => `http://${ip}:${port}`) : []
      return {
        desktopManaged: true,
        lanModeEnabled: runtimeSettings.lanModeEnabled,
        port,
        primaryLanIp,
        lanUrl,
        allLanUrls,
        firewallConfigured: runtimeSettings.firewallConfigured,
        backendRunning: Boolean(standaloneServer),
      }
    }

    ipcMain.handle('lifeflow:desktop:app-info', () => ({
      isDesktop: true,
      version: app.getVersion(),
      platform: process.platform,
      isPackaged: app.isPackaged,
    }))

    ipcMain.handle('lifeflow:desktop:updates-get', () => ({
      desktopManaged: true,
      ...updateState,
      isPackaged: app.isPackaged,
      currentVersion: app.getVersion(),
    }))

    ipcMain.handle('lifeflow:desktop:updates-check', async () => {
      const next = await checkForUpdates(false)
      return { desktopManaged: true, ...next }
    })

    ipcMain.handle('lifeflow:desktop:updates-download', async () => {
      if (!app.isPackaged) {
        return {
          desktopManaged: true,
          ...updateState,
          currentVersion: app.getVersion(),
          error: 'Downloads only run in packaged builds.',
        }
      }
      initAutoUpdater()
      try {
        await autoUpdater.downloadUpdate()
        return { desktopManaged: true, ...updateState, currentVersion: app.getVersion() }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        updateState = { ...updateState, status: 'error', error: msg }
        emitUpdateState()
        return { desktopManaged: true, ...updateState, currentVersion: app.getVersion() }
      }
    })

    ipcMain.handle('lifeflow:desktop:updates-install', async () => {
      return await safeQuitAndInstall()
    })

    ipcMain.handle('lifeflow:desktop:lan-status', () => buildLanSnapshot())

    ipcMain.handle('lifeflow:desktop:select-local-movie', async () => {
      return await selectAndRegisterLocalMovie(mainWindow)
    })

    ipcMain.handle('lifeflow:desktop:select-local-music', async () => {
      return await selectAndRegisterLocalMusic(mainWindow, app.getPath('userData'))
    })

    ipcMain.handle('lifeflow:desktop:load-local-music', async () => {
      return await loadRegisteredLocalMusicLibrary(app.getPath('userData'))
    })

    ipcMain.handle('lifeflow:desktop:remove-local-music', (_event, trackKey: string) => {
      if (typeof trackKey === 'string' && trackKey.trim()) {
        removeLocalMusicFromLibrary(app.getPath('userData'), trackKey.trim())
      }
      return { ok: true }
    })

    ipcMain.handle('lifeflow:desktop:lan-toggle', async (_event, enabled: boolean) => {
      const nextEnabled = Boolean(enabled)
      if (activeLanToggleHandler) {
        await activeLanToggleHandler(nextEnabled)
      } else {
        runtimeSettings = saveDesktopRuntimeSettings(app.getPath('userData'), {
          lanModeEnabled: nextEnabled,
        })
      }
      return buildLanSnapshot()
    })

    ipcMain.handle('lifeflow:desktop:lan-firewall', async () => {
      const port = standaloneServer?.port ?? runtimeSettings.port
      const res = await configureWindowsFirewallForPort(port)
      if (res.ok) {
        runtimeSettings = saveDesktopRuntimeSettings(app.getPath('userData'), {
          firewallConfigured: true,
        })
      }
      return { ...res, ...buildLanSnapshot() }
    })

    ipcMain.handle('lifeflow:desktop:lan-test', async () => {
      const snap = buildLanSnapshot()
      if (!snap.backendRunning) {
        return {
          ok: false,
          error: 'Local desktop backend is not running in remote-connected mode. Enable local-first backend or run Desktop on localhost.',
          ...snap,
        }
      }
      const targetUrl = snap.lanUrl || `http://127.0.0.1:${snap.port}`
      const t0 = Date.now()
      try {
        const res = await fetch(`${targetUrl}/api/health`, { signal: AbortSignal.timeout(2_500) })
        return {
          ok: res.ok,
          reachableUrl: targetUrl,
          latencyMs: Date.now() - t0,
          error: res.ok ? null : `HTTP ${res.status}`,
          ...snap,
        }
      } catch (err) {
        return {
          ok: false,
          reachableUrl: targetUrl,
          latencyMs: Date.now() - t0,
          error: err instanceof Error ? err.message : 'Connection failed',
          ...snap,
        }
      }
    })
  }

  app.whenReady().then(async () => {
    registerDesktopIpcHandlers()
    activeConfig = resolveDesktopConfig({
      isPackaged: app.isPackaged,
      userDataDir: app.getPath('userData'),
    })
    activeUiUrl = activeConfig.appUrl
    activeUiOrigin = activeConfig.appOrigin
    console.info(
      `[LifeFlow Desktop] Target backend: ${activeConfig.appUrl} (source=${activeConfig.configSource}, https=${activeConfig.isHttps})`,
    )
    writeDesktopLog('info', 'Desktop startup', {
      appUrl: activeConfig.appUrl,
      configSource: activeConfig.configSource,
      isPackaged: app.isPackaged,
    })

    // Show window immediately with LifeFlow loading screen (unless launched in background startup mode)
    setupSessionSecurityAndDownloads(activeUiOrigin)
    Menu.setApplicationMenu(createApplicationMenu(activeConfig))
    mainWindow = createMainWindow(activeUiUrl, activeUiOrigin, {
      deferLoad: true,
      show: !isBackgroundLaunch,
    })

    try {
      const target = await initOfflineDesktopServices(activeConfig)
      activeUiUrl = target.targetUrl
      activeUiOrigin = target.allowedOrigin

      // Short async health check (4s + 1 quick retry) before navigating
      let healthy = await checkBackendHealth(activeUiUrl, 4_000)
      if (!healthy) {
        await new Promise((r) => setTimeout(r, 1_000))
        healthy = await checkBackendHealth(activeUiUrl, 3_500)
      }

      if (mainWindow && !mainWindow.isDestroyed()) {
        if (healthy) {
          const initialUrl = pendingDeepLinkPath
            ? `${activeUiOrigin}${pendingDeepLinkPath}`
            : activeUiUrl
          pendingDeepLinkPath = null
          navigateToTarget(mainWindow, initialUrl)
        } else {
          writeDesktopLog('warn', 'Remote backend unreachable at startup', {
            url: activeUiUrl,
          })
          loadOfflineScreen(
            mainWindow,
            resolveAssetPath('offline.html'),
            activeUiUrl,
            -106,
            'LifeFlow server is temporarily unreachable. Check your internet connection and click Retry.',
          )
        }
      }

      if (app.isPackaged) {
        setTimeout(() => {
          void checkForUpdates(false)
        }, 8000)
        const periodicUpdateTimer = setInterval(() => {
          void checkForUpdates(false)
        }, 4 * 60 * 60 * 1000)
        if (typeof periodicUpdateTimer.unref === 'function') {
          periodicUpdateTimer.unref()
        }
      }
    } catch (err) {
      console.error('[LifeFlow Desktop] Startup failed:', err)
      writeDesktopLog('error', 'Startup failed', {
        error: err instanceof Error ? err.message : String(err),
      })
      if (mainWindow && !mainWindow.isDestroyed()) {
        loadOfflineScreen(
          mainWindow,
          resolveAssetPath('offline.html'),
          activeUiUrl,
          -1,
          err instanceof Error ? err.message : String(err),
        )
      }
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && activeUiUrl && activeUiOrigin) {
        mainWindow = createMainWindow(activeUiUrl, activeUiOrigin)
      }
    })
  })

  app.on('before-quit', () => {
    isQuitting = true
    stopLocalMediaServer()
    void shutdownDesktopServices()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!islandManager?.isEnabled() || isQuitting)) {
      app.quit()
    }
  })
}
