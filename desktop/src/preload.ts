/**
 * LifeFlow Desktop Preload Script
 *
 * Exposes ONLY strictly allowlisted read/update/LAN IPC channels via contextBridge.
 * Zero Node.js or arbitrary Electron APIs are exposed to the rendered website.
 */
import { contextBridge, ipcRenderer } from 'electron'

const desktopBridge = {
  getAppInfo: () => ipcRenderer.invoke('lifeflow:desktop:app-info'),
  updates: {
    getState: () => ipcRenderer.invoke('lifeflow:desktop:updates-get'),
    check: () => ipcRenderer.invoke('lifeflow:desktop:updates-check'),
    download: () => ipcRenderer.invoke('lifeflow:desktop:updates-download'),
    install: () => ipcRenderer.invoke('lifeflow:desktop:updates-install'),
    onStateChange: (listener: (state: Record<string, unknown>) => void) => {
      const handler = (_event: unknown, payload: Record<string, unknown>) => {
        listener(payload)
      }
      ipcRenderer.on('lifeflow:desktop:update-state', handler)
      return () => {
        ipcRenderer.removeListener('lifeflow:desktop:update-state', handler)
      }
    },
  },
  lan: {
    getStatus: () => ipcRenderer.invoke('lifeflow:desktop:lan-status'),
    toggle: (enabled: boolean) => ipcRenderer.invoke('lifeflow:desktop:lan-toggle', Boolean(enabled)),
    configureFirewall: () => ipcRenderer.invoke('lifeflow:desktop:lan-firewall'),
    testConnection: () => ipcRenderer.invoke('lifeflow:desktop:lan-test'),
  },
  entertainment: {
    selectLocalMovie: () => ipcRenderer.invoke('lifeflow:desktop:select-local-movie'),
    selectLocalMusic: () => ipcRenderer.invoke('lifeflow:desktop:select-local-music'),
    loadLocalMusicLibrary: () => ipcRenderer.invoke('lifeflow:desktop:load-local-music'),
    removeLocalMusicTrack: (trackKey: string) =>
      ipcRenderer.invoke('lifeflow:desktop:remove-local-music', String(trackKey)),
  },
}

contextBridge.exposeInMainWorld('lifeflowDesktop', desktopBridge)
