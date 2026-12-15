import React, { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  GlassCard,
  PageHeader,
  Screen,
  SectionHeader,
  SkeletonCard,
} from '../src/components/ui'
import { authApi } from '../src/api/domain'
import { router } from '../src/navigation/navigationRef'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'

interface SessionItem {
  id: string
  deviceName: string
  platform: string
  browser: string
  os: string
  persistent: boolean
  lastActiveAt: string
  createdAt: string
  expiresAt: string
  isCurrent: boolean
}

export default function SecurityScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { user, biometricEnabled, setBiometricLockEnabled, signOut } = useAuthSync()
  const { showToast } = useToast()

  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadSessions = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await authApi.getSessions()
      setSessions(Array.isArray(res.sessions) ? res.sessions : [])
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load active sessions')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadSessions()
    setRefreshing(false)
  }, [loadSessions])

  async function handleRevoke(s: SessionItem) {
    setBusyId(s.id)
    try {
      const res = await authApi.revokeSession(s.id)
      if (s.isCurrent || res.revokedCurrent) {
        await signOut('Current session revoked.')
        return
      }
      setSessions((prev) => prev.filter((item) => item.id !== s.id))
      showToast('Session revoked', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to revoke session', 'danger')
    } finally {
      setBusyId(null)
    }
  }

  function confirmLogoutOthers() {
    Alert.alert('Sign Out Other Devices', 'Revoke all sessions except this Android device?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out Others',
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await authApi.logoutAll(true)
            showToast(res.message || 'Signed out other devices', 'success')
            await loadSessions()
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Failed to sign out other devices', 'danger')
          }
        },
      },
    ])
  }

  function confirmLogoutAll() {
    Alert.alert('Sign Out Everywhere', 'This will sign you out of all devices including this one.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out All',
        style: 'destructive',
        onPress: async () => {
          try {
            await authApi.logoutAll(false)
          } catch {
            // proceed with local signout
          }
          await signOut('Signed out of all devices.')
        },
      },
    ])
  }

  const otherCount = sessions.filter((s) => !s.isCurrent).length

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        title="Security & Sessions"
        subtitle="Account protection & active devices"
        onBack={() => navigation.goBack()}
      />

      <GlassCard style={{ marginBottom: 14 }}>
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Two-Factor Authentication</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              {user?.twoFactorEnabled ? 'Protected with authenticator / OTP' : 'Not enabled'}
            </Text>
          </View>
          <Badge label={user?.twoFactorEnabled ? 'Enabled' : 'Off'} tone={user?.twoFactorEnabled ? 'success' : 'neutral'} />
        </View>
        <View style={[styles.divider, { backgroundColor: palette.border }]} />
        <View style={styles.rowBetween}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Biometric App Lock</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>Require fingerprint/face on launch</Text>
          </View>
          <Switch
            value={biometricEnabled}
            onValueChange={(v) => void setBiometricLockEnabled(v)}
            trackColor={{ false: palette.border, true: palette.accent }}
          />
        </View>
      </GlassCard>

      <SectionHeader
        title="Active Sessions"
        actionLabel={otherCount > 0 ? 'Sign out others' : undefined}
        onAction={otherCount > 0 ? confirmLogoutOthers : undefined}
      />

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={loadSessions} /> : null}

      {loading ? (
        <SkeletonCard lines={3} />
      ) : sessions.length === 0 ? (
        <EmptyState icon="phone-portrait-outline" title="No active sessions" subtitle="Active device sessions appear here." />
      ) : (
        sessions.map((s) => {
          const icon =
            s.platform === 'android'
              ? 'phone-portrait-outline'
              : s.platform === 'desktop'
                ? 'desktop-outline'
                : 'globe-outline'
          return (
            <GlassCard key={s.id} style={{ marginBottom: 10 }}>
              <View style={styles.sessionRow}>
                <View style={[styles.iconBox, { backgroundColor: palette.accentSoft }]}>
                  <Ionicons name={icon} size={18} color={palette.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Text style={[styles.cardTitle, { color: palette.text }]}>{s.deviceName}</Text>
                    {s.isCurrent ? <Badge label="This device" tone="info" /> : null}
                    {s.persistent ? <Badge label="Keep signed in" tone="success" /> : null}
                  </View>
                  <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                    Active {new Date(s.lastActiveAt).toLocaleString()}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => void handleRevoke(s)}
                  disabled={busyId === s.id}
                  style={{ padding: 8 }}
                >
                  <Ionicons name="trash-outline" size={18} color={palette.danger} />
                </TouchableOpacity>
              </View>
            </GlassCard>
          )
        })
      )}

      <View style={{ gap: 10, marginTop: 8 }}>
        <Button title="Sign Out All Devices" variant="danger" icon="log-out-outline" onPress={confirmLogoutAll} />
        <Button
          title="View Legal & Data Retention Policies"
          variant="secondary"
          icon="document-text-outline"
          onPress={() => router.push('/legal')}
        />
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  cardTitle: { fontSize: 14.5, fontWeight: '700' },
  cardSub: { fontSize: 12, marginTop: 2 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 12 },
  sessionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconBox: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
})
