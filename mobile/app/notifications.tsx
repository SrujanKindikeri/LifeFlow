import React, { useCallback, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { notificationsApi } from '../src/api/domain'
import { Badge, Button, EmptyState, GlassCard, Screen, SegmentedControl } from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type { NotificationItem, NotificationLogEntry } from '../src/types'

export default function NotificationsScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { userId, db } = useAuthSync()
  const { showToast } = useToast()

  const [tab, setTab] = useState<'inbox' | 'history'>('inbox')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [logs, setLogs] = useState<NotificationLogEntry[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    setItems(db.listNotifications(userId))
  }, [db, userId])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const [inboxRes, histRes] = await Promise.all([
        notificationsApi.list(false),
        notificationsApi.history(1, 25),
      ])
      setItems(inboxRes.notifications ?? [])
      setLogs(histRes.history ?? histRes.logs ?? [])
      if (db) db.saveNotifications(userId, inboxRes.notifications ?? [])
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
    await fetchRemote()
    setRefreshing(false)
  }

  const handleMarkAllRead = async () => {
    try {
      await notificationsApi.markAllRead()
      await fetchRemote()
      showToast('All notifications marked read', 'success')
    } catch {
      showToast('Connect to internet to update notifications', 'warning')
    }
  }

  const handleToggleRead = async (n: NotificationItem) => {
    try {
      await notificationsApi.markRead(n._id, !n.read)
      await fetchRemote()
    } catch {
      showToast('Offline — unable to update read state', 'warning')
    }
  }

  const handleDelete = async (id: string) => {
    try {
      await notificationsApi.remove(id)
      await fetchRemote()
    } catch {
      showToast('Offline — unable to delete notification', 'warning')
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={24} color={palette.accent} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: palette.text }]}>Notifications</Text>
        <Button
          title="Read All"
          variant="ghost"
          onPress={handleMarkAllRead}
          style={{ height: 34, paddingHorizontal: 8 }}
        />
      </View>

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { label: 'In-App', value: 'inbox' },
          { label: 'Delivery Logs', value: 'history' },
        ]}
      />

      <View style={{ marginTop: 14 }}>
        {tab === 'inbox' ? (
          items.length === 0 ? (
            <EmptyState
              icon="notifications-off-outline"
              title="You're all caught up"
              subtitle="Budget alerts, payment notices, and daily summaries will appear here."
            />
          ) : (
            items.map((n) => (
              <GlassCard
                key={n._id}
                style={[styles.notifCard, !n.read ? { borderColor: palette.accent } : undefined]}
              >
                <TouchableOpacity onPress={() => void handleToggleRead(n)}>
                  <View style={styles.notifTop}>
                    <Text style={[styles.notifTitle, { color: palette.text }]}>{n.title}</Text>
                    {!n.read ? <Badge label="Unread" tone="accent" /> : null}
                  </View>
                  <Text style={[styles.notifMsg, { color: palette.textSecondary }]}>{n.message}</Text>
                </TouchableOpacity>
                <View style={styles.notifFooter}>
                  <Text style={[styles.notifTime, { color: palette.textMuted }]}>
                    {n.createdAt.slice(0, 16).replace('T', ' ')}
                  </Text>
                  <TouchableOpacity onPress={() => void handleDelete(n._id)}>
                    <Ionicons name="trash-outline" size={16} color={palette.textMuted} />
                  </TouchableOpacity>
                </View>
              </GlassCard>
            ))
          )
        ) : logs.length === 0 ? (
          <EmptyState
            icon="mail-outline"
            title="No delivery logs yet"
            subtitle="Push and email notification delivery records appear here when sent."
          />
        ) : (
          logs.map((log) => (
            <GlassCard key={log._id} style={styles.notifCard}>
              <View style={styles.notifTop}>
                <Text style={[styles.notifTitle, { color: palette.text }]}>
                  {log.typeLabel || log.type}
                </Text>
                <Badge
                  label={log.status}
                  tone={log.status === 'sent' ? 'success' : log.status === 'failed' ? 'danger' : 'neutral'}
                />
              </View>
              <Text style={[styles.notifMsg, { color: palette.textSecondary }]}>
                {log.emailSubject || log.contentPreview}
              </Text>
              <Text style={[styles.notifTime, { color: palette.textMuted, marginTop: 6 }]}>
                {(log.sentAt || log.scheduledAt).slice(0, 16).replace('T', ' ')}
              </Text>
            </GlassCard>
          ))
        )}
      </View>
    </Screen>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  backBtn: { padding: 4 },
  title: { fontSize: 22, fontWeight: '800', flex: 1, marginLeft: 4 },
  notifCard: { marginBottom: 10 },
  notifTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  notifTitle: { fontSize: 15, fontWeight: '700', flex: 1, marginRight: 8 },
  notifMsg: { fontSize: 13.5, lineHeight: 19 },
  notifFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  notifTime: { fontSize: 12 },
})
