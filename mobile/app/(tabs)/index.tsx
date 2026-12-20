import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../../src/navigation/navigationRef'
import { dashboardApi, tasksApi } from '../../src/api/domain'
import { Badge, GlassCard, Screen, SyncBanner } from '../../src/components/ui'
import { useAppTheme, useAuthSync } from '../../src/providers/AppProviders'
import { EXPENSE_CATEGORY_META, formatMoney } from '../../src/theme/tokens'
import type { DashboardPayload, TaskRecord } from '../../src/types'

export default function DashboardScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow, setAssistantOpen, appUpdateInfo, openAppUpdateModal } = useAuthSync()

  const [refreshing, setRefreshing] = useState(false)
  const [overview, setOverview] = useState<DashboardPayload | null>(null)
  const [pendingTasks, setPendingTasks] = useState<TaskRecord[]>([])

  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), [])
  const currency = user?.currency || 'INR'

  const loadOfflineFirst = useCallback(() => {
    if (!db || !userId) return
    const cached = db.getDashboardCache(userId)
    const tx = db.listTransactions(userId, { month: currentMonth })
    const notes = db.listNotes(userId, { archived: false })
    const budgets = db.listBudgets(userId, currentMonth)
    const notifs = db.listNotifications(userId)

    let monthIncome = 0
    let monthExpense = 0
    for (const t of tx) {
      if (t.entryType === 'income') monthIncome += t.amount
      else monthExpense += t.amount
    }

    if (cached) {
      setOverview({
        ...cached,
        financeSummary: {
          month: currentMonth,
          income: monthIncome > 0 || tx.length > 0 ? monthIncome : cached.financeSummary.income,
          expenses: monthExpense > 0 || tx.length > 0 ? monthExpense : cached.financeSummary.expenses,
          balance:
            monthIncome > 0 || tx.length > 0
              ? monthIncome - monthExpense
              : cached.financeSummary.balance,
        },
        recentTransactions: tx.length > 0 ? tx.slice(0, 5) : cached.recentTransactions,
        recentNotes:
          notes.length > 0
            ? notes.slice(0, 4).map((n) => ({
                _id: n._id,
                title: n.title,
                content: n.content,
                updatedAt: n.updatedAt,
              }))
            : cached.recentNotes,
        budgets: budgets.length > 0 ? budgets : cached.budgets,
        notifications: notifs.length > 0 ? notifs.slice(0, 5) : cached.notifications,
      })
    } else {
      setOverview({
        user: { name: user?.name || 'LifeFlow', email: user?.email || '' },
        financeSummary: {
          month: currentMonth,
          income: monthIncome,
          expenses: monthExpense,
          balance: monthIncome - monthExpense,
        },
        spending: {
          today: 0,
          week: 0,
          month: monthExpense,
          topCategory: null,
          weeklyChart: [0, 0, 0, 0, 0, 0, 0],
        },
        budgets,
        recentTransactions: tx.slice(0, 5),
        recentNotes: notes.slice(0, 4).map((n) => ({
          _id: n._id,
          title: n.title,
          content: n.content,
          updatedAt: n.updatedAt,
        })),
        notifications: notifs.slice(0, 5),
        unreadNotifications: notifs.filter((n) => !n.read).length,
        insights: [],
      })
    }
  }, [db, userId, currentMonth, user?.name, user?.email])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const [payload, tasksRes] = await Promise.all([
        dashboardApi.getOverview(),
        tasksApi.list({ completed: false }).catch(() => ({ tasks: [] as TaskRecord[] })),
      ])
      setOverview(payload)
      setPendingTasks(Array.isArray(tasksRes.tasks) ? tasksRes.tasks.slice(0, 4) : [])
      if (db) {
        db.saveDashboardCache(userId, payload)
        db.upsertSyncedTransactions(userId, payload.recentTransactions)
        db.saveBudgets(userId, currentMonth, payload.budgets)
        db.saveNotifications(userId, payload.notifications)
      }
    } catch {
      // Offline or transient failure -> cached SQLite state remains shown seamlessly
    }
  }, [db, userId, currentMonth])

  useFocusEffect(
    useCallback(() => {
      loadOfflineFirst()
      void fetchRemote()
    }, [loadOfflineFirst, fetchRemote]),
  )

  useEffect(() => {
    if (syncState.phase === 'idle') {
      loadOfflineFirst()
    }
  }, [syncState.phase, loadOfflineFirst])

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchRemote()
    loadOfflineFirst()
    setRefreshing(false)
  }

  const income = overview?.financeSummary.income ?? 0
  const expenses = overview?.financeSummary.expenses ?? 0
  const balance = overview?.financeSummary.balance ?? income - expenses
  const unread = overview?.unreadNotifications ?? 0

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      {/* Top Bar */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.greeting, { color: palette.textMuted }]}>Welcome back</Text>
          <Text style={[styles.userTitle, { color: palette.text }]} numberOfLines={1}>
            {user?.name || overview?.user.name || 'LifeFlow'}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => router.push('/notifications')}
          style={[styles.bellBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="notifications-outline" size={22} color={palette.text} />
          {unread > 0 ? (
            <View style={[styles.bellDot, { backgroundColor: palette.danger }]}>
              <Text style={styles.bellDotText}>{unread > 9 ? '9+' : unread}</Text>
            </View>
          ) : null}
        </TouchableOpacity>
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      {appUpdateInfo?.updateAvailable && appUpdateInfo?.latestRelease ? (
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={openAppUpdateModal}
          style={{
            marginBottom: 12,
            borderRadius: 14,
            padding: 12,
            borderWidth: 1,
            borderColor: palette.accentSoft,
            backgroundColor: palette.surface,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              backgroundColor: palette.accentSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="cloud-download-outline" size={18} color={palette.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.text, fontSize: 13.5, fontWeight: '700' }}>
              LifeFlow v{appUpdateInfo.latestRelease.version} Available
            </Text>
            <Text style={{ color: palette.textMuted, fontSize: 11.5 }} numberOfLines={1}>
              Installed v{appUpdateInfo.installedVersion} · Tap to download &amp; install update
            </Text>
          </View>
          <Badge label="Update" tone="accent" />
        </TouchableOpacity>
      ) : null}

      {/* Balance Hero */}
      <GlassCard style={[styles.heroCard, { borderColor: palette.accentSoft }]}>
        <View style={styles.heroTopRow}>
          <Text style={[styles.heroLabel, { color: palette.textMuted }]}>
            {currentMonth} Net Balance
          </Text>
          <Badge label={syncState.isOnline ? 'Cloud Live' : 'Offline Cache'} tone={syncState.isOnline ? 'accent' : 'warning'} />
        </View>
        <Text
          style={[
            styles.heroAmount,
            { color: balance >= 0 ? palette.text : palette.danger },
          ]}
        >
          {formatMoney(balance, currency)}
        </Text>

        <View style={styles.splitRow}>
          <View style={[styles.splitPill, { backgroundColor: palette.successSoft }]}>
            <Ionicons name="arrow-down-circle" size={18} color={palette.success} />
            <View>
              <Text style={[styles.splitLabel, { color: palette.textMuted }]}>Income</Text>
              <Text style={[styles.splitValue, { color: palette.success }]}>
                {formatMoney(income, currency)}
              </Text>
            </View>
          </View>
          <View style={[styles.splitPill, { backgroundColor: palette.dangerSoft }]}>
            <Ionicons name="arrow-up-circle" size={18} color={palette.danger} />
            <View>
              <Text style={[styles.splitLabel, { color: palette.textMuted }]}>Expenses</Text>
              <Text style={[styles.splitValue, { color: palette.danger }]}>
                {formatMoney(expenses, currency)}
              </Text>
            </View>
          </View>
        </View>
      </GlassCard>

      {/* Quick Actions */}
      <View style={styles.quickRow}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/(tabs)/money?quick=expense')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.dangerSoft }]}>
            <Ionicons name="remove-circle-outline" size={20} color={palette.danger} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Add Expense</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/(tabs)/tasks?quick=create')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="checkbox-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>New Task</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/(tabs)/notes?quick=create')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="create-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>New Note</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/(tabs)/money?quick=income')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.successSoft }]}>
            <Ionicons name="add-circle-outline" size={20} color={palette.success} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Add Income</Text>
        </TouchableOpacity>
      </View>

      {/* AI Assistant & Secure Document Vault */}
      <View style={[styles.quickRow, { marginTop: -4 }]}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/calendar')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="calendar-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Calendar</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/habits')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="flame-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Habits</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/academic')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="school-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Academic</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => setAssistantOpen(true)}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="sparkles-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>AI Assistant</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/vault')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.warningSoft }]}>
            <Ionicons name="lock-closed-outline" size={20} color={palette.warning} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Document Vault</Text>
        </TouchableOpacity>
      </View>

      {/* Workspace Shortcuts */}
      <View style={[styles.quickRow, { marginTop: -4 }]}>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/app/projects')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.accentSoft }]}>
            <Ionicons name="folder-open-outline" size={20} color={palette.accent} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Projects</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/app/daily-intelligence')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.warningSoft }]}>
            <Ionicons name="sunny-outline" size={20} color={palette.warning} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Briefing</Text>
        </TouchableOpacity>
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push('/app/subscriptions')}
          style={[styles.quickBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <View style={[styles.quickIcon, { backgroundColor: palette.successSoft }]}>
            <Ionicons name="repeat-outline" size={20} color={palette.success} />
          </View>
          <Text style={[styles.quickLabel, { color: palette.text }]}>Finance Hub</Text>
        </TouchableOpacity>
      </View>

      {/* Pending Tasks & Deadlines */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Tasks & Deadlines</Text>
        <TouchableOpacity onPress={() => router.push('/tasks')}>
          <Text style={[styles.sectionLink, { color: palette.accent }]}>View all</Text>
        </TouchableOpacity>
      </View>
      <GlassCard style={styles.sectionCard}>
        {pendingTasks.length === 0 ? (
          <Text style={[styles.emptyInline, { color: palette.textMuted }]}>
            No pending tasks. Tap Tasks below to plan your day.
          </Text>
        ) : (
          pendingTasks.map((t) => (
            <TouchableOpacity
              key={t._id}
              onPress={() => router.push('/tasks')}
              style={{ paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
            >
              <Text style={{ color: palette.text, fontSize: 13.5, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                • {t.title}
              </Text>
              <Badge
                label={t.priority ?? 'medium'}
                tone={t.priority === 'high' ? 'danger' : t.priority === 'low' ? 'neutral' : 'warning'}
              />
            </TouchableOpacity>
          ))
        )}
      </GlassCard>

      {/* Budgets Snapshot */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Monthly Budgets</Text>
        <TouchableOpacity onPress={() => router.push('/(tabs)/money')}>
          <Text style={[styles.sectionLink, { color: palette.accent }]}>Manage</Text>
        </TouchableOpacity>
      </View>
      <GlassCard style={styles.sectionCard}>
        {(overview?.budgets ?? []).length === 0 ? (
          <Text style={[styles.emptyInline, { color: palette.textMuted }]}>
            No category budgets yet. Set limits in the Money tab.
          </Text>
        ) : (
          (overview?.budgets ?? []).slice(0, 4).map((b) => {
            const pct = Math.min(100, Math.max(0, b.pct))
            const barColor = b.overBudget ? palette.danger : pct > 80 ? palette.warning : palette.accent
            return (
              <View key={b._id} style={styles.budgetRow}>
                <View style={styles.budgetLabelRow}>
                  <Text style={[styles.budgetCat, { color: palette.text }]}>
                    {b.category.charAt(0).toUpperCase() + b.category.slice(1)}
                  </Text>
                  <Text style={[styles.budgetNums, { color: palette.textSecondary }]}>
                    {formatMoney(b.spent, currency)} / {formatMoney(b.amount, currency)}
                  </Text>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: palette.surfaceMuted }]}>
                  <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: barColor }]} />
                </View>
              </View>
            )
          })
        )}
      </GlassCard>

      {/* Recent Transactions */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Recent Transactions</Text>
        <TouchableOpacity onPress={() => router.push('/(tabs)/money')}>
          <Text style={[styles.sectionLink, { color: palette.accent }]}>See All</Text>
        </TouchableOpacity>
      </View>
      <GlassCard style={styles.sectionCard}>
        {(overview?.recentTransactions ?? []).length === 0 ? (
          <Text style={[styles.emptyInline, { color: palette.textMuted }]}>
            No transactions recorded this month.
          </Text>
        ) : (
          (overview?.recentTransactions ?? []).slice(0, 5).map((tx, idx) => {
            const meta = EXPENSE_CATEGORY_META.find((m) => m.value === tx.category)
            const isIncome = tx.entryType === 'income'
            return (
              <View
                key={tx._id}
                style={[
                  styles.listItem,
                  idx > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined,
                ]}
              >
                <View
                  style={[
                    styles.catCircle,
                    { backgroundColor: isIncome ? palette.successSoft : palette.accentSoft },
                  ]}
                >
                  <Ionicons
                    name={(meta?.icon as IoniconsIconName) || 'cash-outline'}
                    size={18}
                    color={isIncome ? palette.success : palette.accent}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.itemTitle, { color: palette.text }]} numberOfLines={1}>
                    {tx.description || meta?.label || tx.category}
                  </Text>
                  <Text style={[styles.itemSub, { color: palette.textMuted }]}>
                    {tx.date} {tx.syncStatus === 'pending_sync' ? '• Pending Sync' : ''}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.itemAmount,
                    { color: isIncome ? palette.success : palette.text },
                  ]}
                >
                  {isIncome ? '+' : '-'}
                  {formatMoney(tx.amount, currency)}
                </Text>
              </View>
            )
          })
        )}
      </GlassCard>

      {/* Recent Notes */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>Recent Notes</Text>
        <TouchableOpacity onPress={() => router.push('/(tabs)/notes')}>
          <Text style={[styles.sectionLink, { color: palette.accent }]}>Open Notes</Text>
        </TouchableOpacity>
      </View>
      <GlassCard style={styles.sectionCard}>
        {(overview?.recentNotes ?? []).length === 0 ? (
          <Text style={[styles.emptyInline, { color: palette.textMuted }]}>
            No notes saved yet. Capture a note anytime—even offline.
          </Text>
        ) : (
          (overview?.recentNotes ?? []).slice(0, 4).map((n, idx) => (
            <TouchableOpacity
              key={n._id}
              onPress={() => router.push('/(tabs)/notes')}
              style={[
                styles.noteItem,
                idx > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined,
              ]}
            >
              <Text style={[styles.itemTitle, { color: palette.text }]} numberOfLines={1}>
                {n.title || 'Untitled Note'}
              </Text>
              <Text style={[styles.itemSub, { color: palette.textMuted }]} numberOfLines={2}>
                {n.content || 'Empty note'}
              </Text>
            </TouchableOpacity>
          ))
        )}
      </GlassCard>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  greeting: { fontSize: 13, fontWeight: '500' },
  userTitle: { fontSize: 25, fontWeight: '800', letterSpacing: -0.4 },
  bellBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellDot: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bellDotText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  heroCard: { marginBottom: 14 },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroLabel: { fontSize: 13, fontWeight: '600' },
  heroAmount: { fontSize: 34, fontWeight: '800', letterSpacing: -0.8, marginTop: 6, marginBottom: 14 },
  splitRow: { flexDirection: 'row', gap: 10 },
  splitPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    padding: 12,
  },
  splitLabel: { fontSize: 11.5, fontWeight: '600' },
  splitValue: { fontSize: 15, fontWeight: '700', marginTop: 1 },
  quickRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  quickBtn: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 7,
  },
  quickIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    marginTop: 4,
  },
  sectionTitle: { fontSize: 17, fontWeight: '700' },
  sectionLink: { fontSize: 13.5, fontWeight: '600' },
  sectionCard: { marginBottom: 16 },
  emptyInline: { fontSize: 13.5, lineHeight: 19 },
  budgetRow: { marginBottom: 12 },
  budgetLabelRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  budgetCat: { fontSize: 14, fontWeight: '600' },
  budgetNums: { fontSize: 12.5, fontWeight: '600' },
  progressTrack: { height: 7, borderRadius: 999, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 999 },
  listItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 11 },
  catCircle: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  itemTitle: { fontSize: 14.5, fontWeight: '600' },
  itemSub: { fontSize: 12, marginTop: 2 },
  itemAmount: { fontSize: 14.5, fontWeight: '700' },
  noteItem: { paddingVertical: 10 },
})
