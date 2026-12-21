import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Modal, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../../src/navigation/navigationRef'
import { getConfiguredApiBaseUrl, setConfiguredApiOverrideUrl } from '../../src/api/client'
import { notificationsApi, profileApi } from '../../src/api/domain'
import {
  getAndroidNotificationPermissionState,
  registerAndroidPushNotifications,
} from '../../src/notifications/push'
import {
  Badge,
  Button,
  GlassCard,
  InputField,
  Screen,
  SegmentedControl,
} from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import { MOBILE_APP_VERSION } from '../../src/config/appVersion'
import type { AppTheme } from '../../src/types'

export default function ProfileScreen() {
  const router = useAppRouter()
  const { palette, themePreference, setThemePreference } = useAppTheme()
  const {
    user,
    syncState,
    biometricEnabled,
    biometricSupported,
    setBiometricLockEnabled,
    refreshProfile,
    syncNow,
    appUpdateInfo,
    checkingUpdates,
    lastUpdateCheckAt,
    openAppUpdateModal,
    checkForAppUpdates,
    signOut,
    updateUserLocal,
    setAssistantOpen,
  } = useAuthSync()
  const { showToast } = useToast()

  const [serverUrl, setServerUrl] = useState('')
  const [pushTokenStatus, setPushTokenStatus] = useState<string>('Checking...')

  useEffect(() => {
    void getAndroidNotificationPermissionState().then((perm) => {
      if (perm === 'granted') {
        setPushTokenStatus('Permission granted · Sync relay active (FCM not configured)')
      } else if (perm === 'not_requested') {
        setPushTokenStatus('Not requested · Tap to allow notifications')
      } else if (perm === 'os_disabled') {
        setPushTokenStatus('Operating-system notifications disabled')
      } else if (perm === 'denied') {
        setPushTokenStatus('Permission denied · Enable in Android App Settings')
      } else {
        setPushTokenStatus('Native notifications unavailable')
      }
    })
  }, [])

  // Edit Profile modal
  const [profileModal, setProfileModal] = useState(false)
  const [nameInput, setNameInput] = useState(user?.name ?? '')
  const [currencyInput, setCurrencyInput] = useState(user?.currency ?? 'INR')
  const [timezoneInput, setTimezoneInput] = useState(user?.timezone ?? 'Asia/Kolkata')
  const [upiInput, setUpiInput] = useState(user?.upiId ?? '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [regionalLoading, setRegionalLoading] = useState(false)
  const [regionalError, setRegionalError] = useState<string | null>(null)
  const [savingRegional, setSavingRegional] = useState(false)
  const [paymentLoading, setPaymentLoading] = useState(false)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [savingPayment, setSavingPayment] = useState(false)

  // Change Password modal
  const [pwModal, setPwModal] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  // 2FA TOTP setup modal
  const [totpModal, setTotpModal] = useState(false)
  const [totpManualKey, setTotpManualKey] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [disablePwInput, setDisablePwInput] = useState('')
  const [totpBusy, setTotpBusy] = useState(false)

  // Server URL modal
  const [serverModal, setServerModal] = useState(false)
  const [serverInput, setServerInput] = useState('')

  // My Features & AI Permissions
  const [featuresList, setFeaturesList] = useState<
    Array<{
      key: string
      label: string
      description: string
      category: string
      enabled: boolean
      aiAccessGranted: boolean
    }>
  >([])
  const [featuresBusy, setFeaturesBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<'all' | 'preferences' | 'features' | 'ai' | 'security'>('all')

  const loadFeatures = async () => {
    try {
      const res = await profileApi.getFeatures()
      setFeaturesList(res.features ?? [])
    } catch {
      // Non-fatal
    }
  }

  useEffect(() => {
    void loadFeatures()
  }, [])

  const handleToggleFeature = async (key: string, enabled: boolean) => {
    if (featuresBusy) return
    setFeaturesBusy(true)
    try {
      const res = await profileApi.updateFeatures({ featureKey: key, enabled })
      if (res.enabledFeatures && user) {
        updateUserLocal({ ...user, enabledFeatures: res.enabledFeatures })
      }
      await loadFeatures()
      void refreshProfile()
      showToast(enabled ? 'Feature enabled' : 'Feature hidden (data preserved)', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update feature', 'danger')
    } finally {
      setFeaturesBusy(false)
    }
  }

  const handleRestoreAllFeatures = async () => {
    if (featuresBusy) return
    setFeaturesBusy(true)
    try {
      const res = await profileApi.updateFeatures({ restoreAll: true })
      if (res.enabledFeatures && user) {
        updateUserLocal({ ...user, enabledFeatures: res.enabledFeatures })
      }
      await loadFeatures()
      void refreshProfile()
      showToast('All features restored', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed', 'danger')
    } finally {
      setFeaturesBusy(false)
    }
  }

  const handleToggleAiPermission = async (key: string, grant: boolean) => {
    if (featuresBusy) return
    setFeaturesBusy(true)
    try {
      await profileApi.updateAiPermission({
        action: grant ? 'grant' : 'revoke',
        featureKey: key,
        scope: 'persistent',
      })
      await loadFeatures()
      showToast(grant ? 'AI permission granted' : 'AI permission revoked immediately', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update AI permission', 'danger')
    } finally {
      setFeaturesBusy(false)
    }
  }

  useEffect(() => {
    getConfiguredApiBaseUrl()
      .then((u) => {
        setServerUrl(u)
        setServerInput(u)
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    setNameInput(user?.name ?? '')
    setCurrencyInput(user?.currency ?? 'INR')
    setTimezoneInput(user?.timezone ?? 'Asia/Kolkata')
    setUpiInput(user?.upiId ?? '')
  }, [user])

  const loadRegionalPreferences = useCallback(async () => {
    setRegionalLoading(true)
    setRegionalError(null)
    try {
      const res = await profileApi.getRegionalPreferences()
      setCurrencyInput(res.currency || 'INR')
      setTimezoneInput(res.timezone || 'Asia/Kolkata')
      if (user) {
        updateUserLocal({ ...user, currency: res.currency || 'INR', timezone: res.timezone || 'Asia/Kolkata' })
      }
    } catch (err) {
      setRegionalError(err instanceof Error ? err.message : 'Unable to load regional preferences')
    } finally {
      setRegionalLoading(false)
    }
  }, [user, updateUserLocal])

  const loadPaymentPreferences = useCallback(async () => {
    setPaymentLoading(true)
    setPaymentError(null)
    try {
      const res = await profileApi.getPaymentPreferences()
      setUpiInput(res.upiId ?? '')
      if (user) {
        updateUserLocal({ ...user, upiId: res.upiId ?? null })
      }
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to load payment preferences')
    } finally {
      setPaymentLoading(false)
    }
  }, [user, updateUserLocal])

  useEffect(() => {
    void loadRegionalPreferences()
    void loadPaymentPreferences()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSaveRegional = async () => {
    setSavingRegional(true)
    setRegionalError(null)
    try {
      const res = await profileApi.updateRegionalPreferences({
        currency: currencyInput.trim().toUpperCase() || 'INR',
        timezone: timezoneInput.trim() || 'Asia/Kolkata',
      })
      setCurrencyInput(res.currency)
      setTimezoneInput(res.timezone)
      if (user) {
        updateUserLocal({ ...user, currency: res.currency, timezone: res.timezone })
      }
      showToast('Regional preferences saved', 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save regional preferences'
      setRegionalError(msg)
      showToast(msg, 'danger')
    } finally {
      setSavingRegional(false)
    }
  }

  const handleSavePayment = async () => {
    const trimmed = upiInput.trim().toLowerCase()
    if (trimmed !== '' && !/^[a-zA-Z0-9._\-+]+@[a-zA-Z0-9]+$/.test(trimmed)) {
      const msg = 'Invalid UPI ID format (e.g. name@upi)'
      setPaymentError(msg)
      showToast(msg, 'warning')
      return
    }
    setSavingPayment(true)
    setPaymentError(null)
    try {
      const res = await profileApi.updatePaymentPreferences({ upiId: trimmed || null })
      setUpiInput(res.upiId ?? '')
      if (user) {
        updateUserLocal({ ...user, upiId: res.upiId ?? null })
      }
      showToast(res.upiId ? 'UPI ID saved' : 'UPI ID removed', 'success')
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save payment preferences'
      setPaymentError(msg)
      showToast(msg, 'danger')
    } finally {
      setSavingPayment(false)
    }
  }

  const handleSaveProfile = async () => {
    if (!nameInput.trim()) {
      showToast('Name cannot be empty', 'warning')
      return
    }
    setSavingProfile(true)
    try {
      const res = await profileApi.updateProfile({
        name: nameInput.trim(),
        currency: currencyInput.trim().toUpperCase() || 'INR',
        timezone: timezoneInput.trim() || 'UTC',
        upiId: upiInput.trim() || null,
      })
      if (res.user) updateUserLocal(res.user)
      setProfileModal(false)
      showToast('Profile saved', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save profile offline', 'danger')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || newPassword !== confirmNewPassword) {
      showToast('Check password fields and ensure new passwords match.', 'warning')
      return
    }
    setSavingPw(true)
    try {
      const res = await profileApi.changePassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      })
      setPwModal(false)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      showToast(res.message || 'Password updated', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Password update failed', 'danger')
    } finally {
      setSavingPw(false)
    }
  }

  const handleOpenTotp = async () => {
    setTotpModal(true)
    if (!user?.twoFactorEnabled) {
      setTotpBusy(true)
      try {
        const res = await profileApi.setupTotp2fa()
        setTotpManualKey(res.manualKey)
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Connect to internet to set up 2FA', 'warning')
      } finally {
        setTotpBusy(false)
      }
    }
  }

  const handleEnableTotp = async () => {
    if (!totpCode.trim()) return
    setTotpBusy(true)
    try {
      await profileApi.enableTotp2fa(totpCode.trim())
      await refreshProfile()
      setTotpCode('')
      setTotpModal(false)
      showToast('Authenticator 2FA enabled', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Verification code invalid', 'danger')
    } finally {
      setTotpBusy(false)
    }
  }

  const handleDisableTotp = async () => {
    if (!disablePwInput) return
    setTotpBusy(true)
    try {
      await profileApi.disableTotp2fa(disablePwInput)
      await refreshProfile()
      setDisablePwInput('')
      setTotpModal(false)
      showToast('Authenticator 2FA disabled', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to disable 2FA', 'danger')
    } finally {
      setTotpBusy(false)
    }
  }

  const handleTestPush = async () => {
    const res = await registerAndroidPushNotifications()
    if (res.granted && user?._id) {
      await notificationsApi.registerNativeDevice(`android-${user._id}`).catch(() => undefined)
      await profileApi
        .updateNotifications({
          notificationPreferences: {
            ...user.notificationPreferences,
            pushAndInAppEnabled: true,
            androidPushEnabled: true,
          },
        })
        .catch(() => undefined)
    }
    setPushTokenStatus(
      res.token
        ? 'Permission granted · FCM device registered'
        : res.granted
          ? 'Permission granted · Sync relay active (FCM requires google-services.json)'
          : res.error || 'Permission denied · Enable in Android App Settings',
    )
    showToast(res.granted ? 'Android notifications active' : res.error || 'Permission required', res.granted ? 'success' : 'warning')
  }

  const handleSaveServerUrl = async () => {
    try {
      const updated = await setConfiguredApiOverrideUrl(serverInput.trim() || null)
      setServerUrl(updated)
      setServerModal(false)
      showToast(`Server set to ${updated}`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid URL', 'danger')
    }
  }

  const confirmSignOut = () => {
    Alert.alert(
      'Sign Out',
      syncState.pendingCount > 0
        ? `You still have ${syncState.pendingCount} offline change(s) pending sync. Sign out anyway?`
        : 'Sign out of LifeFlow on this Android device?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign Out', style: 'destructive', onPress: () => void signOut() },
      ],
    )
  }

  return (
    <Screen>
      <Text style={[styles.screenTitle, { color: palette.text }]}>Account &amp; Settings</Text>

      {/* Account Card */}
      <GlassCard style={{ marginBottom: 14 }}>
        <View style={styles.accountRow}>
          <View style={[styles.avatar, { backgroundColor: palette.accent }]}>
            <Text style={styles.avatarText}>{(user?.name?.[0] || 'L').toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.accountName, { color: palette.text }]}>{user?.name || 'LifeFlow User'}</Text>
            <Text style={[styles.accountEmail, { color: palette.textMuted }]}>{user?.email}</Text>
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
              {user?.publicId ? <Badge label={`ID ${user.publicId}`} tone="accent" /> : null}
              <Badge label={user?.currency || 'INR'} tone="neutral" />
            </View>
          </View>
          <TouchableOpacity onPress={() => setProfileModal(true)}>
            <Ionicons name="create-outline" size={22} color={palette.accent} />
          </TouchableOpacity>
        </View>
      </GlassCard>

      {/* Horizontal Tab Switcher */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(
            [
              { id: 'all', label: 'Overview' },
              { id: 'preferences', label: 'Preferences' },
              { id: 'features', label: 'My Features' },
              { id: 'ai', label: 'AI Permissions' },
              { id: 'security', label: 'Security' },
            ] as const
          ).map((t) => {
            const active = activeTab === t.id
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => setActiveTab(t.id)}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 999,
                  backgroundColor: active ? palette.accent : palette.surface,
                  borderWidth: 1,
                  borderColor: active ? palette.accent : palette.border,
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: active ? '#FFF' : palette.text }}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>

      {/* Theme */}
      {(activeTab === 'all' || activeTab === 'preferences') && (
        <>
          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>Appearance</Text>
          <GlassCard style={{ marginBottom: 14 }}>
            <SegmentedControl<AppTheme>
              value={themePreference}
              onChange={(t) => void setThemePreference(t, true)}
              options={[
                { label: 'System', value: 'system' },
                { label: 'Light', value: 'light' },
                { label: 'Dark', value: 'dark' },
              ]}
            />
          </GlassCard>
        </>
      )}

      {/* My Features */}
      {(activeTab === 'all' || activeTab === 'features') && (
        <>
          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>
            My Features ({featuresList.filter((f) => f.enabled).length} enabled · {featuresList.filter((f) => !f.enabled).length} hidden)
          </Text>
      <GlassCard style={{ marginBottom: 14 }}>
        <View style={[styles.settingRow, { marginBottom: 8 }]}>
          <Text style={[styles.settingSub, { color: palette.textMuted, flex: 1 }]}>
            Disabled features are hidden without deleting your data.
          </Text>
          <Button title="Restore All" variant="secondary" onPress={() => void handleRestoreAllFeatures()} />
        </View>
        {featuresList.map((f, idx) => (
          <View
            key={f.key}
            style={[
              styles.settingRow,
              idx > 0 ? [styles.rowDivider, { borderTopColor: palette.border }] : null,
            ]}
          >
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.settingTitle, { color: palette.text }]}>{f.label}</Text>
              <Text style={[styles.settingSub, { color: palette.textMuted }]}>
                {f.enabled ? 'Enabled' : 'Hidden'}
              </Text>
            </View>
            <Switch
              value={f.enabled}
              disabled={featuresBusy}
              onValueChange={(v) => void handleToggleFeature(f.key, v)}
            />
          </View>
        ))}
      </GlassCard>
        </>
      )}

      {/* LifeFlow AI Permissions */}
      {(activeTab === 'all' || activeTab === 'ai') && (
        <>
          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>LifeFlow AI Permissions</Text>
          <GlassCard style={{ marginBottom: 14 }}>
            <Text style={[styles.settingSub, { color: palette.textMuted, marginBottom: 8 }]}>
              Enabling a feature never grants automatic AI access. Control AI access per feature below.
            </Text>
            {featuresList.map((f, idx) => (
              <View
                key={`ai-${f.key}`}
                style={[
                  styles.settingRow,
                  idx > 0 ? [styles.rowDivider, { borderTopColor: palette.border }] : null,
                ]}
              >
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={[styles.settingTitle, { color: palette.text }]}>{f.label}</Text>
                  <Text style={[styles.settingSub, { color: palette.textMuted }]}>
                    {!f.enabled ? 'Feature Hidden · AI Blocked' : f.aiAccessGranted ? 'AI Access Granted' : 'AI Access Denied'}
                  </Text>
                </View>
                <Switch
                  value={f.aiAccessGranted}
                  disabled={!f.enabled || featuresBusy}
                  onValueChange={(v) => void handleToggleAiPermission(f.key, v)}
                />
              </View>
            ))}
          </GlassCard>
        </>
      )}

      {/* Independent Regional & Payment Preferences */}
      {(activeTab === 'all' || activeTab === 'preferences') && (
        <>
          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>Regional Preferences</Text>
          <GlassCard style={{ marginBottom: 14 }}>
            {regionalError ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={{ color: '#ef4444', fontSize: 12, flex: 1, marginRight: 8 }}>{regionalError}</Text>
                <Button title="Retry" variant="secondary" onPress={() => void loadRegionalPreferences()} loading={regionalLoading} />
              </View>
            ) : null}
            <InputField
              label="Currency (e.g. INR, USD, EUR)"
              value={currencyInput}
              onChangeText={setCurrencyInput}
              autoCapitalize="characters"
            />
            <InputField
              label="Timezone"
              value={timezoneInput}
              onChangeText={setTimezoneInput}
              autoCapitalize="none"
            />
            <Button
              title="Save Regional Preferences"
              onPress={() => void handleSaveRegional()}
              loading={savingRegional}
            />
          </GlassCard>

          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>Payment Preferences</Text>
          <GlassCard style={{ marginBottom: 14 }}>
            {paymentError ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={{ color: '#ef4444', fontSize: 12, flex: 1, marginRight: 8 }}>{paymentError}</Text>
                <Button title="Retry" variant="secondary" onPress={() => void loadPaymentPreferences()} loading={paymentLoading} />
              </View>
            ) : null}
            <InputField
              label="UPI ID (Optional)"
              value={upiInput}
              onChangeText={setUpiInput}
              placeholder="e.g. name@upi"
              autoCapitalize="none"
            />
            <Button
              title="Save Payment Preferences"
              onPress={() => void handleSavePayment()}
              loading={savingPayment}
            />
          </GlassCard>
        </>
      )}

      {/* Privacy and Security */}
      <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>Privacy and Security</Text>
      <GlassCard style={{ marginBottom: 14 }}>
        <View style={styles.settingRow}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Biometric App Lock</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              {biometricSupported
                ? 'Require fingerprint or face unlock when reopening LifeFlow.'
                : 'Enable biometric unlock in Android system settings first.'}
            </Text>
          </View>
          <Switch value={biometricEnabled} onValueChange={(v) => void setBiometricLockEnabled(v)} />
        </View>

        <TouchableOpacity
          onPress={() => setPwModal(true)}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <Text style={[styles.settingTitle, { color: palette.text }]}>Change Password</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleOpenTotp}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Authenticator App 2FA</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              {user?.twoFactorEnabled ? 'Enabled on account' : 'Not configured'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>
      </GlassCard>

      {/* Notifications & Sync */}
      <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>Notifications &amp; Sync</Text>
      <GlassCard style={{ marginBottom: 14 }}>
        <TouchableOpacity onPress={() => router.push('/calendar')} style={styles.settingRow}>
          <Text style={[styles.settingTitle, { color: palette.text }]}>Open LifeFlow Calendar</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push('/habits')} style={styles.settingRow}>
          <Text style={[styles.settingTitle, { color: palette.text }]}>Open Habits &amp; Routines</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity onPress={() => router.push('/academic')} style={styles.settingRow}>
          <Text style={[styles.settingTitle, { color: palette.text }]}>Open Academic Hub</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/notifications')}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <Text style={[styles.settingTitle, { color: palette.text }]}>Open Notification Center</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/app/settings/security')}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <Text style={[styles.settingTitle, { color: palette.text }]}>Security &amp; Active Sessions</Text>
          <Ionicons name="chevron-forward" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleTestPush}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Android Push Notifications</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>{pushTokenStatus}</Text>
          </View>
          <Ionicons name="notifications-outline" size={18} color={palette.accent} />
        </TouchableOpacity>

        {/* A. Push & In-app (single master toggle) */}
        <View style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Push &amp; In-app</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              Controls all push and in-app notifications. Mandatory security alerts remain active.
            </Text>
          </View>
          <Switch
            value={
              user?.notificationPreferences?.pushAndInAppEnabled ??
              (user?.notificationPreferences?.inAppEnabled !== false ||
                user?.notificationPreferences?.androidPushEnabled !== false)
            }
            onValueChange={async (next) => {
              if (!user) return
              const prevUser = user
              const patch = {
                notificationPreferences: {
                  ...user.notificationPreferences,
                  pushAndInAppEnabled: next,
                  inAppEnabled: next,
                  browserPushEnabled: next,
                  desktopPushEnabled: next,
                  androidPushEnabled: next,
                },
              }
              updateUserLocal({ ...user, ...patch })
              try {
                const res = await profileApi.updateNotifications(patch)
                updateUserLocal(res.user)
              } catch {
                updateUserLocal(prevUser)
                showToast('Failed to update notification preference', 'warning')
              }
            }}
          />
        </View>

        {/* B. Email Notifications (single master toggle) */}
        <View style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Email Notifications</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              Controls all summary, task, habit, and spending emails. Mandatory security emails remain active.
            </Text>
          </View>
          <Switch
            value={Boolean(user?.emailNotifications?.enabled ?? true)}
            onValueChange={async (next) => {
              if (!user) return
              const prevUser = user
              const patch = {
                emailNotifications: {
                  ...user.emailNotifications,
                  enabled: next,
                },
              }
              updateUserLocal({ ...user, ...patch })
              try {
                const res = await profileApi.updateNotifications(patch)
                updateUserLocal(res.user)
              } catch {
                updateUserLocal(prevUser)
                showToast('Failed to update email preference', 'warning')
              }
            }}
          />
        </View>

        {/* C. Daily Summary Time */}
        <View style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Daily Summary Time</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              HH:MM ({user?.timezone ?? 'Asia/Kolkata'})
            </Text>
          </View>
          <View style={{ width: 92 }}>
            <InputField
              value={user?.notificationPreferences?.summaryDeliveryTime ?? '21:00'}
              onChangeText={(val) => {
                if (!user) return
                const updated = { ...user.notificationPreferences, dailySummary: true, summaryDeliveryTime: val }
                updateUserLocal({ ...user, notificationPreferences: updated })
                if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
                  void profileApi.updateNotifications({ notificationPreferences: updated }).catch(() => undefined)
                }
              }}
              placeholder="21:00"
            />
          </View>
        </View>

        {/* D. End-of-Day Task Reminder */}
        <View style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>End-of-Day Task Reminder</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              Remind only if incomplete tasks remain ({user?.notificationPreferences?.endOfDayTaskReminderTime ?? '20:00'})
            </Text>
          </View>
          <Switch
            value={user?.notificationPreferences?.endOfDayTaskReminderEnabled ?? true}
            onValueChange={async (next) => {
              if (!user) return
              const prevUser = user
              const patch = {
                notificationPreferences: {
                  ...user.notificationPreferences,
                  endOfDayTaskReminderEnabled: next,
                },
              }
              updateUserLocal({ ...user, ...patch })
              try {
                const res = await profileApi.updateNotifications(patch)
                updateUserLocal(res.user)
              } catch {
                updateUserLocal(prevUser)
                showToast('Failed to update task reminder', 'warning')
              }
            }}
          />
        </View>
        {(user?.notificationPreferences?.endOfDayTaskReminderEnabled ?? true) ? (
          <View style={[styles.settingRow, { paddingTop: 0 }]}>
            <Text style={[styles.settingSub, { color: palette.textMuted, flex: 1 }]}>
              Reminder Time (HH:MM · {user?.timezone ?? 'Asia/Kolkata'})
            </Text>
            <View style={{ width: 92 }}>
              <InputField
                value={user?.notificationPreferences?.endOfDayTaskReminderTime ?? '20:00'}
                onChangeText={(val) => {
                  if (!user) return
                  const updated = { ...user.notificationPreferences, endOfDayTaskReminderTime: val }
                  updateUserLocal({ ...user, notificationPreferences: updated })
                  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
                    void profileApi.updateNotifications({ notificationPreferences: updated }).catch(() => undefined)
                  }
                }}
                placeholder="20:00"
              />
            </View>
          </View>
        ) : null}

        <View style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Offline Sync Queue</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              Pending: {syncState.pendingCount} • Conflicts: {syncState.conflictCount}
              {syncState.lastSyncedAt ? `\nLast synced: ${syncState.lastSyncedAt.slice(0, 19).replace('T', ' ')}` : ''}
            </Text>
          </View>
          <Button
            title={syncState.phase === 'syncing' ? 'Syncing...' : 'Sync Now'}
            variant="secondary"
            loading={syncState.phase === 'syncing'}
            onPress={() => void syncNow().then(() => showToast('Sync check completed', 'success'))}
            style={{ height: 38, paddingHorizontal: 12 }}
          />
        </View>

        <TouchableOpacity
          onPress={() => setAssistantOpen(true)}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>LifeFlow AI Assistant</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              Read-only personal spending, budget, and document insights
            </Text>
          </View>
          <Ionicons name="sparkles-outline" size={18} color={palette.accent} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push('/vault')}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Secure Document Vault</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]}>
              AES-256 encrypted files & optional PIN protection
            </Text>
          </View>
          <Ionicons name="lock-closed-outline" size={18} color={palette.warning} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setServerModal(true)}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Backend Server URL</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]} numberOfLines={1}>
              {serverUrl || 'http://172.198.128.166'}
            </Text>
          </View>
          <Ionicons name="server-outline" size={18} color={palette.textMuted} />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push({ pathname: '/legal', params: { docKey: 'terms' } })}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.settingTitle, { color: palette.text }]}>Legal Documents &amp; Consent</Text>
            <Text style={[styles.settingSub, { color: palette.textMuted }]} numberOfLines={1}>
              Terms, Privacy Policy, Cookies, Data Retention &amp; Consent History
            </Text>
          </View>
          <Ionicons name="document-text-outline" size={18} color={palette.textMuted} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => {
            if (appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease) {
              openAppUpdateModal()
            } else {
              void checkForAppUpdates(true)
            }
          }}
          disabled={checkingUpdates}
          style={[styles.settingRow, styles.rowDivider, { borderTopColor: palette.border }]}
        >
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={[styles.settingTitle, { color: palette.text }]}>
                {checkingUpdates
                  ? 'Checking for Updates…'
                  : appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease
                    ? `Update Available (v${appUpdateInfo.latestRelease.version})`
                    : 'Check for App Updates'}
              </Text>
              {appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease ? (
                <Badge label={`v${appUpdateInfo.latestRelease.version}`} tone="accent" />
              ) : null}
            </View>
            <Text style={[styles.settingSub, { color: palette.textMuted }]} numberOfLines={1}>
              {appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease
                ? `Current: v${appUpdateInfo.installedVersion} · Tap to download update`
                : lastUpdateCheckAt
                  ? `Installed v${appUpdateInfo?.installedVersion ?? MOBILE_APP_VERSION} · Last checked ${new Date(lastUpdateCheckAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : `Installed v${appUpdateInfo?.installedVersion ?? MOBILE_APP_VERSION} · Verify if a newer Android APK is available`}
            </Text>
          </View>
          <Ionicons name="cloud-download-outline" size={18} color={palette.accent} />
        </TouchableOpacity>
      </GlassCard>

      <Button title="Sign Out" variant="danger" icon="log-out-outline" onPress={confirmSignOut} />

      {/* Edit Profile Modal */}
      <Modal visible={profileModal} transparent animationType="slide" onRequestClose={() => setProfileModal(false)}>
        <View style={styles.modalBackdrop}>
          <GlassCard style={styles.modalCard}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>Edit Profile</Text>
            <ScrollView keyboardShouldPersistTaps="handled">
              <InputField label="Name" value={nameInput} onChangeText={setNameInput} />
              <InputField
                label="Currency (e.g. INR, USD, EUR)"
                value={currencyInput}
                onChangeText={setCurrencyInput}
                autoCapitalize="characters"
              />
              <InputField label="Timezone" value={timezoneInput} onChangeText={setTimezoneInput} autoCapitalize="none" />
              <InputField label="UPI ID (Optional)" value={upiInput} onChangeText={setUpiInput} autoCapitalize="none" />
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                <Button title="Cancel" variant="secondary" onPress={() => setProfileModal(false)} style={{ flex: 1 }} />
                <Button title="Save" onPress={handleSaveProfile} loading={savingProfile} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </GlassCard>
        </View>
      </Modal>

      {/* Change Password Modal */}
      <Modal visible={pwModal} transparent animationType="fade" onRequestClose={() => setPwModal(false)}>
        <View style={styles.modalBackdropCenter}>
          <GlassCard style={styles.modalCard}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>Change Password</Text>
            <InputField
              label="Current Password"
              value={currentPassword}
              onChangeText={setCurrentPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <InputField
              label="New Password"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <InputField
              label="Confirm New Password"
              value={confirmNewPassword}
              onChangeText={setConfirmNewPassword}
              secureTextEntry
              autoCapitalize="none"
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" variant="secondary" onPress={() => setPwModal(false)} style={{ flex: 1 }} />
              <Button title="Update" onPress={handleChangePassword} loading={savingPw} style={{ flex: 1 }} />
            </View>
          </GlassCard>
        </View>
      </Modal>

      {/* TOTP 2FA Modal */}
      <Modal visible={totpModal} transparent animationType="fade" onRequestClose={() => setTotpModal(false)}>
        <View style={styles.modalBackdropCenter}>
          <GlassCard style={styles.modalCard}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              {user?.twoFactorEnabled ? 'Disable Authenticator 2FA' : 'Enable Authenticator 2FA'}
            </Text>
            {user?.twoFactorEnabled ? (
              <>
                <InputField
                  label="Confirm Password"
                  value={disablePwInput}
                  onChangeText={setDisablePwInput}
                  secureTextEntry
                  autoCapitalize="none"
                />
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button title="Cancel" variant="secondary" onPress={() => setTotpModal(false)} style={{ flex: 1 }} />
                  <Button title="Disable" variant="danger" onPress={handleDisableTotp} loading={totpBusy} style={{ flex: 1 }} />
                </View>
              </>
            ) : (
              <>
                <Text style={[styles.settingSub, { color: palette.textMuted, marginBottom: 10 }]}>
                  Add this manual setup key into Google Authenticator or 1Password, then enter the 6-digit code:
                </Text>
                <View style={[styles.secretBox, { backgroundColor: palette.surfaceMuted }]}>
                  <Text selectable style={[styles.secretText, { color: palette.text }]}>
                    {totpManualKey || 'Loading key...'}
                  </Text>
                </View>
                <InputField
                  label="6-digit Code"
                  value={totpCode}
                  onChangeText={setTotpCode}
                  keyboardType="number-pad"
                  placeholder="123456"
                />
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Button title="Cancel" variant="secondary" onPress={() => setTotpModal(false)} style={{ flex: 1 }} />
                  <Button title="Verify & Enable" onPress={handleEnableTotp} loading={totpBusy} style={{ flex: 1 }} />
                </View>
              </>
            )}
          </GlassCard>
        </View>
      </Modal>

      {/* Server URL Modal */}
      <Modal visible={serverModal} transparent animationType="fade" onRequestClose={() => setServerModal(false)}>
        <View style={styles.modalBackdropCenter}>
          <GlassCard style={styles.modalCard}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>Server Endpoint</Text>
            <InputField
              label="API Base URL"
              value={serverInput}
              onChangeText={setServerInput}
              placeholder="http://20.124.80.67"
              autoCapitalize="none"
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Cancel" variant="secondary" onPress={() => setServerModal(false)} style={{ flex: 1 }} />
              <Button title="Save" onPress={handleSaveServerUrl} style={{ flex: 1 }} />
            </View>
          </GlassCard>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 14 },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 20, fontWeight: '800' },
  accountName: { fontSize: 17.5, fontWeight: '700' },
  accountEmail: { fontSize: 13, marginTop: 2 },
  groupTitle: { fontSize: 13, fontWeight: '700', marginBottom: 8, marginLeft: 4 },
  settingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8 },
  rowDivider: { borderTopWidth: 1, marginTop: 8, paddingTop: 12 },
  settingTitle: { fontSize: 15, fontWeight: '600' },
  settingSub: { fontSize: 12.5, marginTop: 2, lineHeight: 17 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalBackdropCenter: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  secretBox: { padding: 12, borderRadius: 12, marginBottom: 12 },
  secretText: { fontSize: 13.5, fontWeight: '700', textAlign: 'center', letterSpacing: 1 },
})
