import { contextBridge, ipcRenderer } from 'electron'

const VALID_LISTEN_CHANNELS = new Set([
  'island:state-updated',
  'island:notification-push',
  'island:shortcut-action',
  'island:mode-changed',
  'island:timer-tick',
])

function subscribe(channel: string, callback: (payload: unknown) => void): () => void {
  if (!VALID_LISTEN_CHANNELS.has(channel) || typeof callback !== 'function') {
    return () => {}
  }
  const listener = (_event: Electron.IpcRendererEvent, data: unknown) => {
    callback(data)
  }
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld('lifeflowIsland', {
  getSnapshot: () => ipcRenderer.invoke('island:get-snapshot'),
  sendAiCommand: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('island:ai-command', payload),
  executeQuickAction: (action: Record<string, unknown>) =>
    ipcRenderer.invoke('island:quick-action', action),
  setExpanded: (expanded: boolean, mode?: string) =>
    ipcRenderer.invoke('island:set-expanded', { expanded: Boolean(expanded), mode }),
  setToastMode: (active: boolean) =>
    ipcRenderer.invoke('island:set-toast-mode', { active: Boolean(active) }),
  setMouseIgnore: (ignore: boolean) =>
    ipcRenderer.send('island:set-mouse-ignore', { ignore: Boolean(ignore) }),
  moveBy: (dx: number, dy: number) =>
    ipcRenderer.send('island:move-by', { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
  commitPosition: () => ipcRenderer.invoke('island:commit-position'),
  centerPosition: () => ipcRenderer.invoke('island:center-position'),
  hideIsland: () => ipcRenderer.invoke('island:hide'),
  openMainApp: (deepLinkPath?: string) =>
    ipcRenderer.invoke('island:open-main', { deepLinkPath }),
  getSettings: () => ipcRenderer.invoke('island:get-settings'),
  updateSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('island:update-settings', patch),
  syncNow: () => ipcRenderer.invoke('island:sync-now'),
  timerAction: (action: Record<string, unknown>) =>
    ipcRenderer.invoke('island:timer-action', action),
  getAcademicContext: () => ipcRenderer.invoke('island:academic-context'),
  academicAction: (action: Record<string, unknown>) =>
    ipcRenderer.invoke('island:academic-action', action),
  runStudyAnalyst: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('island:study-analyst', payload),
  updateFocusSettings: (patch: Record<string, unknown>) =>
    ipcRenderer.invoke('island:update-focus-settings', patch),
  clearFocusHistory: () => ipcRenderer.invoke('island:clear-focus-history'),
  onStateUpdated: (cb: (payload: unknown) => void) => subscribe('island:state-updated', cb),
  onNotificationPush: (cb: (payload: unknown) => void) => subscribe('island:notification-push', cb),
  onShortcutAction: (cb: (payload: unknown) => void) => subscribe('island:shortcut-action', cb),
  onModeChanged: (cb: (payload: unknown) => void) => subscribe('island:mode-changed', cb),
  onTimerTick: (cb: (payload: unknown) => void) => subscribe('island:timer-tick', cb),
})
