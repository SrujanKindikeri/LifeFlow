import React, { useCallback, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { appUpdatesApi, notificationsApi } from '../src/api/domain'
import { secureStorage } from '../src/security/secureStorage'
import { resolveAndroidNotificationRoute } from '../src/notifications/push'
import { Badge, Button, EmptyState, GlassCard, Screen, SegmentedControl } from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type { NotificationItem, NotificationLogEntry } from '../src/types'

export default function NotificationsScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { userId, db, appUpdateInfo, openAppUpdateModal, checkForAppUpdates } = useAuthSync()
  const { showToast } = useToast()

  const [tab, setTab] = useState<'inbox' | 'history'>('inbox')
  const [historyFilter, setHistoryFilter] = useState<'all' | 'push_in_app' | 'email' | 'failed' | 'skipped'>('all')
  const [items, setItems] = useState<NotificationItem[]>([])
  const [logs, setLogs] = useState<NotificationLogEntry[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMoreLogs, setHasMoreLogs] = useState(false)
  const [loadingMoreLogs, setLoadingMoreLogs] = useState(false)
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
        notificationsApi.history(1, 20),
      ])
      setItems(inboxRes.notifications ?? [])
      setLogs(histRes.history ?? histRes.logs ?? [])
      setHasMoreLogs(Boolean(histRes.hasMore))
      setNextCursor(histRes.nextCursor ?? null)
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

  const handleLoadMoreLogs = async () => {
    if (!hasMoreLogs || loadingMoreLogs || !nextCursor) return
    setLoadingMoreLogs(true)
    try {
      const res = await notificationsApi.history(1, 20, nextCursor)
      const incoming = res.history ?? res.logs ?? []
      setLogs((prev) => {
        const seen = new Set(prev.map((x) => x._id))
        return [...prev, ...incoming.filter((x) => !seen.has(x._id))]
      })
      setHasMoreLogs(Boolean(res.hasMore))
      setNextCursor(res.nextCursor ?? null)
    } catch {
      showToast('Unable to load older notifications', 'warning')
    } finally {
      setLoadingMoreLogs(false)
    }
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

  const handleOpenNotification = async (n: NotificationItem) => {
    if (!n.read) {
      void notificationsApi.markRead(n._id, true).catch(() => undefined)
      setItems((prev) => prev.map((x) => (x._id === n._id ? { ...x, read: true } : x)))
    }
    const isUpdate =
      n.category === 'app_update' ||
      n.metadata?.action === 'app_update' ||
      Boolean(n.deepLink?.includes('action=app_update'))
    if (isUpdate) {
      const targetVer =
        typeof n.metadata?.version === 'string'
          ? n.metadata.version
          : appUpdateInfo?.latestRelease?.version || ''
      if (targetVer) {
        void secureStorage
          .getOrCreateMobileDeviceId()
          .then((devId) =>
            appUpdatesApi.action({
              platform: 'android',
              deviceId: devId,
              action: 'notification_opened',
              version: targetVer,
            }),
          )
          .catch(() => undefined)
      }
      if (appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease) {
        openAppUpdateModal()
      } else {
        void checkForAppUpdates(true)
      }
      return
    }
    const route = resolveAndroidNotificationRoute(n)
    if (route === '/notifications') {
      await handleToggleRead(n)
    } else {
      router.push(route)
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
                <TouchableOpacity onPress={() => void handleOpenNotification(n)}>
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
        ) : (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'push_in_app', label: 'Push & In-app' },
                  { key: 'email', label: 'Email' },
                  { key: 'failed', label: 'Failed' },
                  { key: 'skipped', label: 'Skipped' },
                ] as const
              ).map((f) => {
                const active = historyFilter === f.key
                return (
                  <TouchableOpacity
                    key={f.key}
                    onPress={() => setHistoryFilter(f.key)}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: active ? palette.accent : palette.border,
                      backgroundColor: active ? palette.accent : palette.surface,
                    }}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFFFFF' : palette.text }}>
                      {f.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>

            {(() => {
              const filtered = logs.filter((l) => {
                if (historyFilter === 'push_in_app') return l.channel !== 'email'
                if (historyFilter === 'email') return l.channel === 'email'
                if (historyFilter === 'failed') return l.deliveryStatus === 'failed' || l.deliveryStatus === 'retrying' || l.status === 'failed'
                if (historyFilter === 'skipped') return l.deliveryStatus === 'skipped' || l.status === 'skipped'
                return true
              })
              if (filtered.length === 0) {
                return (
                  <EmptyState
                    icon="mail-outline"
                    title="No matching delivery logs"
                    subtitle="Push and email notification delivery records appear here."
                  />
                )
              }
              return filtered.map((log) => {
                const statusText = log.deliveryStatusLabel || log.status
                const ds = log.deliveryStatus || log.status
                const tone =
                  ds === 'delivered' || ds === 'sent' || ds === 'sent_to_smtp'
                    ? 'success'
                    : ds === 'failed' || ds === 'dead_letter'
                      ? 'danger'
                      : 'neutral'
                return (
                  <GlassCard key={log._id} style={styles.notifCard}>
                    <View style={styles.notifTop}>
                      <Text style={[styles.notifTitle, { color: palette.text }]}>
                        {log.typeLabel || log.type}
                      </Text>
                      <Badge label={statusText} tone={tone} />
                    </View>
                    <Text style={[styles.notifMsg, { color: palette.textSecondary }]}>
                      {log.emailSubject || log.contentPreview}
                    </Text>
                    {(log.failureReason || log.skipReason) ? (
                      <Text style={[styles.notifTime, { color: palette.danger, marginTop: 4 }]}>
                        {log.failureReason || log.skipReason}
                      </Text>
                    ) : null}
                    <Text style={[styles.notifTime, { color: palette.textMuted, marginTop: 6 }]}>
                      {log.channel === 'email' ? 'Email' : 'Push/In-app'} • {(log.sentAt || log.scheduledAt).slice(0, 16).replace('T', ' ')}
                    </Text>
                  </GlassCard>
                )
              })
            })()}
            {hasMoreLogs ? (
              <Button
                title={loadingMoreLogs ? 'Loading older...' : 'Load older notifications'}
                variant="secondary"
                loading={loadingMoreLogs}
                onPress={() => void handleLoadMoreLogs()}
                style={{ marginTop: 4 }}
              />
            ) : null}
          </View>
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
