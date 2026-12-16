import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeTheme,
  screen,
  session,
  type Display,
} from 'electron'
import type { IslandDataService, IslandQuickAction, IslandAiRequest } from './islandDataService'
import type { FocusMonitorSettings } from './focusMonitor'
import type { StudyTimerManager } from './studyTimerManager'
import {
  ISLAND_COMPACT_SIZE,
  ISLAND_EXPANDED_SIZE,
  ISLAND_TOAST_SIZE,
  clampIslandBoundsToWorkArea,
  loadIslandSettings,
  resolveSafeIslandPosition,
  saveIslandSettings,
  snapIslandPositionToEdge,
  type DisplayLike,
  type IslandSettings,
  type IslandShortcuts,
} from './islandSettings'

export const ISLAND_PARTITION = 'persist:lifeflow-island'

export interface IslandNotificationPayload {
  id: string
  title: string
  message: string
  category: string
  deepLink: string
  timestamp: string
}

export interface IslandManagerCallbacks {
  onOpenMainApp: (deepLinkPath?: string) => void
  onSyncNow: () => Promise<void>
  onHydrateSession?: () => Promise<void>
  onQuitApp: () => void
  onLog?: (level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>) => void
}

function toDisplayLike(d: Display): DisplayLike {
  return {
    id: d.id,
    bounds: { ...d.bounds },
    workArea: { ...d.workArea },
    scaleFactor: d.scaleFactor,
  }
}

export class DynamicIslandManager {
  private readonly userDataDir: string
  private readonly islandHtmlPath: string
  private readonly islandPreloadPath: string
  private readonly trayIconPath: string
  private readonly dataService: IslandDataService
  private readonly studyTimer?: StudyTimerManager
  private readonly callbacks: IslandManagerCallbacks

  private settings: IslandSettings
  private islandWindow: BrowserWindow | null = null
  private tray: Tray | null = null
  private expanded = false
  private toastActive = false
  private destroyed = false
  private desktopIntelligenceEnabled = true
  private registeredShortcuts: string[] = []
  private ipcRegistered = false
  private displayListenersAttached = false

  constructor(params: {
    userDataDir: string
    islandHtmlPath: string
    islandPreloadPath: string
    trayIconPath: string
    dataService: IslandDataService
    studyTimer?: StudyTimerManager
    callbacks: IslandManagerCallbacks
  }) {
    this.userDataDir = params.userDataDir
    this.islandHtmlPath = params.islandHtmlPath
    this.islandPreloadPath = params.islandPreloadPath
    this.trayIconPath = params.trayIconPath
    this.dataService = params.dataService
    this.studyTimer = params.studyTimer
    this.callbacks = params.callbacks
    this.settings = loadIslandSettings(this.userDataDir)
  }

  getSettings(): IslandSettings {
    return this.settings
  }

  isEnabled(): boolean {
    return this.settings.enabled
  }

  isExpanded(): boolean {
    return this.expanded
  }

  private log(level: 'info' | 'warn' | 'error', message: string, meta?: Record<string, unknown>): void {
    this.callbacks.onLog?.(level, message, meta)
  }

  start(): void {
    if (this.destroyed) return
    this.setupIslandSessionPermissions()
    this.registerIpcHandlers()
    this.createTray()
    this.createIslandWindow()
    this.registerAllShortcuts()
    this.attachDisplayListeners()
  }

  private setupIslandSessionPermissions(): void {
    const islandSession = session.fromPartition(ISLAND_PARTITION)
    const islandFileOrigin = pathToFileURL(this.islandHtmlPath).href
    islandSession.setPermissionRequestHandler((webContents, permission, callback) => {
      // Only allow microphone ('media') for our local island.html UI
      if (permission === 'media' && webContents.getURL().startsWith(islandFileOrigin)) {
        callback(true)
        return
      }
      callback(false)
    })
  }

  private getCurrentTargetSize(): { width: number; height: number } {
    if (this.expanded) return ISLAND_EXPANDED_SIZE
    if (this.toastActive) return ISLAND_TOAST_SIZE
    return ISLAND_COMPACT_SIZE
  }

  private createIslandWindow(): void {
    if (this.islandWindow && !this.islandWindow.isDestroyed()) return

    const displays = screen.getAllDisplays().map(toDisplayLike)
    const primary = toDisplayLike(screen.getPrimaryDisplay())
    const size = this.getCurrentTargetSize()
    const pos = resolveSafeIslandPosition(this.settings.position, displays, primary, size)

    const win = new BrowserWindow({
      x: pos.x,
      y: pos.y,
      width: size.width,
      height: size.height,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      roundedCorners: false,
      thickFrame: false,
      show: false,
      alwaysOnTop: this.settings.alwaysOnTop,
      webPreferences: {
        preload: this.islandPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInWorker: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        spellcheck: false,
        partition: ISLAND_PARTITION,
      },
    })

    if (this.settings.alwaysOnTop) {
      win.setAlwaysOnTop(true, 'screen-saver')
    }
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })

    // Strict navigation guard: island.html cannot navigate anywhere else
    const allowedFileUrl = pathToFileURL(this.islandHtmlPath).href
    win.webContents.on('will-navigate', (event, navUrl) => {
      if (!navUrl.startsWith(allowedFileUrl)) {
        event.preventDefault()
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-attach-webview', (event) => event.preventDefault())

    win.once('ready-to-show', () => {
      if (this.destroyed || win.isDestroyed()) return
      if (this.settings.enabled && this.settings.visible) {
        win.showInactive()
      }
      this.pushStateUpdate()
    })

    win.on('blur', () => {
      if (this.expanded && !this.destroyed) {
        this.setExpanded(false)
      }
    })

    win.on('closed', () => {
      if (this.islandWindow === win) {
        this.islandWindow = null
      }
    })

    this.islandWindow = win
    void win.loadFile(this.islandHtmlPath)
  }

  private attachDisplayListeners(): void {
    if (this.displayListenersAttached) return
    this.displayListenersAttached = true

    const handleDisplayChange = () => {
      this.repositionSafely()
    }
    screen.on('display-added', handleDisplayChange)
    screen.on('display-removed', handleDisplayChange)
    screen.on('display-metrics-changed', handleDisplayChange)
    nativeTheme.on('updated', () => {
      this.pushStateUpdate()
    })
  }

  repositionSafely(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    const displays = screen.getAllDisplays().map(toDisplayLike)
    const primary = toDisplayLike(screen.getPrimaryDisplay())
    const size = this.getCurrentTargetSize()
    const currentBounds = this.islandWindow.getBounds()
    const pos = resolveSafeIslandPosition(
      this.settings.position ?? { x: currentBounds.x, y: currentBounds.y },
      displays,
      primary,
      size,
    )
    this.islandWindow.setBounds({ x: pos.x, y: pos.y, width: size.width, height: size.height })
  }

  centerOnPrimaryDisplay(): void {
    const primary = toDisplayLike(screen.getPrimaryDisplay())
    const size = this.getCurrentTargetSize()
    const pos = resolveSafeIslandPosition(null, [primary], primary, size)
    this.settings = saveIslandSettings(this.userDataDir, {
      position: { x: pos.x, y: pos.y, displayId: primary.id },
    })
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.setBounds({ x: pos.x, y: pos.y, width: size.width, height: size.height })
    }
  }

  setExpanded(expanded: boolean, mode?: string): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    const prevBounds = this.islandWindow.getBounds()
    const prevCenterX = prevBounds.x + Math.round(prevBounds.width / 2)

    this.expanded = expanded
    if (expanded) {
      this.toastActive = false
    }
    const nextSize = this.getCurrentTargetSize()
    const nearestDisplay = toDisplayLike(screen.getDisplayMatching(prevBounds))

    const targetX = prevCenterX - Math.round(nextSize.width / 2)
    const clamped = clampIslandBoundsToWorkArea(
      { x: targetX, y: prevBounds.y, width: nextSize.width, height: nextSize.height },
      nearestDisplay.workArea,
    )

    if (expanded && !this.islandWindow.isVisible()) {
      this.settings = saveIslandSettings(this.userDataDir, { visible: true })
      this.islandWindow.show()
    }

    this.islandWindow.setBounds({
      x: clamped.x,
      y: clamped.y,
      width: nextSize.width,
      height: nextSize.height,
    })

    if (expanded) {
      this.islandWindow.setIgnoreMouseEvents(false)
      this.islandWindow.focus()
    }

    this.islandWindow.webContents.send('island:mode-changed', {
      expanded: this.expanded,
      toastActive: this.toastActive,
      mode: mode ?? null,
    })
    this.pushStateUpdate()
  }

  setToastMode(active: boolean): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed() || this.expanded) return
    if (this.toastActive === active) return
    this.toastActive = active
    const prevBounds = this.islandWindow.getBounds()
    const prevCenterX = prevBounds.x + Math.round(prevBounds.width / 2)
    const nextSize = this.getCurrentTargetSize()
    const nearestDisplay = toDisplayLike(screen.getDisplayMatching(prevBounds))
    const targetX = prevCenterX - Math.round(nextSize.width / 2)
    const clamped = clampIslandBoundsToWorkArea(
      { x: targetX, y: prevBounds.y, width: nextSize.width, height: nextSize.height },
      nearestDisplay.workArea,
    )
    this.islandWindow.setBounds({
      x: clamped.x,
      y: clamped.y,
      width: nextSize.width,
      height: nextSize.height,
    })
  }

  toggleVisible(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    const nextVisible = !this.islandWindow.isVisible()
    this.settings = saveIslandSettings(this.userDataDir, { visible: nextVisible })
    if (nextVisible) {
      this.repositionSafely()
      this.islandWindow.showInactive()
      this.pushStateUpdate()
    } else {
      this.expanded = false
      this.islandWindow.hide()
    }
    this.refreshTrayMenu()
  }

  showAndFocus(mode?: string): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) {
      this.createIslandWindow()
    }
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    if (!this.settings.visible) {
      this.settings = saveIslandSettings(this.userDataDir, { visible: true })
      this.refreshTrayMenu()
    }
    this.setExpanded(true, mode)
  }

  private resolveTheme(theme: 'light' | 'dark' | 'system'): 'light' | 'dark' {
    if (this.settings.themeMode === 'light') return 'light'
    if (this.settings.themeMode === 'dark') return 'dark'
    if (theme === 'dark') return 'dark'
    if (theme === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
    return 'light'
  }

  moveToPreset(preset: 'top-center' | 'top-left' | 'top-right' | 'bottom-right'): void {
    const primary = toDisplayLike(screen.getPrimaryDisplay())
    const wa = primary.workArea
    const size = this.getCurrentTargetSize()
    let x = wa.x + Math.round((wa.width - size.width) / 2)
    let y = wa.y + 10
    if (preset === 'top-left') {
      x = wa.x + 12
    } else if (preset === 'top-right') {
      x = wa.x + wa.width - size.width - 12
    } else if (preset === 'bottom-right') {
      x = wa.x + wa.width - size.width - 12
      y = wa.y + wa.height - size.height - 12
    }
    const clamped = clampIslandBoundsToWorkArea({ x, y, ...size }, wa)
    this.settings = saveIslandSettings(this.userDataDir, {
      defaultPosition: preset,
      position: { x: clamped.x, y: clamped.y, displayId: primary.id },
    })
    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.setBounds({ x: clamped.x, y: clamped.y, width: size.width, height: size.height })
    }
    this.pushStateUpdate()
  }

  setEnabled(enabled: boolean): void {
    this.settings = saveIslandSettings(this.userDataDir, { enabled, visible: enabled })
    if (enabled) {
      if (!this.islandWindow || this.islandWindow.isDestroyed()) {
        this.createIslandWindow()
      } else {
        this.repositionSafely()
        this.islandWindow.showInactive()
      }
    } else if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.expanded = false
      this.islandWindow.hide()
    }
    this.refreshTrayMenu()
    this.pushStateUpdate()
  }

  pushTimerTick(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed() || !this.studyTimer) return
    this.islandWindow.webContents.send('island:timer-tick', this.studyTimer.getPublicView())
  }

  setDesktopIntelligenceEnabled(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.desktopIntelligenceEnabled === next) return
    this.desktopIntelligenceEnabled = next
    this.pushStateUpdate()
  }

  pushStateUpdate(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    const snapshot = this.dataService.getSnapshot(this.settings.hideSensitivePreviews)
    this.islandWindow.webContents.send('island:state-updated', {
      snapshot,
      resolvedTheme: this.resolveTheme(snapshot.theme),
      settings: this.settings,
      expanded: this.expanded,
      desktopIntelligenceEnabled: this.desktopIntelligenceEnabled,
    })
  }

  pushNotification(payload: IslandNotificationPayload): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return
    if (!this.settings.enabled || !this.settings.visible) return

    const safePayload: IslandNotificationPayload = this.settings.hideSensitivePreviews
      ? {
          ...payload,
          title: 'LifeFlow Reminder',
          message: 'Open LifeFlow to view details',
        }
      : payload

    if (!this.expanded) {
      this.setToastMode(true)
    }
    this.islandWindow.webContents.send('island:notification-push', safePayload)
  }

  updateSettings(
    patch: Partial<IslandSettings> & { shortcuts?: Partial<IslandShortcuts> },
  ): IslandSettings {
    const prevLaunch = this.settings.launchAtStartup
    const prevShortcuts = JSON.stringify(this.settings.shortcuts)
    this.settings = saveIslandSettings(this.userDataDir, patch)

    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      if (patch.alwaysOnTop !== undefined) {
        this.islandWindow.setAlwaysOnTop(
          this.settings.alwaysOnTop,
          this.settings.alwaysOnTop ? 'screen-saver' : 'normal',
        )
      }
      if (patch.visible !== undefined || patch.enabled !== undefined) {
        if (this.settings.visible && this.settings.enabled) {
          this.repositionSafely()
          this.islandWindow.showInactive()
        } else {
          this.expanded = false
          this.islandWindow.hide()
        }
      }
    }

    if (patch.launchAtStartup !== undefined && patch.launchAtStartup !== prevLaunch) {
      this.applyLaunchAtStartup(this.settings.launchAtStartup)
    }

    if (JSON.stringify(this.settings.shortcuts) !== prevShortcuts) {
      this.registerAllShortcuts()
    }

    this.refreshTrayMenu()
    this.pushStateUpdate()
    return this.settings
  }

  applyLaunchAtStartup(enabled: boolean): void {
    if (process.platform !== 'win32') return
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: ['--island-background'],
      })
      this.log('info', 'Updated Windows startup login item', { enabled })
    } catch (err) {
      this.log('warn', 'Failed to update Windows login item settings', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private registerAllShortcuts(): void {
    for (const acc of this.registeredShortcuts) {
      try {
        globalShortcut.unregister(acc)
      } catch {
        // ignore
      }
    }
    this.registeredShortcuts = []

    const entries: Array<[string, () => void]> = [
      [this.settings.shortcuts.toggleVisible, () => this.toggleVisible()],
      [
        this.settings.shortcuts.toggleExpand,
        () => {
          if (!this.islandWindow || this.islandWindow.isDestroyed()) return
          if (!this.islandWindow.isVisible()) {
            this.showAndFocus()
          } else {
            this.setExpanded(!this.expanded)
          }
        },
      ],
      [
        this.settings.shortcuts.focusAi,
        () => {
          this.showAndFocus('ai')
          this.islandWindow?.webContents.send('island:shortcut-action', { action: 'focus-ai' })
        },
      ],
      [
        this.settings.shortcuts.quickNote,
        () => {
          this.showAndFocus('quick-note')
          this.islandWindow?.webContents.send('island:shortcut-action', { action: 'quick-note' })
        },
      ],
      [
        this.settings.shortcuts.quickTask,
        () => {
          this.showAndFocus('quick-task')
          this.islandWindow?.webContents.send('island:shortcut-action', { action: 'quick-task' })
        },
      ],
    ]

    for (const [accelerator, handler] of entries) {
      try {
        const ok = globalShortcut.register(accelerator, handler)
        if (ok) {
          this.registeredShortcuts.push(accelerator)
        } else {
          this.log('warn', 'Global shortcut registration conflict', { accelerator })
        }
      } catch (err) {
        this.log('warn', 'Invalid global shortcut', {
          accelerator,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  private createTray(): void {
    if (this.tray) return
    if (!fs.existsSync(this.trayIconPath)) {
      this.log('warn', 'Tray icon missing', { trayIconPath: this.trayIconPath })
      return
    }
    this.tray = new Tray(this.trayIconPath)
    this.tray.setToolTip('LifeFlow — Dynamic Island & Sync')
    this.tray.on('click', () => {
      this.callbacks.onOpenMainApp()
    })
    this.tray.on('double-click', () => {
      this.callbacks.onOpenMainApp()
    })
    this.refreshTrayMenu()
  }

  refreshTrayMenu(): void {
    if (!this.tray) return
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open LifeFlow',
        click: () => this.callbacks.onOpenMainApp(),
      },
      {
        label: this.expanded ? 'Collapse Dynamic Island' : 'Expand Dynamic Island',
        click: () => this.setExpanded(!this.expanded),
      },
      {
        label: this.settings.visible ? 'Hide Dynamic Island' : 'Show Dynamic Island',
        click: () => this.toggleVisible(),
      },
      {
        label: 'Center Island on Primary Display',
        click: () => this.centerOnPrimaryDisplay(),
      },
      { type: 'separator' },
      {
        label: 'Always on Top',
        type: 'checkbox',
        checked: this.settings.alwaysOnTop,
        click: (item) => {
          this.updateSettings({ alwaysOnTop: item.checked })
        },
      },
      {
        label: 'Snap to Screen Edges',
        type: 'checkbox',
        checked: this.settings.snapToEdge,
        click: (item) => {
          this.updateSettings({ snapToEdge: item.checked })
        },
      },
      {
        label: 'Hide Sensitive Previews',
        type: 'checkbox',
        checked: this.settings.hideSensitivePreviews,
        click: (item) => {
          this.updateSettings({ hideSensitivePreviews: item.checked })
        },
      },
      {
        label: 'Start with Windows (Background)',
        type: 'checkbox',
        checked: this.settings.launchAtStartup,
        click: (item) => {
          this.updateSettings({ launchAtStartup: item.checked })
        },
      },
      { type: 'separator' },
      {
        label: 'Sync Now',
        click: () => {
          void this.callbacks.onSyncNow()
        },
      },
      {
        label: 'Quit LifeFlow',
        click: () => {
          this.callbacks.onQuitApp()
        },
      },
    ])
    this.tray.setContextMenu(menu)
  }

  private assertIslandSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return false
    return event.sender.id === this.islandWindow.webContents.id
  }

  private registerIpcHandlers(): void {
    if (this.ipcRegistered) return
    this.ipcRegistered = true

    ipcMain.handle('island:get-snapshot', async (event) => {
      if (!this.assertIslandSender(event)) return null
      let snapshot = this.dataService.getSnapshot(this.settings.hideSensitivePreviews)
      if (!snapshot.authenticated && this.callbacks.onHydrateSession) {
        await this.callbacks.onHydrateSession().catch(() => {})
        snapshot = this.dataService.getSnapshot(this.settings.hideSensitivePreviews)
      }
      return {
        snapshot,
        resolvedTheme: this.resolveTheme(snapshot.theme),
        settings: this.settings,
        expanded: this.expanded,
        desktopIntelligenceEnabled: this.desktopIntelligenceEnabled,
      }
    })

    ipcMain.handle('island:ai-command', async (event, payload: unknown) => {
      if (!this.assertIslandSender(event)) return { ok: false, error: 'Unauthorized IPC sender' }
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: 'Invalid AI request payload' }
      }
      const res = await this.dataService.sendAiCommand(payload as IslandAiRequest)
      this.pushStateUpdate()
      return res
    })

    ipcMain.handle('island:quick-action', async (event, action: unknown) => {
      if (!this.assertIslandSender(event)) return { ok: false, message: 'Unauthorized IPC sender' }
      if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') {
        return { ok: false, message: 'Invalid quick action' }
      }
      const res = await this.dataService.executeQuickAction(action as IslandQuickAction)
      this.pushStateUpdate()
      return res
    })

    ipcMain.handle('island:set-expanded', (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return
      const obj = (raw ?? {}) as { expanded?: unknown; mode?: unknown }
      this.setExpanded(Boolean(obj.expanded), typeof obj.mode === 'string' ? obj.mode : undefined)
    })

    ipcMain.handle('island:set-toast-mode', (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return
      const obj = (raw ?? {}) as { active?: unknown }
      this.setToastMode(Boolean(obj.active))
    })

    ipcMain.on('island:set-mouse-ignore', (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return
      if (!this.islandWindow || this.islandWindow.isDestroyed()) return
      const obj = (raw ?? {}) as { ignore?: unknown }
      const ignore = Boolean(obj.ignore) && !this.expanded
      this.islandWindow.setIgnoreMouseEvents(ignore, { forward: true })
    })

    ipcMain.on('island:move-by', (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return
      if (!this.islandWindow || this.islandWindow.isDestroyed()) return
      const obj = (raw ?? {}) as { dx?: unknown; dy?: unknown }
      const dx = Math.round(Number(obj.dx) || 0)
      const dy = Math.round(Number(obj.dy) || 0)
      if (dx === 0 && dy === 0) return

      const current = this.islandWindow.getBounds()
      const display = toDisplayLike(screen.getDisplayMatching(current))
      const clamped = clampIslandBoundsToWorkArea(
        { x: current.x + dx, y: current.y + dy, width: current.width, height: current.height },
        display.workArea,
        0,
      )
      this.islandWindow.setBounds({
        x: clamped.x,
        y: clamped.y,
        width: current.width,
        height: current.height,
      })
    })

    ipcMain.handle('island:commit-position', (event) => {
      if (!this.assertIslandSender(event)) return null
      if (!this.islandWindow || this.islandWindow.isDestroyed()) return null
      const current = this.islandWindow.getBounds()
      const display = toDisplayLike(screen.getDisplayMatching(current))
      const finalPos = this.settings.snapToEdge
        ? snapIslandPositionToEdge(current, display.workArea)
        : clampIslandBoundsToWorkArea(current, display.workArea)

      this.islandWindow.setBounds({
        x: finalPos.x,
        y: finalPos.y,
        width: current.width,
        height: current.height,
      })
      this.settings = saveIslandSettings(this.userDataDir, {
        position: { x: finalPos.x, y: finalPos.y, displayId: display.id },
      })
      return this.settings.position
    })

    ipcMain.handle('island:center-position', (event) => {
      if (!this.assertIslandSender(event)) return null
      this.centerOnPrimaryDisplay()
      return this.settings.position
    })

    ipcMain.handle('island:hide', (event) => {
      if (!this.assertIslandSender(event)) return
      this.expanded = false
      this.settings = saveIslandSettings(this.userDataDir, { visible: false })
      if (this.islandWindow && !this.islandWindow.isDestroyed()) {
        this.islandWindow.hide()
      }
      this.refreshTrayMenu()
    })

    ipcMain.handle('island:open-main', (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return
      const obj = (raw ?? {}) as { deepLinkPath?: unknown }
      const deepLink = typeof obj.deepLinkPath === 'string' ? obj.deepLinkPath : undefined
      this.callbacks.onOpenMainApp(deepLink)
    })

    ipcMain.handle('island:get-settings', (event) => {
      if (!this.assertIslandSender(event)) return null
      return this.settings
    })

    ipcMain.handle('island:update-settings', (event, patch: unknown) => {
      if (!this.assertIslandSender(event)) return null
      if (!patch || typeof patch !== 'object') return this.settings
      return this.updateSettings(patch as Partial<IslandSettings>)
    })

    ipcMain.handle('island:sync-now', async (event) => {
      if (!this.assertIslandSender(event)) return
      await this.callbacks.onSyncNow()
      this.pushStateUpdate()
    })

    ipcMain.handle('island:timer-action', async (event, raw: unknown) => {
      if (!this.assertIslandSender(event) || !this.studyTimer) return { ok: false, message: 'Timer unavailable' }
      const obj = (raw ?? {}) as Record<string, unknown>
      const type = String(obj.type || '')
      if (type === 'start') {
        const view = this.studyTimer.start({
          subjectId: typeof obj.subjectId === 'string' ? obj.subjectId : null,
          subjectName: typeof obj.subjectName === 'string' ? obj.subjectName : undefined,
          courseName: typeof obj.courseName === 'string' ? obj.courseName : undefined,
          topic: typeof obj.topic === 'string' ? obj.topic : undefined,
          plannedMinutes: Number(obj.plannedMinutes) || 25,
          mode: obj.mode === 'revision' || obj.mode === 'manual' ? obj.mode : 'focus',
        })
        this.pushTimerTick()
        return { ok: true, timer: view }
      }
      if (type === 'pause') {
        const view = this.studyTimer.pause()
        this.pushTimerTick()
        return { ok: true, timer: view }
      }
      if (type === 'resume') {
        const view = this.studyTimer.resume()
        this.pushTimerTick()
        return { ok: true, timer: view }
      }
      if (type === 'updateNotes') {
        const view = this.studyTimer.updateNotes(String(obj.notes ?? ''))
        return { ok: true, timer: view }
      }
      if (type === 'discard') {
        const view = this.studyTimer.discard()
        this.pushTimerTick()
        return { ok: true, timer: view }
      }
      if (type === 'finish') {
        const res = await this.studyTimer.finish(typeof obj.notes === 'string' ? obj.notes : undefined)
        this.pushStateUpdate()
        return res
      }
      return { ok: false, message: 'Unknown timer action' }
    })

    ipcMain.handle('island:academic-context', async (event) => {
      if (!this.assertIslandSender(event)) return { ok: false, error: 'Unauthorized' }
      return await this.dataService.getAcademicContext()
    })

    ipcMain.handle('island:academic-action', async (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return { ok: false, message: 'Unauthorized' }
      if (!raw || typeof raw !== 'object') return { ok: false, message: 'Invalid payload' }
      const res = await this.dataService.executeAcademicAction(raw as Record<string, unknown>)
      this.pushStateUpdate()
      return res
    })

    ipcMain.handle('island:study-analyst', async (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return { ok: false, error: 'Unauthorized' }
      const obj = (raw ?? {}) as { question?: string; period?: 'daily' | 'weekly' | 'monthly' }
      return await this.dataService.runStudyAnalyst(obj)
    })

    ipcMain.handle('island:update-focus-settings', async (event, raw: unknown) => {
      if (!this.assertIslandSender(event)) return null
      if (!this.desktopIntelligenceEnabled) {
        return { ok: false, error: 'Desktop Intelligence has been disabled by your administrator.' }
      }
      if (!raw || typeof raw !== 'object') return null
      const updated = await this.dataService.updateFocusSettings(raw as Partial<FocusMonitorSettings>)
      this.pushStateUpdate()
      return updated
    })

    ipcMain.handle('island:clear-focus-history', async (event) => {
      if (!this.assertIslandSender(event)) return { ok: false, message: 'Unauthorized' }
      const res = await this.dataService.clearFocusHistory()
      this.pushStateUpdate()
      return res
    })
  }

  destroy(): void {
    this.destroyed = true
    for (const acc of this.registeredShortcuts) {
      try {
        globalShortcut.unregister(acc)
      } catch {
        // ignore
      }
    }
    this.registeredShortcuts = []

    if (this.islandWindow && !this.islandWindow.isDestroyed()) {
      this.islandWindow.destroy()
      this.islandWindow = null
    }
    if (this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }
}
