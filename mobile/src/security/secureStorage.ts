export interface StoredUserSummary {
  userId: string
  publicId: string
  name: string
  email: string
  currency: string
  timezone: string
}

export interface StoredAdminUser {
  adminId: string
  name: string
  email: string
  role: 'super_admin' | 'admin' | 'support' | 'auditor'
}

const KEYS = {
  SESSION_TOKEN: 'lifeflow_session_token',
  REFRESH_TOKEN: 'lifeflow_refresh_token',
  PENDING_AUTH_TOKEN: 'lifeflow_pending_auth_token',
  USER_SUMMARY: 'lifeflow_user_summary',
  ADMIN_TOKEN: 'lifeflow_admin_token',
  ADMIN_USER: 'lifeflow_admin_user',
  SERVER_OVERRIDE_URL: 'lifeflow_server_url_override',
  BIOMETRIC_PREFIX: 'lifeflow_biometric_',
  THEME_OVERRIDE: 'lifeflow_theme_override',
  KEEP_SIGNED_IN: 'lifeflow_keep_signed_in',
  NOTIF_ONBOARDING_PREFIX: 'lifeflow_notif_onboarding_',
  AI_CONV_PREFIX: 'lifeflow_ai_active_conv_',
  MOBILE_DEVICE_ID: 'lifeflow_mobile_device_id',
  PENDING_UPDATE_VERSION: 'lifeflow_pending_update_version',
} as const

// Fallback store when running in pure Node test environments without native SecureStore
const memoryFallback = new Map<string, string>()

interface NativeSecureStoreBridge {
  setItemAsync(key: string, value: string): Promise<void>
  getItemAsync(key: string): Promise<string | null>
  deleteItemAsync(key: string): Promise<void>
}

async function getSecureStoreModule(): Promise<NativeSecureStoreBridge | null> {
  try {
    const rn = await import('react-native')
    const mod = (rn?.NativeModules as { LifeFlowSecureStore?: NativeSecureStoreBridge } | undefined)
      ?.LifeFlowSecureStore
    return mod ?? null
  } catch {
    return null
  }
}

async function setItem(key: string, value: string): Promise<void> {
  const mod = await getSecureStoreModule()
  if (mod?.setItemAsync) {
    await mod.setItemAsync(key, value)
    return
  }
  memoryFallback.set(key, value)
}

async function getItem(key: string): Promise<string | null> {
  const mod = await getSecureStoreModule()
  if (mod?.getItemAsync) {
    return await mod.getItemAsync(key)
  }
  return memoryFallback.get(key) ?? null
}

async function deleteItem(key: string): Promise<void> {
  const mod = await getSecureStoreModule()
  if (mod?.deleteItemAsync) {
    await mod.deleteItemAsync(key)
    return
  }
  memoryFallback.delete(key)
}

export const secureStorage = {
  async setSessionToken(token: string): Promise<void> {
    await setItem(KEYS.SESSION_TOKEN, token)
  },

  async getSessionToken(): Promise<string | null> {
    return getItem(KEYS.SESSION_TOKEN)
  },

  async clearSessionToken(): Promise<void> {
    await deleteItem(KEYS.SESSION_TOKEN)
  },

  async setPendingAuthToken(token: string): Promise<void> {
    await setItem(KEYS.PENDING_AUTH_TOKEN, token)
  },

  async getPendingAuthToken(): Promise<string | null> {
    return getItem(KEYS.PENDING_AUTH_TOKEN)
  },

  async clearPendingAuthToken(): Promise<void> {
    await deleteItem(KEYS.PENDING_AUTH_TOKEN)
  },

  async setUserSummary(user: StoredUserSummary): Promise<void> {
    await setItem(KEYS.USER_SUMMARY, JSON.stringify(user))
  },

  async getUserSummary(): Promise<StoredUserSummary | null> {
    const raw = await getItem(KEYS.USER_SUMMARY)
    if (!raw) return null
    try {
      return JSON.parse(raw) as StoredUserSummary
    } catch {
      return null
    }
  },

  async clearUserSummary(): Promise<void> {
    await deleteItem(KEYS.USER_SUMMARY)
  },

  async setBiometricEnabled(userId: string, enabled: boolean): Promise<void> {
    await setItem(`${KEYS.BIOMETRIC_PREFIX}${userId}`, enabled ? '1' : '0')
  },

  async isBiometricEnabled(userId: string): Promise<boolean> {
    return (await getItem(`${KEYS.BIOMETRIC_PREFIX}${userId}`)) === '1'
  },

  async setServerOverrideUrl(url: string | null): Promise<void> {
    if (!url) {
      await deleteItem(KEYS.SERVER_OVERRIDE_URL)
    } else {
      await setItem(KEYS.SERVER_OVERRIDE_URL, url)
    }
  },

  async getServerOverrideUrl(): Promise<string | null> {
    return getItem(KEYS.SERVER_OVERRIDE_URL)
  },

  async setThemePreference(theme: 'light' | 'dark' | 'system'): Promise<void> {
    await setItem(KEYS.THEME_OVERRIDE, theme)
  },

  async getThemePreference(): Promise<'light' | 'dark' | 'system' | null> {
    const raw = await getItem(KEYS.THEME_OVERRIDE)
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw
    return null
  },

  async setAdminSessionToken(token: string): Promise<void> {
    await setItem(KEYS.ADMIN_TOKEN, token)
  },

  async getAdminSessionToken(): Promise<string | null> {
    return getItem(KEYS.ADMIN_TOKEN)
  },

  async setAdminUser(admin: StoredAdminUser): Promise<void> {
    await setItem(KEYS.ADMIN_USER, JSON.stringify(admin))
  },

  async getAdminUser(): Promise<StoredAdminUser | null> {
    const raw = await getItem(KEYS.ADMIN_USER)
    if (!raw) return null
    try {
      return JSON.parse(raw) as StoredAdminUser
    } catch {
      return null
    }
  },

  async clearAdminCredentials(): Promise<void> {
    await Promise.all([deleteItem(KEYS.ADMIN_TOKEN), deleteItem(KEYS.ADMIN_USER)])
  },

  async setKeepSignedIn(enabled: boolean): Promise<void> {
    await setItem(KEYS.KEEP_SIGNED_IN, enabled ? '1' : '0')
  },

  async setRefreshToken(token: string): Promise<void> {
    await setItem(KEYS.REFRESH_TOKEN, token)
  },

  async getRefreshToken(): Promise<string | null> {
    return getItem(KEYS.REFRESH_TOKEN)
  },

  async clearRefreshToken(): Promise<void> {
    await deleteItem(KEYS.REFRESH_TOKEN)
  },

  async getKeepSignedIn(): Promise<boolean> {
    const val = await getItem(KEYS.KEEP_SIGNED_IN)
    return val === '1'
  },

  async getNotificationOnboardingState(userId: string): Promise<'granted' | 'dismissed' | 'denied' | null> {
    const val = await getItem(`${KEYS.NOTIF_ONBOARDING_PREFIX}${userId}`)
    if (val === 'granted' || val === 'dismissed' || val === 'denied') return val
    return null
  },

  async setNotificationOnboardingState(
    userId: string,
    state: 'granted' | 'dismissed' | 'denied',
  ): Promise<void> {
    await setItem(`${KEYS.NOTIF_ONBOARDING_PREFIX}${userId}`, state)
  },

  async getActiveAiConversationId(userId: string): Promise<string | null> {
    if (!userId) return null
    return getItem(`${KEYS.AI_CONV_PREFIX}${userId}`)
  },

  async setActiveAiConversationId(userId: string, conversationId: string | null): Promise<void> {
    if (!userId) return
    if (conversationId) {
      await setItem(`${KEYS.AI_CONV_PREFIX}${userId}`, conversationId)
    } else {
      await deleteItem(`${KEYS.AI_CONV_PREFIX}${userId}`)
    }
  },

  async getOrCreateMobileDeviceId(): Promise<string> {
    const existing = await getItem(KEYS.MOBILE_DEVICE_ID)
    if (existing) return existing
    const generated = `and-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    await setItem(KEYS.MOBILE_DEVICE_ID, generated)
    return generated
  },

  async getPendingUpdateVersion(): Promise<string | null> {
    return getItem(KEYS.PENDING_UPDATE_VERSION)
  },

  async setPendingUpdateVersion(version: string | null): Promise<void> {
    if (version) {
      await setItem(KEYS.PENDING_UPDATE_VERSION, version)
    } else {
      await deleteItem(KEYS.PENDING_UPDATE_VERSION)
    }
  },

  async clearAuthCredentials(): Promise<void> {
    await Promise.all([
      deleteItem(KEYS.SESSION_TOKEN),
      deleteItem(KEYS.REFRESH_TOKEN),
      deleteItem(KEYS.PENDING_AUTH_TOKEN),
      deleteItem(KEYS.USER_SUMMARY),
      deleteItem(KEYS.ADMIN_TOKEN),
      deleteItem(KEYS.ADMIN_USER),
      deleteItem(KEYS.KEEP_SIGNED_IN),
    ])
  },
}
