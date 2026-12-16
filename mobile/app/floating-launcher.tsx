import React, { useCallback, useEffect, useState } from 'react'
import { Alert, AppState, Platform, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import {
  Badge,
  GlassCard,
  PageHeader,
  Screen,
  SectionHeader,
} from '../src/components/ui'
import { floatingLauncher, type FloatingLauncherStatus } from '../src/modules/floatingLauncher'
import { useAppTheme } from '../src/providers/AppProviders'

export default function FloatingLauncherSettingsScreen() {
  const { palette } = useAppTheme()
  const [status, setStatus] = useState<FloatingLauncherStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    const s = await floatingLauncher.getStatus()
    setStatus(s)
  }, [])

  useEffect(() => {
    void refresh()
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void refresh()
    })
    return () => sub.remove()
  }, [refresh])

  const handleToggleEnabled = async (nextVal: boolean) => {
    if (!status) return
    if (nextVal && !status.overlayGranted) {
      Alert.alert(
        'Display Over Other Apps',
        'LifeFlow needs Android overlay permission so the small Quick Actions bubble can float above other apps for one-tap Notes, Tasks, Habits, and Expenses. LifeFlow never captures screenshots, keystrokes, or other app contents.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Settings',
            onPress: () => {
              void floatingLauncher.openOverlayPermissionSettings()
            },
          },
        ],
      )
      return
    }
    setBusy(true)
    try {
      const updated = await floatingLauncher.updateSettings({ enabled: nextVal })
      setStatus(updated)
    } finally {
      setBusy(false)
    }
  }

  const serviceLabel = !status?.overlayGranted
    ? 'Disabled — Overlay Permission Revoked'
    : status.serviceRunning
      ? 'Running'
      : status.enabled
        ? 'Stopped'
        : 'Disabled'

  return (
    <Screen scroll>
      <PageHeader
        title="Floating Quick Launcher"
        subtitle="Quickly capture Notes, Tasks, Habits, and Expenses over any app"
      />

      {Platform.OS !== 'android' && (
        <GlassCard style={styles.card}>
          <Text style={[styles.muted, { color: palette.textMuted }]}>
            Floating Quick Launcher is available on Android devices.
          </Text>
        </GlassCard>
      )}

      {status && (
        <>
          <SectionHeader title="Permissions & Service Status" />
          <GlassCard style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>
                  Overlay Permission (Display over other apps)
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Required to show the floating bubble above other apps.
                </Text>
              </View>
              <Badge
                label={status.overlayGranted ? 'Granted' : 'Not Granted'}
                tone={status.overlayGranted ? 'success' : 'danger'}
              />
            </View>
            {!status.overlayGranted && (
              <TouchableOpacity
                style={[styles.primaryBtn, { backgroundColor: palette.accent }]}
                onPress={() => {
                  Alert.alert(
                    'Why Overlay Permission Is Needed',
                    'Enabling "Display over other apps" lets the LifeFlow bubble float on your screen for quick capture. No screen contents or keystrokes are ever read.',
                    [
                      { text: 'Not Now', style: 'cancel' },
                      {
                        text: 'Open Android Settings',
                        onPress: () => void floatingLauncher.openOverlayPermissionSettings(),
                      },
                    ],
                  )
                }}
              >
                <Text style={styles.primaryBtnText}>Grant Overlay Permission</Text>
              </TouchableOpacity>
            )}

            <View style={[styles.row, styles.divider]}>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>
                  Notification Permission (Android 13+)
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Used for the persistent foreground service indicator.
                </Text>
              </View>
              <Badge
                label={status.notificationGranted ? 'Granted' : 'Denied'}
                tone={status.notificationGranted ? 'success' : 'warning'}
              />
            </View>
            {!status.notificationGranted && (
              <TouchableOpacity
                style={[styles.secondaryBtn, { borderColor: palette.border }]}
                onPress={async () => {
                  await floatingLauncher.requestNotificationPermission()
                  await refresh()
                }}
              >
                <Text style={[styles.secondaryBtnText, { color: palette.accent }]}>
                  Allow Notifications
                </Text>
              </TouchableOpacity>
            )}

            <View style={[styles.row, styles.divider]}>
              <Text style={[styles.rowTitle, { color: palette.text }]}>
                Background Service
              </Text>
              <Badge
                label={serviceLabel}
                tone={status.serviceRunning ? 'success' : status.overlayGranted ? 'neutral' : 'danger'}
              />
            </View>
          </GlassCard>

          <SectionHeader title="Launcher Controls" />
          <GlassCard style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>
                  Enable Floating Quick Launcher
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Shows a draggable white Liquid Glass bubble over other apps.
                </Text>
              </View>
              <Switch
                value={status.enabled && status.overlayGranted}
                disabled={busy}
                onValueChange={(v) => void handleToggleEnabled(v)}
              />
            </View>

            <View style={[styles.row, styles.divider]}>
              <View style={styles.rowText}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>
                  Snap Bubble to Screen Edge
                </Text>
                <Text style={[styles.muted, { color: palette.textMuted }]}>
                  Automatically docks to left or right edge after dragging.
                </Text>
              </View>
              <Switch
                value={status.snapToEdge}
                disabled={busy}
                onValueChange={async (v) => {
                  const updated = await floatingLauncher.updateSettings({ snapToEdge: v })
                  setStatus(updated)
                }}
              />
            </View>

            <TouchableOpacity
              style={[styles.secondaryBtn, { borderColor: palette.border, marginTop: 8 }]}
              onPress={async () => {
                await floatingLauncher.resetPosition()
                Alert.alert('Position Reset', 'Floating bubble position has been reset.')
              }}
            >
              <Ionicons name="refresh-outline" size={16} color={palette.accent} />
              <Text style={[styles.secondaryBtnText, { color: palette.accent }]}>
                Reset Bubble Position
              </Text>
            </TouchableOpacity>
          </GlassCard>

          <SectionHeader title="Quick Action Visibility" />
          <GlassCard style={styles.card}>
            {(
              [
                ['note', 'Quick Note'],
                ['task', 'Quick Task'],
                ['habit', 'Quick Habit'],
                ['expense', 'Quick Expense'],
              ] as const
            ).map(([key, label], idx) => (
              <View key={key} style={[styles.row, idx > 0 && styles.divider]}>
                <Text style={[styles.rowTitle, { color: palette.text }]}>{label}</Text>
                <Switch
                  value={status.visibleActions[key]}
                  disabled={busy}
                  onValueChange={async (v) => {
                    const updated = await floatingLauncher.updateSettings({
                      visibleActions: { ...status.visibleActions, [key]: v },
                    })
                    setStatus(updated)
                  }}
                />
              </View>
            ))}
          </GlassCard>
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    gap: 12,
    marginBottom: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  muted: {
    fontSize: 12,
    marginTop: 2,
  },
  divider: {
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(148, 163, 184, 0.25)',
  },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 13,
  },
  secondaryBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 9,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontWeight: '600',
    fontSize: 13,
  },
})
