import React, { useCallback, useMemo, useState } from 'react'
import { StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { activityApi, profileApi } from '../../src/api/domain'
import { generateUuid } from '../../src/db/sqlite'
import { Badge, Button, EmptyState, GlassCard, Screen, SyncBanner } from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import type { ActivityRecord } from '../../src/types'

const ACTIVITY_FILTERS = ['all', 'expense', 'note', 'budget', 'task'] as const

export default function ActivityScreen() {
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow, updateUserLocal } = useAuthSync()
  const { showToast } = useToast()

  const [activities, setActivities] = useState<ActivityRecord[]>([])
  const [filter, setFilter] = useState<(typeof ACTIVITY_FILTERS)[number]>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [sendingBeat, setSendingBeat] = useState(false)

  const sessionId = useMemo(() => generateUuid(), [])

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    setActivities(db.listActivities(userId))
  }, [db, userId])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const res = await activityApi.list(60)
      if (db) {
        db.saveActivities(userId, res.activities)
        loadLocal()
      } else {
        setActivities(res.activities)
      }
    } catch {
      loadLocal()
    }
  }, [db, userId, loadLocal])

  useFocusEffect(
    useCallback(() => {
      loadLocal()
      void fetchRemote()
    }, [loadLocal, fetchRemote]),
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchRemote()
    setRefreshing(false)
  }

  const handleHeartbeat = async () => {
    setSendingBeat(true)
    try {
      await activityApi.sendHeartbeat('expenses', sessionId)
      await fetchRemote()
      showToast('Activity check-in logged', 'success')
    } catch {
      showToast('Check-in unavailable offline', 'warning')
    } finally {
      setSendingBeat(false)
    }
  }

  const toggleAlertPref = async (key: 'spendingAlerts' | 'dailySummary', next: boolean) => {
    if (!user) return
    try {
      const res = await profileApi.updateNotifications({
        notificationPreferences: { [key]: next },
      })
      if (res.user) updateUserLocal(res.user)
      showToast('Alert preferences updated', 'success')
    } catch {
      showToast('Connect to internet to save preferences', 'warning')
    }
  }

  const filtered = useMemo(() => {
    if (filter === 'all') return activities
    return activities.filter((a) => a.type.toLowerCase().includes(filter))
  }, [activities, filter])

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.topHeader}>
        <Text style={[styles.screenTitle, { color: palette.text }]}>Activity</Text>
        <Badge
          label={syncState.isOnline ? 'Live Monitoring' : 'Cached Log'}
          tone={syncState.isOnline ? 'success' : 'warning'}
        />
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      <GlassCard style={{ marginBottom: 14 }}>
        <View style={styles.cardTop}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Focus & Session Heartbeat</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              Keep your activity timeline & reminders synced with your active workspace.
            </Text>
          </View>
        </View>
        <Button
          title="Log Activity Check-In"
          icon="radio-outline"
          variant="secondary"
          onPress={handleHeartbeat}
          loading={sendingBeat}
          style={{ marginTop: 12 }}
        />

        <View style={[styles.prefRow, { borderTopColor: palette.border }]}>
          <Text style={[styles.prefText, { color: palette.text }]}>Spending Alerts</Text>
          <Switch
            value={user?.notificationPreferences?.spendingAlerts ?? true}
            onValueChange={(v) => void toggleAlertPref('spendingAlerts', v)}
          />
        </View>
        <View style={[styles.prefRow, { borderTopColor: palette.border }]}>
          <Text style={[styles.prefText, { color: palette.text }]}>Daily Summary</Text>
          <Switch
            value={user?.notificationPreferences?.dailySummary ?? true}
            onValueChange={(v) => void toggleAlertPref('dailySummary', v)}
          />
        </View>
      </GlassCard>

      <View style={styles.filterRow}>
        {ACTIVITY_FILTERS.map((f) => {
          const active = filter === f
          return (
            <TouchableOpacity
              key={f}
              onPress={() => setFilter(f)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? palette.accent : palette.surface,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text
                style={{
                  color: active ? '#FFFFFF' : palette.textSecondary,
                  fontSize: 12,
                  fontWeight: '600',
                }}
              >
                {f.charAt(0).toUpperCase() + f.slice(1)}
              </Text>
            </TouchableOpacity>
          )
        })}
      </View>

      {filtered.length === 0 ? (
        <EmptyState
          icon="pulse-outline"
          title="No activity logged"
          subtitle="Transactions, notes, and security actions appear here automatically."
        />
      ) : (
        <GlassCard>
          {filtered.map((item, idx) => (
            <View
              key={item._id}
              style={[
                styles.itemRow,
                idx > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined,
              ]}
            >
              <View style={[styles.dotIcon, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name="sparkles-outline" size={16} color={palette.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: palette.text }]}>{item.title}</Text>
                <Text style={[styles.itemMeta, { color: palette.textMuted }]}>
                  {item.type.replace(/_/g, ' ')} • {item.createdAt.slice(0, 16).replace('T', ' ')}
                </Text>
              </View>
            </View>
          ))}
        </GlassCard>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardSub: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  prefRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    marginTop: 12,
    borderTopWidth: 1,
  },
  prefText: { fontSize: 14.5, fontWeight: '600' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 11 },
  dotIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  itemTitle: { fontSize: 14, fontWeight: '600' },
  itemMeta: { fontSize: 12, marginTop: 2 },
})
