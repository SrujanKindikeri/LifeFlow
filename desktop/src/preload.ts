/**
 * LifeFlow Desktop Preload Script
 *
 * Exposes ONLY a read-only notification deep-link listener via contextBridge.
 * Deliberately exposes ZERO Node.js or arbitrary Electron APIs to the rendered website.
 * Running with contextIsolation=true, nodeIntegration=false, sandbox=true ensures
 * the website runs inside the exact same security boundary as a modern browser.
 */
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('lifeflowDesktop', {
  onNotificationNavigate: (
    callback: (payload: { path?: string; notificationId?: string }) => void,
  ) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { path?: string; notificationId?: string },
    ) => {
      if (payload && typeof payload.path === 'string') {
        callback(payload)
      }
    }
    ipcRenderer.on('lifeflow:notification-navigate', listener)
    return () => {
      ipcRenderer.removeListener('lifeflow:notification-navigate', listener)
    }
  },
})
