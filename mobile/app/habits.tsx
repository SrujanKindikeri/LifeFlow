import React, { useCallback, useMemo, useState } from 'react'
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { habitsApi, routinesApi } from '../src/api/domain'
import { generateUuid } from '../src/db/sqlite'
import {
  MOBILE_HABIT_CATEGORIES,
  WEEKDAY_SHORT,
  calculateMobileHabitStats,
  calculateMobileWeeklyReport,
  computeMobileRoutineProgress,
  formatYmdInTz,
  syncDeviceHabitAndRoutineReminders,
} from '../src/habits/engine'
import { Badge, Button, EmptyState, GlassCard, Screen, SyncBanner } from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type {
  HabitCategory,
  HabitLogRecord,
  HabitRecord,
  RoutineActivityRecord,
  RoutineLogRecord,
  RoutineRecord,
} from '../src/types'

type MobileTab = 'today' | 'routines' | 'report'

export default function HabitsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()

  const timezone = user?.timezone || 'Asia/Kolkata'
  const today = useMemo(() => formatYmdInTz(new Date(), timezone), [timezone])

  const [tab, setTab] = useState<MobileTab>('today')
  const [habits, setHabits] = useState<HabitRecord[]>([])
  const [habitLogs, setHabitLogs] = useState<HabitLogRecord[]>([])
  const [routines, setRoutines] = useState<RoutineRecord[]>([])
  const [routineLogs, setRoutineLogs] = useState<RoutineLogRecord[]>([])
  const [refreshing, setRefreshing] = useState(false)

  // Habit modal state
  const [habitModal, setHabitModal] = useState(false)
  const [editingHabit, setEditingHabit] = useState<HabitRecord | null>(null)
  const [hName, setHName] = useState('')
  const [hIcon, setHIcon] = useState('⭐')
  const [hDesc, setHDesc] = useState('')
  const [hCategory, setHCategory] = useState<HabitCategory>('other')
  const [hSchedType, setHSchedType] = useState<'daily' | 'weekdays' | 'custom'>('daily')
  const [hDays, setHDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [hReminder, setHReminder] = useState(false)
  const [hReminderTime, setHReminderTime] = useState('09:00')
  const [savingHabit, setSavingHabit] = useState(false)

  // Routine modal state
  const [routineModal, setRoutineModal] = useState(false)
  const [editingRoutine, setEditingRoutine] = useState<RoutineRecord | null>(null)
  const [rName, setRName] = useState('')
  const [rType, setRType] = useState<'morning' | 'evening' | 'custom'>('morning')
  const [rPrefTime, setRPrefTime] = useState('07:30')
  const [rReminder, setRReminder] = useState(false)
  const [rActivities, setRActivities] = useState<RoutineActivityRecord[]>([])
  const [newActTitle, setNewActTitle] = useState('')
  const [savingRoutine, setSavingRoutine] = useState(false)

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    setHabits(db.listHabits(userId))
    setHabitLogs(db.listHabitLogs(userId))
    setRoutines(db.listRoutines(userId))
    setRoutineLogs(db.listRoutineLogs(userId))
  }, [db, userId])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const [hr, hlr, rr, rlr] = await Promise.all([
        habitsApi.list(),
        habitsApi.listLogs(90, timezone),
        routinesApi.list(),
        routinesApi.listLogs(30, timezone),
      ])
      if (db) {
        db.upsertSyncedHabits(userId, hr.habits)
        db.upsertSyncedHabitLogs(userId, hlr.logs)
        db.upsertSyncedRoutines(userId, rr.routines)
        db.upsertSyncedRoutineLogs(userId, rlr.logs)
        loadLocal()
      } else {
        setHabits(hr.habits)
        setHabitLogs(hlr.logs)
        setRoutines(rr.routines)
        setRoutineLogs(rlr.logs)
      }
      void syncDeviceHabitAndRoutineReminders(hr.habits, rr.routines, timezone)
    } catch {
      loadLocal()
    }
  }, [db, userId, timezone, loadLocal])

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

  const weekly = useMemo(
    () => calculateMobileWeeklyReport(habits, habitLogs, today),
    [habits, habitLogs, today],
  )

  const openCreateHabit = () => {
    setEditingHabit(null)
    setHName('')
    setHIcon('⭐')
    setHDesc('')
    setHCategory('other')
    setHSchedType('daily')
    setHDays([1, 2, 3, 4, 5])
    setHReminder(false)
    setHReminderTime('09:00')
    setHabitModal(true)
  }

  const openEditHabit = (h: HabitRecord) => {
    setEditingHabit(h)
    setHName(h.name)
    setHIcon(h.icon)
    setHDesc(h.description ?? '')
    setHCategory((h.category ?? 'other') as HabitCategory)
    setHSchedType(h.scheduleType ?? 'daily')
    setHDays(Array.isArray(h.scheduledDays) && h.scheduledDays.length ? h.scheduledDays : [1, 2, 3, 4, 5])
    setHReminder(Boolean(h.reminderEnabled))
    setHReminderTime(h.reminderTime || h.preferredTime || '09:00')
    setHabitModal(true)
  }

  const saveHabit = async () => {
    if (!hName.trim() || !userId) {
      showToast('Habit name is required', 'warning')
      return
    }
    setSavingHabit(true)
    const now = new Date().toISOString()
    const payload = {
      name: hName.trim(),
      icon: hIcon || '⭐',
      description: hDesc.trim() || undefined,
      category: hCategory,
      frequency: hSchedType === 'daily' ? ('daily' as const) : ('weekly' as const),
      scheduleType: hSchedType,
      scheduledDays: hSchedType === 'daily' ? [] : hDays,
      target: editingHabit?.target ?? 1,
      startDate: editingHabit?.startDate ?? today,
      paused: editingHabit?.paused ?? false,
      reminderEnabled: hReminder,
      reminderTime: hReminder ? hReminderTime : '',
    }
    try {
      if (editingHabit) {
        await habitsApi.update(editingHabit._id, payload)
      } else {
        await habitsApi.create(payload)
      }
      await fetchRemote()
      showToast(editingHabit ? 'Habit updated' : 'Habit created', 'success')
      setHabitModal(false)
    } catch {
      if (db) {
        const record: HabitRecord = {
          ...(editingHabit ?? {
            _id: `local_${generateUuid()}`,
            userId,
            serverRevision: 0,
            syncStatus: 'pending_sync',
            createdAt: now,
          }),
          ...payload,
          updatedAt: now,
          syncStatus: 'pending_sync',
        }
        db.saveLocalHabit(userId, record)
        loadLocal()
        void syncDeviceHabitAndRoutineReminders(db.listHabits(userId), db.listRoutines(userId), timezone)
        showToast('Saved offline — will sync when online', 'info')
        setHabitModal(false)
      } else {
        showToast('Unable to save habit', 'danger')
      }
    } finally {
      setSavingHabit(false)
    }
  }

  const toggleHabitComplete = async (h: HabitRecord, completedToday: boolean) => {
    if (!userId) return
    const nextCompleted = !completedToday
    try {
      await habitsApi.log({
        habitId: h._id,
        date: today,
        completed: nextCompleted,
        status: nextCompleted ? 'completed' : undefined,
        timezone,
      })
      await fetchRemote()
    } catch {
      if (db) {
        const now = new Date().toISOString()
        const existing = habitLogs.find((l) => l.habitId === h._id && l.date === today)
        db.saveLocalHabitLog(
          userId,
          {
            _id: existing?._id ?? `local_${generateUuid()}`,
            userId,
            habitId: h._id,
            date: today,
            completed: nextCompleted,
            status: 'completed',
            serverRevision: existing?.serverRevision ?? 0,
            syncStatus: 'pending_sync',
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          },
          !nextCompleted,
        )
        loadLocal()
        showToast('Logged offline', 'info')
      }
    }
  }

  const togglePauseHabit = async (h: HabitRecord) => {
    if (!userId) return
    const nextPaused = !h.paused
    try {
      await habitsApi.update(h._id, { paused: nextPaused })
      await fetchRemote()
    } catch {
      if (db) {
        db.saveLocalHabit(userId, { ...h, paused: nextPaused, updatedAt: new Date().toISOString() })
        loadLocal()
      }
    }
  }

  const confirmDeleteHabit = (h: HabitRecord) => {
    Alert.alert('Delete Habit', `Remove "${h.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await habitsApi.remove(h._id)
            await fetchRemote()
          } catch {
            if (db && userId) {
              db.markHabitDeleted(userId, h._id, h.serverRevision)
              loadLocal()
            }
          }
        },
      },
    ])
  }

  const openCreateRoutine = (type: 'morning' | 'evening' | 'custom' = 'morning') => {
    setEditingRoutine(null)
    setRName(type === 'morning' ? 'Morning Routine' : type === 'evening' ? 'Evening Wind-Down' : 'Custom Routine')
    setRType(type)
    setRPrefTime(type === 'morning' ? '07:30' : type === 'evening' ? '21:30' : '12:00')
    setRReminder(false)
    setRActivities([])
    setNewActTitle('')
    setRoutineModal(true)
  }

  const openEditRoutine = (r: RoutineRecord) => {
    setEditingRoutine(r)
    setRName(r.name)
    setRType(r.type)
    setRPrefTime(r.preferredTime || '07:30')
    setRReminder(r.reminderEnabled)
    setRActivities([...r.activities].sort((a, b) => a.order - b.order))
    setNewActTitle('')
    setRoutineModal(true)
  }

  const saveRoutine = async () => {
    if (!rName.trim() || !userId) {
      showToast('Routine name is required', 'warning')
      return
    }
    setSavingRoutine(true)
    const now = new Date().toISOString()
    const payload = {
      name: rName.trim(),
      type: rType,
      icon: rType === 'evening' ? '🌙' : rType === 'morning' ? '🌅' : '✨',
      preferredTime: rPrefTime,
      reminderEnabled: rReminder,
      reminderTime: rReminder ? rPrefTime : '',
      scheduledDays: [],
      paused: editingRoutine?.paused ?? false,
      activities: rActivities.map((a, idx) => ({ ...a, order: idx })),
    }
    try {
      if (editingRoutine) {
        await routinesApi.update(editingRoutine._id, payload)
      } else {
        await routinesApi.create(payload)
      }
      await fetchRemote()
      showToast(editingRoutine ? 'Routine updated' : 'Routine created', 'success')
      setRoutineModal(false)
    } catch {
      if (db) {
        const record: RoutineRecord = {
          ...(editingRoutine ?? {
            _id: `local_${generateUuid()}`,
            userId,
            serverRevision: 0,
            syncStatus: 'pending_sync',
            createdAt: now,
          }),
          ...payload,
          updatedAt: now,
          syncStatus: 'pending_sync',
        }
        db.saveLocalRoutine(userId, record)
        loadLocal()
        showToast('Routine saved offline', 'info')
        setRoutineModal(false)
      }
    } finally {
      setSavingRoutine(false)
    }
  }

  const toggleRoutineActivity = async (r: RoutineRecord, actId: string, done: boolean) => {
    if (!userId) return
    const nextStatus = done ? 'pending' : 'completed'
    try {
      await routinesApi.log({
        routineId: r._id,
        date: today,
        activityId: actId,
        status: nextStatus,
        timezone,
      })
      await fetchRemote()
    } catch {
      if (db) {
        const now = new Date().toISOString()
        const existing = routineLogs.find((l) => l.routineId === r._id && l.date === today)
        const prevEntries = existing?.entries ?? []
        const filtered = prevEntries.filter((e) => e.activityId !== actId)
        const nextEntries =
          nextStatus === 'pending'
            ? filtered
            : [...filtered, { activityId: actId, status: 'completed' as const, completedAt: now }]
        db.saveLocalRoutineLog(userId, {
          _id: existing?._id ?? `local_${generateUuid()}`,
          userId,
          routineId: r._id,
          date: today,
          entries: nextEntries,
          serverRevision: existing?.serverRevision ?? 0,
          syncStatus: 'pending_sync',
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        })
        loadLocal()
      }
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={palette.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>Habits &amp; Routines</Text>
          <Text style={[styles.subtitle, { color: palette.textMuted }]}>
            {weekly.completed}/{weekly.scheduled} this week ({weekly.percentage}%)
          </Text>
        </View>
        <Badge
          label={syncState.isOnline ? 'Synced' : 'Offline'}
          tone={syncState.isOnline ? 'success' : 'warning'}
        />
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      {/* Tab selector */}
      <View style={[styles.tabBar, { backgroundColor: palette.surfaceMuted }]}>
        {(['today', 'routines', 'report'] as const).map((t) => (
          <TouchableOpacity
            key={t}
            onPress={() => setTab(t)}
            style={[
              styles.tabItem,
              tab === t ? { backgroundColor: palette.accent } : undefined,
            ]}
          >
            <Text style={[styles.tabText, { color: tab === t ? '#fff' : palette.textSecondary }]}>
              {t === 'today' ? 'Habits' : t === 'routines' ? `Routines (${routines.length})` : 'Weekly Report'}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'today' && (
        <>
          <View style={styles.actionRow}>
            <Button title="+ New Habit" onPress={openCreateHabit} style={{ flex: 1 }} />
            <Button
              title="+ Routine"
              variant="secondary"
              onPress={() => openCreateRoutine('morning')}
              style={{ flex: 1 }}
            />
          </View>

          {habits.length === 0 ? (
            <EmptyState
              icon="flame-outline"
              title="No habits yet"
              subtitle="Create daily, weekday, or custom interval habits to track streaks."
            />
          ) : (
            habits.map((h) => {
              const st = calculateMobileHabitStats(h, habitLogs, today)
              return (
                <GlassCard key={h._id} style={{ marginBottom: 10 }}>
                  <View style={styles.habitRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.habitName, { color: palette.text }]}>
                        {h.icon} {h.name} {h.paused ? '(Paused)' : ''}
                      </Text>
                      <Text style={[styles.habitMeta, { color: palette.textMuted }]}>
                        🔥 {st.currentStreak}d streak · Best {st.longestStreak}d · {st.completionPercentage}%
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={() => void togglePauseHabit(h)}
                      style={styles.iconBtn}
                    >
                      <Ionicons
                        name={h.paused ? 'play-outline' : 'pause-outline'}
                        size={18}
                        color={palette.textMuted}
                      />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => openEditHabit(h)} style={styles.iconBtn}>
                      <Ionicons name="create-outline" size={18} color={palette.textMuted} />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => confirmDeleteHabit(h)} style={styles.iconBtn}>
                      <Ionicons name="trash-outline" size={18} color="#ef4444" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={Boolean(h.paused)}
                      onPress={() => void toggleHabitComplete(h, st.completedToday)}
                      style={[
                        styles.checkBtn,
                        {
                          backgroundColor: st.completedToday ? palette.accent : palette.surfaceMuted,
                        },
                      ]}
                    >
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={st.completedToday ? '#fff' : palette.textMuted}
                      />
                    </TouchableOpacity>
                  </View>
                </GlassCard>
              )
            })
          )}
        </>
      )}

      {tab === 'routines' && (
        <>
          <View style={styles.actionRow}>
            <Button title="🌅 Morning" variant="secondary" onPress={() => openCreateRoutine('morning')} style={{ flex: 1 }} />
            <Button title="🌙 Evening" variant="secondary" onPress={() => openCreateRoutine('evening')} style={{ flex: 1 }} />
            <Button title="✨ Custom" onPress={() => openCreateRoutine('custom')} style={{ flex: 1 }} />
          </View>

          {routines.length === 0 ? (
            <EmptyState
              icon="sunny-outline"
              title="No routines yet"
              subtitle="Build Morning, Evening, or Custom routines with step-by-step checklists."
            />
          ) : (
            routines.map((r) => {
              const prog = computeMobileRoutineProgress(
                r,
                routineLogs.find((l) => l.routineId === r._id && l.date === today),
              )
              const log = routineLogs.find((l) => l.routineId === r._id && l.date === today)
              return (
                <GlassCard key={r._id} style={{ marginBottom: 12 }}>
                  <View style={styles.habitRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.habitName, { color: palette.text }]}>
                        {r.icon} {r.name}
                      </Text>
                      <Text style={[styles.habitMeta, { color: palette.textMuted }]}>
                        {prog.completedCount}/{prog.total} done ({prog.percentage}%)
                        {r.preferredTime ? ` · ${r.preferredTime}` : ''}
                      </Text>
                    </View>
                    <TouchableOpacity onPress={() => openEditRoutine(r)} style={styles.iconBtn}>
                      <Ionicons name="create-outline" size={18} color={palette.textMuted} />
                    </TouchableOpacity>
                  </View>
                  {r.activities.map((a) => {
                    const done = Boolean(
                      log?.entries.some((e) => e.activityId === a.id && e.status === 'completed'),
                    )
                    return (
                      <TouchableOpacity
                        key={a.id}
                        onPress={() => void toggleRoutineActivity(r, a.id, done)}
                        style={styles.activityRow}
                      >
                        <Ionicons
                          name={done ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={done ? palette.accent : palette.textMuted}
                        />
                        <Text
                          style={[
                            styles.activityText,
                            { color: palette.text, textDecorationLine: done ? 'line-through' : 'none' },
                          ]}
                        >
                          {a.title}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </GlassCard>
              )
            })
          )}
        </>
      )}

      {tab === 'report' && (
        <GlassCard>
          <Text style={[styles.habitName, { color: palette.text, marginBottom: 8 }]}>
            Weekly Summary ({weekly.weekStart} to {weekly.weekEnd})
          </Text>
          <View style={styles.statGrid}>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: palette.text }]}>{weekly.scheduled}</Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>Scheduled</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: '#10b981' }]}>{weekly.completed}</Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>Completed</Text>
            </View>
            <View style={styles.statBox}>
              <Text style={[styles.statVal, { color: '#ef4444' }]}>{weekly.missed}</Text>
              <Text style={[styles.statLbl, { color: palette.textMuted }]}>Missed</Text>
            </View>
          </View>
        </GlassCard>
      )}

      {/* Habit Create/Edit Modal */}
      <Modal visible={habitModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBody, { backgroundColor: palette.surface }]}>
            <ScrollView>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingHabit ? 'Edit Habit' : 'New Habit'}
              </Text>
              <TextInput
                placeholder="Habit name (e.g. Reading, Water)"
                placeholderTextColor={palette.textMuted}
                value={hName}
                onChangeText={setHName}
                style={[styles.input, { color: palette.text, borderColor: palette.border }]}
              />
              <TextInput
                placeholder="Description (optional)"
                placeholderTextColor={palette.textMuted}
                value={hDesc}
                onChangeText={setHDesc}
                style={[styles.input, { color: palette.text, borderColor: palette.border }]}
              />
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Category</Text>
              <View style={styles.chipWrap}>
                {MOBILE_HABIT_CATEGORIES.map((c) => (
                  <TouchableOpacity
                    key={c.key}
                    onPress={() => setHCategory(c.key)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: hCategory === c.key ? palette.accent : palette.surfaceMuted,
                      },
                    ]}
                  >
                    <Text style={{ color: hCategory === c.key ? '#fff' : palette.text, fontSize: 12 }}>
                      {c.emoji} {c.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Schedule</Text>
              <View style={styles.chipWrap}>
                {(['daily', 'weekdays', 'custom'] as const).map((s) => (
                  <TouchableOpacity
                    key={s}
                    onPress={() => setHSchedType(s)}
                    style={[
                      styles.chip,
                      { backgroundColor: hSchedType === s ? palette.accent : palette.surfaceMuted },
                    ]}
                  >
                    <Text style={{ color: hSchedType === s ? '#fff' : palette.text, fontSize: 12 }}>
                      {s}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {hSchedType !== 'daily' && (
                <View style={styles.chipWrap}>
                  {WEEKDAY_SHORT.map((lbl, idx) => {
                    const sel = hDays.includes(idx)
                    return (
                      <TouchableOpacity
                        key={lbl}
                        onPress={() =>
                          setHDays((prev) =>
                            prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort(),
                          )
                        }
                        style={[
                          styles.chip,
                          { backgroundColor: sel ? palette.accent : palette.surfaceMuted },
                        ]}
                      >
                        <Text style={{ color: sel ? '#fff' : palette.text, fontSize: 12 }}>{lbl}</Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              )}
              <View style={styles.switchRow}>
                <Text style={{ color: palette.text }}>Reminder ({hReminderTime})</Text>
                <Switch value={hReminder} onValueChange={setHReminder} />
              </View>
              {hReminder && (
                <TextInput
                  placeholder="HH:MM (e.g. 09:00)"
                  placeholderTextColor={palette.textMuted}
                  value={hReminderTime}
                  onChangeText={setHReminderTime}
                  style={[styles.input, { color: palette.text, borderColor: palette.border }]}
                />
              )}
              <View style={styles.modalActions}>
                <Button title="Cancel" variant="secondary" onPress={() => setHabitModal(false)} style={{ flex: 1 }} />
                <Button title={savingHabit ? 'Saving...' : 'Save'} onPress={() => void saveHabit()} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Routine Create/Edit Modal */}
      <Modal visible={routineModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBody, { backgroundColor: palette.surface }]}>
            <ScrollView>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingRoutine ? 'Edit Routine' : 'New Routine'}
              </Text>
              <TextInput
                placeholder="Routine name"
                placeholderTextColor={palette.textMuted}
                value={rName}
                onChangeText={setRName}
                style={[styles.input, { color: palette.text, borderColor: palette.border }]}
              />
              <View style={styles.chipWrap}>
                {(['morning', 'evening', 'custom'] as const).map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setRType(t)}
                    style={[
                      styles.chip,
                      { backgroundColor: rType === t ? palette.accent : palette.surfaceMuted },
                    ]}
                  >
                    <Text style={{ color: rType === t ? '#fff' : palette.text, fontSize: 12 }}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                <TextInput
                  placeholder="Add activity step..."
                  placeholderTextColor={palette.textMuted}
                  value={newActTitle}
                  onChangeText={setNewActTitle}
                  style={[styles.input, { flex: 1, marginBottom: 0, color: palette.text, borderColor: palette.border }]}
                />
                <Button
                  title="Add"
                  variant="secondary"
                  onPress={() => {
                    if (!newActTitle.trim()) return
                    setRActivities((prev) => [
                      ...prev,
                      {
                        id: `act_${Date.now()}_${prev.length}`,
                        title: newActTitle.trim(),
                        order: prev.length,
                      },
                    ])
                    setNewActTitle('')
                  }}
                />
              </View>
              {rActivities.map((a, idx) => (
                <View key={a.id} style={styles.activityRow}>
                  <Text style={{ flex: 1, color: palette.text }}>
                    {idx + 1}. {a.title}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setRActivities((prev) => prev.filter((x) => x.id !== a.id))}
                  >
                    <Ionicons name="close-circle" size={18} color="#ef4444" />
                  </TouchableOpacity>
                </View>
              ))}
              <View style={styles.switchRow}>
                <Text style={{ color: palette.text }}>Reminder ({rPrefTime})</Text>
                <Switch value={rReminder} onValueChange={setRReminder} />
              </View>
              <View style={styles.modalActions}>
                <Button title="Cancel" variant="secondary" onPress={() => setRoutineModal(false)} style={{ flex: 1 }} />
                <Button title={savingRoutine ? 'Saving...' : 'Save'} onPress={() => void saveRoutine()} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  backBtn: { padding: 4 },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 2 },
  tabBar: { flexDirection: 'row', borderRadius: 14, padding: 4, marginBottom: 12, gap: 4 },
  tabItem: { flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center' },
  tabText: { fontSize: 12, fontWeight: '600' },
  actionRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  habitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  habitName: { fontSize: 15, fontWeight: '600' },
  habitMeta: { fontSize: 12, marginTop: 2 },
  iconBtn: { padding: 6 },
  checkBtn: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  activityText: { fontSize: 14, flex: 1 },
  statGrid: { flexDirection: 'row', gap: 8 },
  statBox: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.03)' },
  statVal: { fontSize: 18, fontWeight: '700' },
  statLbl: { fontSize: 11, marginTop: 2 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalBody: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, maxHeight: '88%' },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, fontSize: 14 },
  fieldLabel: { fontSize: 12, fontWeight: '600', marginBottom: 6, marginTop: 4 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 10 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 8 },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
})
