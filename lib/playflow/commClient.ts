'use client'

export type PlayFlowCommMode = 'voice' | 'video'
export type FloatingCommLayoutMode = 'compact' | 'voice' | 'video'

export interface CommParticipantDTO {
  userId: string
  name: string
  avatar: string | null
  mode: PlayFlowCommMode
  audioEnabled: boolean
  videoEnabled: boolean
  joinedAt: string
  lastSeenAt: string
}

/**
 * Floating Voice & Video Rooms are available ONLY on Web and Windows Desktop (Electron).
 * Never display or enable them inside the Android APK / mobile WebView shell.
 */
export function isPlayFlowCommSupportedClient(): boolean {
  if (typeof window === 'undefined') return false
  const win = window as unknown as {
    Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean }
    LifeFlowAndroid?: unknown
    ReactNativeWebView?: unknown
  }
  if (win.LifeFlowAndroid || win.ReactNativeWebView) return false
  if (win.Capacitor?.isNativePlatform?.() && win.Capacitor?.getPlatform?.() === 'android') {
    return false
  }
  const ua = navigator.userAgent || ''
  if (/lifeflow-android|okhttp/i.test(ua)) return false
  if (/android/i.test(ua) && /;\s*wv\)/i.test(ua)) return false
  return true
}
