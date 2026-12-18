import { NativeModules, PermissionsAndroid, Platform } from 'react-native'
import { ApiHttpError, apiRequest } from '../api/client'
import { mobileConnectionManager } from '../config/connectionManager'

export interface FloatingLauncherStatus {
  enabled: boolean
  snapToEdge: boolean
  overlayGranted: boolean
  notificationGranted: boolean
  serviceRunning: boolean
  visibleActions: {
    note: boolean
    task: boolean
    habit: boolean
    expense: boolean
  }
}

interface NativeFloatingModule {
  getStatus(): Promise<FloatingLauncherStatus>
  openOverlayPermissionSettings(): Promise<boolean>
  updateSettings(patch: Record<string, unknown>): Promise<FloatingLauncherStatus>
  resetPosition(): Promise<boolean>
  syncApiBaseUrl(url: string | null): Promise<boolean>
  drainOfflineQueue(): Promise<string>
  requeueOfflineAction(itemJson: string): Promise<boolean>
}

function getNative(): NativeFloatingModule | null {
  if (Platform.OS !== 'android') return null
  const mod = (NativeModules as { LifeFlowFloatingLauncher?: NativeFloatingModule })
    ?.LifeFlowFloatingLauncher
  return mod ?? null
}

const DEFAULT_STATUS: FloatingLauncherStatus = {
  enabled: false,
  snapToEdge: true,
  overlayGranted: false,
  notificationGranted: true,
  serviceRunning: false,
  visibleActions: { note: true, task: true, habit: true, expense: true },
}

export const floatingLauncher = {
  isSupported(): boolean {
    return Platform.OS === 'android' && getNative() !== null
  },

  async getStatus(): Promise<FloatingLauncherStatus> {
    const mod = getNative()
    if (!mod) return DEFAULT_STATUS
    return await mod.getStatus()
  },

  async openOverlayPermissionSettings(): Promise<boolean> {
    const mod = getNative()
    if (!mod) return false
    return await mod.openOverlayPermissionSettings()
  },

  async requestNotificationPermission(): Promise<boolean> {
    if (Platform.OS !== 'android') return true
    if (typeof Platform.Version === 'number' && Platform.Version < 33) return true
    const res = await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
    )
    return res === PermissionsAndroid.RESULTS.GRANTED
  },

  async updateSettings(patch: {
    enabled?: boolean
    snapToEdge?: boolean
    visibleActions?: Partial<FloatingLauncherStatus['visibleActions']>
  }): Promise<FloatingLauncherStatus> {
    const mod = getNative()
    if (!mod) return DEFAULT_STATUS
    const activeOrigin = mobileConnectionManager.getActiveOriginSync()
    if (activeOrigin) {
      await mod.syncApiBaseUrl(activeOrigin).catch(() => {})
    }
    return await mod.updateSettings(patch)
  },

  async resetPosition(): Promise<boolean> {
    const mod = getNative()
    if (!mod) return false
    return await mod.resetPosition()
  },

  async flushOfflineQueue(): Promise<number> {
    const mod = getNative()
    if (!mod) return 0
    const raw = await mod.drainOfflineQueue()
    let items: Array<{
      apiPath: string
      method: string
      payload: Record<string, unknown>
      idempotencyKey?: string
    }> = []
    try {
      items = JSON.parse(raw)
    } catch {
      return 0
    }
    if (!Array.isArray(items) || items.length === 0) return 0

    let flushed = 0
    for (const item of items) {
      try {
        const headers: Record<string, string> = {}
        if (item.idempotencyKey) {
          headers['X-LifeFlow-Idempotency-Key'] = item.idempotencyKey
        }
        await apiRequest(item.apiPath, {
          method: (item.method as 'POST' | 'PATCH') || 'POST',
          headers,
          body: item.payload,
        })
        flushed++
      } catch (err) {
        // Re-queue transient network or 5xx errors so offline Quick Actions are never dropped
        const isPermanentClientError =
          err instanceof ApiHttpError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429
        if (!isPermanentClientError && typeof mod.requeueOfflineAction === 'function') {
          await mod.requeueOfflineAction(JSON.stringify(item)).catch(() => {})
        }
      }
    }
    return flushed
  },
}
