import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { calendarApi, tasksApi } from '../src/api/domain'
import {
  addDaysYmd,
  addMonthsYmd,
  buildMobileOfflineCalendar,
  formatYmdLocal,
  getDowYmd,
  getWeekDatesForYmd,
  localDateTimeToUtcMs,
  MOBILE_CATEGORY_META,
  syncDeviceCalendarReminders,
} from '../src/calendar/engine'
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  InputField,
  Screen,
  SegmentedControl,
  SyncBanner,
} from '../src/components/ui'
import {
  registerAndroidPushNotifications,
  scheduleLocalAndroidReminder,
} from '../src/notifications/push'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type {
  CalendarCategory,
  RecurrenceFrequency,
  TaskRecord,
  UnifiedMobileCalendarItem,
} from '../src/types'

type MobileCalendarView = 'month' | 'week' | 'day'

const WEEKDAYS_MON = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const WEEKDAYS_SUN = [
  { idx: 0, label: 'S' },
  { idx: 1, label: 'M' },
  { idx: 2, label: 'T' },
  { idx: 3, label: 'W' },
  { idx: 4, label: 'T' },
  { idx: 5, label: 'F' },
  { idx: 6, label: 'S' },
]

const CATEGORIES: CalendarCategory[] = [
  'personal',
  'class',
  'meeting',
  'appointment',
  'deadline',
  'work',
  'health',
  'other',
]

const RECURRENCE_OPTIONS: Array<{ value: RecurrenceFrequency; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
]

const REMINDER_OFFSETS = [0, 5, 10, 15, 30, 60, 1440]

export default function CalendarScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()

  const userTz = user?.timezone || 'Asia/Kolkata'
  const todayStr = useMemo(() => formatYmdLocal(new Date(), userTz), [userTz])

  const [viewMode, setViewMode] = useState<MobileCalendarView>('month')
  const [cursorDate, setCursorDate] = useState(todayStr)
  const [selectedDate, setSelectedDate] = useState(todayStr)
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')

  const [byDate, setByDate] = useState<Record<string, UnifiedMobileCalendarItem[]>>({})
  const [overdueTasks, setOverdueTasks] = useState<TaskRecord[]>([])
  const [unscheduledTasks, setUnscheduledTasks] = useState<TaskRecord[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [isOfflineView, setIsOfflineView] = useState(false)

  // Event modal state
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<UnifiedMobileCalendarItem | null>(null)
  const [editScope, setEditScope] = useState<'series' | 'occurrence'>('series')
  const [saving, setSaving] = useState(false)

  const [titleInput, setTitleInput] = useState('')
  const [descInput, setDescInput] = useState('')
  const [categoryInput, setCategoryInput] = useState<CalendarCategory>('personal')
  const [locationInput, setLocationInput] = useState('')
  const [startDateInput, setStartDateInput] = useState(todayStr)
  const [endDateInput, setEndDateInput] = useState(todayStr)
  const [startTimeInput, setStartTimeInput] = useState('09:00')
  const [endTimeInput, setEndTimeInput] = useState('10:00')
  const [allDayInput, setAllDayInput] = useState(false)
  const [recFreqInput, setRecFreqInput] = useState<RecurrenceFrequency>('none')
  const [recIntervalInput, setRecIntervalInput] = useState('1')
  const [recDaysInput, setRecDaysInput] = useState<number[]>([getDowYmd(todayStr)])
  const [recEndDateInput, setRecEndDateInput] = useState('')
  const [remindersInput, setRemindersInput] = useState<number[]>([15])
  const [attendeeInput, setAttendeeInput] = useState('')

  // Schedule Task modal state
  const [taskModalOpen, setTaskModalOpen] = useState(false)
  const [incompleteTasks, setIncompleteTasks] = useState<TaskRecord[]>([])
  const [selectedTaskId, setSelectedTaskId] = useState('')
  const [taskDateInput, setTaskDateInput] = useState(todayStr)
  const [taskTimeInput, setTaskTimeInput] = useState('09:00')
  const [taskRecInput, setTaskRecInput] = useState<TaskRecord['recurring']>('none')
  const [savingTask, setSavingTask] = useState(false)

  const { rangeFrom, rangeTo, weekDates } = useMemo(() => {
    if (viewMode === 'day') {
      return { rangeFrom: cursorDate, rangeTo: cursorDate, weekDates: [cursorDate] }
    }
    if (viewMode === 'week') {
      const wd = getWeekDatesForYmd(cursorDate)
      return { rangeFrom: wd[0], rangeTo: wd[6], weekDates: wd }
    }
    const [y, m] = cursorDate.split('-').map(Number)
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
    return {
      rangeFrom: `${cursorDate.slice(0, 7)}-01`,
      rangeTo: `${cursorDate.slice(0, 7)}-${String(lastDay).padStart(2, '0')}`,
      weekDates: getWeekDatesForYmd(cursorDate),
    }
  }, [viewMode, cursorDate])

  const loadOffline = useCallback(() => {
    if (!db || !userId) return
    const off = buildMobileOfflineCalendar(
      db,
      userId,
      rangeFrom,
      rangeTo,
      todayStr,
      searchQuery,
      categoryFilter,
    )
    setByDate(off.byDate)
    setOverdueTasks(off.overdueTasks)
    setUnscheduledTasks(off.unscheduledTasks)
  }, [db, userId, rangeFrom, rangeTo, todayStr, searchQuery, categoryFilter])

  const fetchOnline = useCallback(async () => {
    if (!userId) return
    try {
      const data = await calendarApi.getTimeline({
        from: rangeFrom,
        to: rangeTo,
        tz: userTz,
        q: searchQuery.trim() || undefined,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
      })
      setByDate(data.byDate ?? {})
      setOverdueTasks(data.overdueTasks ?? [])
      setUnscheduledTasks(data.unscheduledTasks ?? [])
      setIsOfflineView(false)
      if (db) {
        await syncDeviceCalendarReminders(db, userId, userTz).catch(() => undefined)
      }
    } catch {
      setIsOfflineView(true)
      loadOffline()
    }
  }, [userId, rangeFrom, rangeTo, userTz, searchQuery, categoryFilter, db, loadOffline])

  useFocusEffect(
    useCallback(() => {
      loadOffline()
      void fetchOnline()
    }, [loadOffline, fetchOnline]),
  )

  useEffect(() => {
    void fetchOnline()
  }, [fetchOnline])

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchOnline()
    setRefreshing(false)
  }

  const stepPeriod = (dir: -1 | 1) => {
    if (viewMode === 'day') {
      const next = addDaysYmd(cursorDate, dir)
      setCursorDate(next)
      setSelectedDate(next)
    } else if (viewMode === 'week') {
      const next = addDaysYmd(cursorDate, dir * 7)
      setCursorDate(next)
      setSelectedDate(next)
    } else {
      const next = addMonthsYmd(`${cursorDate.slice(0, 7)}-01`, dir, 1)
      setCursorDate(next)
      setSelectedDate(next)
    }
  }

  const goToday = () => {
    setCursorDate(todayStr)
    setSelectedDate(todayStr)
  }

  const openCreateModal = (date = selectedDate) => {
    setEditingItem(null)
    setEditScope('series')
    setTitleInput('')
    setDescInput('')
    setCategoryInput('personal')
    setLocationInput('')
    setStartDateInput(date)
    setEndDateInput(date)
    setStartTimeInput('09:00')
    setEndTimeInput('10:00')
    setAllDayInput(false)
    setRecFreqInput('none')
    setRecIntervalInput('1')
    setRecDaysInput([getDowYmd(date)])
    setRecEndDateInput('')
    setRemindersInput([15])
    setAttendeeInput('')
    setEventModalOpen(true)
  }

  const populateEditModal = (item: UnifiedMobileCalendarItem, scope: 'series' | 'occurrence') => {
    setEditingItem(item)
    setEditScope(scope)
    setTitleInput(item.title)
    setDescInput(item.description ?? '')
    setCategoryInput((item.category as CalendarCategory) || 'personal')
    setLocationInput(item.location ?? '')
    setStartDateInput(item.date)
    setEndDateInput(item.endDate ?? item.date)
    setStartTimeInput(item.startTime ?? '09:00')
    setEndTimeInput(item.endTime ?? item.startTime ?? '10:00')
    setAllDayInput(Boolean(item.allDay))
    setRecFreqInput(scope === 'occurrence' ? 'none' : (item.recurrence?.frequency ?? 'none'))
    setRecIntervalInput(String(item.recurrence?.interval ?? 1))
    setRecDaysInput(
      item.recurrence?.daysOfWeek?.length ? item.recurrence.daysOfWeek : [getDowYmd(item.date)],
    )
    setRecEndDateInput(item.recurrence?.endDate ?? '')
    setRemindersInput(item.reminderMinutesBefore ?? [15])
    setAttendeeInput((item.attendees ?? []).map((a) => a.name).join(', '))
    setEventModalOpen(true)
  }

  const handleEditPress = (item: UnifiedMobileCalendarItem) => {
    if (item.isRecurring && !item.seriesMasterId) {
      Alert.alert(
        'Edit Recurring Event',
        `Update only this occurrence (${item.date}) or the entire recurring series?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'This Occurrence', onPress: () => populateEditModal(item, 'occurrence') },
          { text: 'Entire Series', onPress: () => populateEditModal(item, 'series') },
        ],
      )
      return
    }
    populateEditModal(item, 'series')
  }

  const performDelete = async (item: UnifiedMobileCalendarItem, scope: 'series' | 'occurrence') => {
    try {
      await calendarApi.deleteEvent(item.id, {
        scope,
        occurrenceDate: scope === 'occurrence' ? item.date : undefined,
      })
      showToast(scope === 'occurrence' ? 'Occurrence deleted' : 'Event deleted', 'success')
      await syncNow()
      await fetchOnline()
    } catch {
      if (db && userId) {
        if (scope === 'series') {
          db.deleteCalendarEventOffline(userId, item.id)
          loadOffline()
          showToast('Deleted offline — will sync later', 'info')
          return
        }
      }
      showToast('Failed to delete event', 'danger')
    }
  }

  const handleDeletePress = (item: UnifiedMobileCalendarItem) => {
    if (item.isRecurring && !item.seriesMasterId) {
      Alert.alert(
        'Delete Recurring Event',
        `Delete only ${item.date} or the entire series?`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'This Occurrence', onPress: () => void performDelete(item, 'occurrence') },
          { text: 'Entire Series', style: 'destructive', onPress: () => void performDelete(item, 'series') },
        ],
      )
    } else {
      Alert.alert('Delete Event', `Delete "${item.title}"?`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void performDelete(item, 'series') },
      ])
    }
  }

  const handleSaveEvent = async () => {
    if (!titleInput.trim()) {
      showToast('Please enter an event title', 'warning')
      return
    }
    if (endDateInput < startDateInput) {
      showToast('End date cannot precede start date', 'warning')
      return
    }
    if (!allDayInput && endDateInput === startDateInput && endTimeInput < startTimeInput) {
      showToast('End time cannot precede start time', 'warning')
      return
    }

    setSaving(true)
    const attendees = attendeeInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name }))

    const payload = {
      title: titleInput.trim(),
      description: descInput.trim(),
      category: categoryInput,
      color: MOBILE_CATEGORY_META[categoryInput]?.color ?? '#2563eb',
      location: locationInput.trim(),
      startDate: startDateInput,
      endDate: endDateInput,
      startTime: allDayInput ? undefined : startTimeInput,
      endTime: allDayInput ? undefined : endTimeInput,
      allDay: allDayInput,
      timezone: userTz,
      attendees,
      recurrence: {
        frequency: recFreqInput,
        interval: Math.max(1, parseInt(recIntervalInput, 10) || 1),
        daysOfWeek: recFreqInput === 'weekly' || recFreqInput === 'custom' ? recDaysInput : [],
        endDate: recEndDateInput.trim() || null,
        count: null,
      },
      reminderMinutesBefore: remindersInput,
    }

    // Request notification permission + schedule device alarm locally
    if (remindersInput.length > 0) {
      await registerAndroidPushNotifications().catch(() => undefined)
    }

    try {
      let savedEventId = editingItem?.id ?? ''
      if (editingItem) {
        const res = await calendarApi.updateEvent(editingItem.id, {
          ...payload,
          scope: editScope,
          ...(editScope === 'occurrence' ? { occurrenceDate: editingItem.date } : {}),
        })
        savedEventId = res.event._id
        showToast(editScope === 'occurrence' ? 'Updated this occurrence' : 'Event updated', 'success')
      } else {
        const res = await calendarApi.createEvent(payload)
        savedEventId = res.event._id
        showToast('Event created', 'success')
      }

      // Schedule local Android AlarmManager reminder for upcoming start
      const startMs = localDateTimeToUtcMs(
        startDateInput,
        allDayInput ? '09:00' : startTimeInput,
        userTz,
      )
      for (const mins of remindersInput) {
        const triggerMs = startMs - mins * 60_000
        if (triggerMs > Date.now()) {
          await scheduleLocalAndroidReminder({
            id: `cal_${savedEventId}_${startDateInput}_${mins}`,
            triggerAtMs: triggerMs,
            title: `${MOBILE_CATEGORY_META[categoryInput].label}: ${payload.title}`,
            body: `${startDateInput}${allDayInput ? ' (All day)' : ` at ${startTimeInput}`}${payload.location ? ` · ${payload.location}` : ''}`,
            data: { url: '/app/calendar', eventId: savedEventId },
          }).catch(() => false)
        }
      }

      setEventModalOpen(false)
      await syncNow()
      await fetchOnline()
    } catch {
      if (db && userId) {
        const startMs = localDateTimeToUtcMs(
          startDateInput,
          allDayInput ? '09:00' : startTimeInput,
          userTz,
        )
        const endMs = localDateTimeToUtcMs(
          endDateInput,
          allDayInput ? '23:59' : endTimeInput,
          userTz,
        )
        const saved = editingItem
          ? db.updateCalendarEventOffline(userId, editingItem.id, payload)
          : db.createCalendarEventOffline(userId, {
              ...payload,
              startAt: new Date(startMs).toISOString(),
              endAt: new Date(endMs).toISOString(),
              excludedDates: [],
            })
        if (saved) {
          await syncDeviceCalendarReminders(db, userId, userTz).catch(() => undefined)
        }
        setEventModalOpen(false)
        loadOffline()
        showToast('Saved offline — will sync automatically', 'info')
      } else {
        showToast('Unable to save event', 'danger')
      }
    } finally {
      setSaving(false)
    }
  }

  const toggleTaskDone = async (item: UnifiedMobileCalendarItem) => {
    const nextCompleted = item.status !== 'completed'
    try {
      await tasksApi.update(item.id, { completed: nextCompleted })
      showToast(nextCompleted ? 'Task completed' : 'Task reopened', 'success')
      await fetchOnline()
    } catch {
      if (db && userId) {
        db.updateTaskOffline(userId, item.id, { completed: nextCompleted })
        loadOffline()
        showToast('Updated offline — queued for sync', 'info')
        return
      }
      showToast('Failed to update task', 'danger')
    }
  }

  const openScheduleTask = async () => {
    setTaskDateInput(selectedDate)
    setTaskModalOpen(true)
    try {
      const res = await tasksApi.list({ completed: false })
      setIncompleteTasks(res.tasks ?? [])
      if (res.tasks?.length) {
        setSelectedTaskId(res.tasks[0]._id)
        setTaskTimeInput(res.tasks[0].dueTime || '09:00')
        setTaskRecInput(res.tasks[0].recurring || 'none')
      }
    } catch {
      const localTasks = db && userId ? db.listTasks(userId).filter((t) => !t.completed) : [...unscheduledTasks, ...overdueTasks]
      setIncompleteTasks(localTasks)
      if (localTasks.length) setSelectedTaskId(localTasks[0]._id)
    }
  }

  const handleScheduleTask = async () => {
    if (!selectedTaskId) return
    setSavingTask(true)
    try {
      await tasksApi.update(selectedTaskId, {
        dueDate: taskDateInput,
        dueTime: taskTimeInput.trim() || undefined,
        recurring: taskRecInput,
      })
      showToast('Task scheduled on calendar', 'success')
      setTaskModalOpen(false)
      await fetchOnline()
    } catch {
      if (db && userId) {
        db.updateTaskOffline(userId, selectedTaskId, {
          dueDate: taskDateInput,
          dueTime: taskTimeInput.trim() || undefined,
          recurring: taskRecInput,
        })
        setTaskModalOpen(false)
        loadOffline()
        showToast('Scheduled offline — queued for sync', 'info')
      } else {
        showToast('Failed to schedule task', 'danger')
      }
    } finally {
      setSavingTask(false)
    }
  }

  const monthCells = useMemo(() => {
    const [y, m] = cursorDate.split('-').map(Number)
    const firstDow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const offset = firstDow === 0 ? 6 : firstDow - 1
    const arr: Array<{ day: number | null; ymd: string | null }> = [
      ...Array.from({ length: offset }, () => ({ day: null, ymd: null })),
      ...Array.from({ length: daysInMonth }, (_, i) => {
        const d = i + 1
        return { day: d, ymd: `${cursorDate.slice(0, 7)}-${String(d).padStart(2, '0')}` }
      }),
    ]
    while (arr.length % 7 !== 0) arr.push({ day: null, ymd: null })
    return arr
  }, [cursorDate])

  const selectedItems = byDate[selectedDate] ?? []
  const monthLabel = useMemo(() => {
    const [y, m] = cursorDate.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    })
  }, [cursorDate])

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      {/* Top Bar */}
      <View style={styles.headerRow}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[styles.iconBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="chevron-back" size={20} color={palette.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>Calendar</Text>
          <Text style={[styles.subtitle, { color: palette.textMuted }]}>
            {isOfflineView ? 'Offline Cache · ' : ''}{userTz}
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => void openScheduleTask()}
          style={[styles.iconBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
        >
          <Ionicons name="checkbox-outline" size={20} color={palette.accent} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => openCreateModal(selectedDate)}
          style={[styles.iconBtn, { backgroundColor: palette.accent, borderColor: palette.accent }]}
        >
          <Ionicons name="add" size={22} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      {/* View Switcher & Date Nav */}
      <SegmentedControl<MobileCalendarView>
        value={viewMode}
        onChange={setViewMode}
        options={[
          { label: 'Month', value: 'month' },
          { label: 'Week', value: 'week' },
          { label: 'Day', value: 'day' },
        ]}
      />

      <View style={styles.navBar}>
        <TouchableOpacity onPress={goToday} style={[styles.todayPill, { backgroundColor: palette.accentSoft }]}>
          <Text style={{ color: palette.accent, fontWeight: '700', fontSize: 12 }}>Today</Text>
        </TouchableOpacity>
        <View style={styles.navArrows}>
          <TouchableOpacity onPress={() => stepPeriod(-1)} style={styles.arrowBtn}>
            <Ionicons name="chevron-back" size={18} color={palette.text} />
          </TouchableOpacity>
          <Text style={[styles.rangeLabel, { color: palette.text }]}>
            {viewMode === 'month' ? monthLabel : viewMode === 'week' ? `${weekDates[0].slice(5)} – ${weekDates[6].slice(5)}` : selectedDate}
          </Text>
          <TouchableOpacity onPress={() => stepPeriod(1)} style={styles.arrowBtn}>
            <Ionicons name="chevron-forward" size={18} color={palette.text} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Search & Category Chips */}
      <InputField
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search classes, meetings, events, tasks..."
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[
            { key: 'all', label: 'All' },
            { key: 'class', label: 'Classes' },
            { key: 'meeting', label: 'Meetings' },
            { key: 'personal', label: 'Personal' },
            { key: 'appointment', label: 'Appointments' },
            { key: 'task', label: 'Tasks' },
          ].map((c) => {
            const active = categoryFilter === c.key
            return (
              <TouchableOpacity
                key={c.key}
                onPress={() => setCategoryFilter(c.key)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? palette.accent : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={{ color: active ? '#fff' : palette.textSecondary, fontSize: 12, fontWeight: '600' }}>
                  {c.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>

      {/* Calendar View Body */}
      {viewMode === 'month' && (
        <GlassCard style={{ marginBottom: 14 }}>
          <View style={styles.weekHeaderRow}>
            {WEEKDAYS_MON.map((w, i) => (
              <Text key={`${w}-${i}`} style={[styles.weekHdrText, { color: palette.textMuted }]}>
                {w}
              </Text>
            ))}
          </View>
          <View style={styles.monthGrid}>
            {monthCells.map((cell, idx) => {
              const ds = cell.ymd
              const dayItems = ds ? (byDate[ds] ?? []) : []
              const isToday = ds === todayStr
              const isSel = ds === selectedDate
              return (
                <TouchableOpacity
                  key={idx}
                  disabled={!ds}
                  onPress={() => ds && setSelectedDate(ds)}
                  style={[
                    styles.dayCell,
                    {
                      backgroundColor: isToday
                        ? palette.accent
                        : isSel
                          ? palette.accentSoft
                          : 'transparent',
                    },
                  ]}
                >
                  {cell.day ? (
                    <>
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: isToday || isSel ? '700' : '500',
                          color: isToday ? '#FFFFFF' : palette.text,
                        }}
                      >
                        {cell.day}
                      </Text>
                      <View style={styles.dotRow}>
                        {dayItems.slice(0, 3).map((it) => (
                          <View
                            key={it.occurrenceId}
                            style={[styles.dot, { backgroundColor: isToday ? '#fff' : it.color || palette.accent }]}
                          />
                        ))}
                      </View>
                    </>
                  ) : null}
                </TouchableOpacity>
              )
            })}
          </View>
        </GlassCard>
      )}

      {viewMode === 'week' && (
        <GlassCard style={{ marginBottom: 14 }}>
          <View style={styles.weekStrip}>
            {weekDates.map((d) => {
              const isToday = d === todayStr
              const isSel = d === selectedDate
              const count = (byDate[d] ?? []).length
              return (
                <TouchableOpacity
                  key={d}
                  onPress={() => setSelectedDate(d)}
                  style={[
                    styles.weekStripDay,
                    {
                      backgroundColor: isSel ? palette.accent : isToday ? palette.accentSoft : 'transparent',
                    },
                  ]}
                >
                  <Text style={{ fontSize: 11, color: isSel ? '#fff' : palette.textMuted }}>
                    {d.slice(8)}
                  </Text>
                  <Text style={{ fontSize: 10, fontWeight: '700', color: isSel ? '#fff' : palette.accent, marginTop: 2 }}>
                    {count > 0 ? `${count}•` : '-'}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </GlassCard>
      )}

      {/* Selected Day Schedule */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: palette.text }]}>
          Schedule · {selectedDate}
        </Text>
        <TouchableOpacity onPress={() => openCreateModal(selectedDate)}>
          <Text style={{ color: palette.accent, fontWeight: '600', fontSize: 13 }}>+ Add Event</Text>
        </TouchableOpacity>
      </View>

      <GlassCard style={{ marginBottom: 14 }}>
        {selectedItems.length === 0 ? (
          <EmptyState
            icon="calendar-clear-outline"
            title="Nothing Scheduled"
            subtitle="Tap + Add Event or the checkbox icon above to schedule a class, meeting, or task."
          />
        ) : (
          selectedItems.map((item, idx) => (
            <View
              key={item.occurrenceId}
              style={[
                styles.eventRow,
                idx > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined,
              ]}
            >
              <View style={[styles.colorBar, { backgroundColor: item.color || palette.accent }]} />
              {item.type === 'task' ? (
                <TouchableOpacity
                  onPress={() => void toggleTaskDone(item)}
                  style={{ marginRight: 10 }}
                >
                  <Ionicons
                    name={item.status === 'completed' ? 'checkbox' : 'square-outline'}
                    size={22}
                    color={item.color || palette.accent}
                  />
                </TouchableOpacity>
              ) : null}
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.eventTitle,
                    {
                      color: palette.text,
                      textDecorationLine: item.status === 'completed' ? 'line-through' : 'none',
                    },
                  ]}
                >
                  {item.title}
                </Text>
                <Text style={{ color: palette.textMuted, fontSize: 12, marginTop: 2 }}>
                  {item.allDay
                    ? 'All day'
                    : item.startTime
                      ? `${item.startTime}${item.endTime ? ` – ${item.endTime}` : ''}`
                      : item.category}
                  {item.location ? ` · ${item.location}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                  <Badge label={(item.category || item.type).replace('_', ' ')} tone="accent" />
                  {item.overdue ? <Badge label="Overdue" tone="danger" /> : null}
                  {item.isRecurring ? <Badge label="Recurring" tone="neutral" /> : null}
                  {item.lastReminderStatus ? (
                    <Badge label={item.lastReminderStatus} tone="success" />
                  ) : null}
                </View>
              </View>
              {item.type === 'calendar_event' ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TouchableOpacity onPress={() => handleEditPress(item)}>
                    <Ionicons name="create-outline" size={19} color={palette.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDeletePress(item)}>
                    <Ionicons name="trash-outline" size={19} color={palette.danger} />
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          ))
        )}
      </GlassCard>

      {/* Overdue Deadlines */}
      {overdueTasks.length > 0 ? (
        <GlassCard style={{ marginBottom: 14 }}>
          <Text style={[styles.sectionTitle, { color: palette.danger, marginBottom: 8 }]}>
            Overdue Tasks ({overdueTasks.length})
          </Text>
          {overdueTasks.slice(0, 5).map((t) => (
            <TouchableOpacity
              key={t._id}
              onPress={() => {
                setSelectedTaskId(t._id)
                setTaskDateInput(todayStr)
                setTaskTimeInput(t.dueTime || '09:00')
                setTaskModalOpen(true)
              }}
              style={styles.overdueRow}
            >
              <Text style={{ color: palette.text, fontWeight: '600', fontSize: 13, flex: 1 }}>{t.title}</Text>
              <Badge label={`Due ${t.dueDate}`} tone="danger" />
            </TouchableOpacity>
          ))}
        </GlassCard>
      ) : null}

      {/* Create / Edit Event Modal */}
      <Modal visible={eventModalOpen} animationType="slide" onRequestClose={() => setEventModalOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top', 'bottom']}>
          <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingItem ? (editScope === 'occurrence' ? `Edit ${editingItem.date}` : 'Edit Event') : 'New Event'}
              </Text>
              <TouchableOpacity onPress={() => setEventModalOpen(false)}>
                <Ionicons name="close" size={24} color={palette.text} />
              </TouchableOpacity>
            </View>

            <InputField label="Title" value={titleInput} onChangeText={setTitleInput} placeholder="Class, Meeting, Dentist..." />

            <Text style={[styles.label, { color: palette.textSecondary }]}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {CATEGORIES.map((cat) => {
                  const active = categoryInput === cat
                  const meta = MOBILE_CATEGORY_META[cat]
                  return (
                    <TouchableOpacity
                      key={cat}
                      onPress={() => setCategoryInput(cat)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? meta.color : palette.surface,
                          borderColor: active ? meta.color : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ color: active ? '#fff' : palette.text, fontSize: 12, fontWeight: '600' }}>
                        {meta.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>
            </ScrollView>

            <InputField label="Location" value={locationInput} onChangeText={setLocationInput} placeholder="Room 201 / Zoom link" />

            <View style={styles.switchRow}>
              <Text style={{ color: palette.text, fontWeight: '600' }}>All-Day Event</Text>
              <Switch value={allDayInput} onValueChange={setAllDayInput} />
            </View>

            <InputField label="Start Date (YYYY-MM-DD)" value={startDateInput} onChangeText={setStartDateInput} />
            <InputField label="End Date (YYYY-MM-DD)" value={endDateInput} onChangeText={setEndDateInput} />

            {!allDayInput ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <InputField label="Start (HH:MM)" value={startTimeInput} onChangeText={setStartTimeInput} />
                </View>
                <View style={{ flex: 1 }}>
                  <InputField label="End (HH:MM)" value={endTimeInput} onChangeText={setEndTimeInput} />
                </View>
              </View>
            ) : null}

            {editScope !== 'occurrence' ? (
              <>
                <Text style={[styles.label, { color: palette.textSecondary }]}>Recurrence</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {RECURRENCE_OPTIONS.map((opt) => {
                      const active = recFreqInput === opt.value
                      return (
                        <TouchableOpacity
                          key={opt.value}
                          onPress={() => setRecFreqInput(opt.value)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.accent : palette.surface,
                              borderColor: active ? palette.accent : palette.border,
                            },
                          ]}
                        >
                          <Text style={{ color: active ? '#fff' : palette.text, fontSize: 12, fontWeight: '600' }}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                </ScrollView>

                {(recFreqInput === 'weekly' || recFreqInput === 'custom') ? (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={[styles.label, { color: palette.textSecondary }]}>Weekdays</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {WEEKDAYS_SUN.map((wd) => {
                        const active = recDaysInput.includes(wd.idx)
                        return (
                          <TouchableOpacity
                            key={wd.idx}
                            onPress={() =>
                              setRecDaysInput((p) =>
                                active ? p.filter((x) => x !== wd.idx) : [...p, wd.idx],
                              )
                            }
                            style={[
                              styles.weekdayCircle,
                              {
                                backgroundColor: active ? palette.accent : palette.surface,
                                borderColor: active ? palette.accent : palette.border,
                              },
                            ]}
                          >
                            <Text style={{ color: active ? '#fff' : palette.text, fontWeight: '700' }}>
                              {wd.label}
                            </Text>
                          </TouchableOpacity>
                        )
                      })}
                    </View>
                  </View>
                ) : null}

                {recFreqInput !== 'none' ? (
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <InputField label="Interval" value={recIntervalInput} onChangeText={setRecIntervalInput} keyboardType="number-pad" />
                    </View>
                    <View style={{ flex: 1 }}>
                      <InputField label="Until (YYYY-MM-DD)" value={recEndDateInput} onChangeText={setRecEndDateInput} placeholder="Optional" />
                    </View>
                  </View>
                ) : null}
              </>
            ) : null}

            <Text style={[styles.label, { color: palette.textSecondary }]}>Reminders Before Start</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              {REMINDER_OFFSETS.map((m) => {
                const active = remindersInput.includes(m)
                const lbl = m === 0 ? 'At start' : m >= 60 ? `${m / 60}h` : `${m}m`
                return (
                  <TouchableOpacity
                    key={m}
                    onPress={() =>
                      setRemindersInput((p) =>
                        active ? p.filter((x) => x !== m) : [...p, m].slice(0, 5),
                      )
                    }
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active ? palette.accent : palette.surface,
                        borderColor: active ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: active ? '#fff' : palette.text, fontSize: 12, fontWeight: '600' }}>
                      {lbl}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>

            <InputField
              label="Attendees (comma separated)"
              value={attendeeInput}
              onChangeText={setAttendeeInput}
              placeholder="Alex, Priya"
            />
            <InputField
              label="Description"
              value={descInput}
              onChangeText={setDescInput}
              multiline
              placeholder="Notes, room instructions..."
            />

            <Button
              title={editingItem ? 'Save Changes' : 'Create Event'}
              loading={saving}
              onPress={() => void handleSaveEvent()}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Schedule Existing Task Modal */}
      <Modal visible={taskModalOpen} animationType="slide" onRequestClose={() => setTaskModalOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: palette.background }} edges={['top', 'bottom']}>
          <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>Schedule Existing Task</Text>
              <TouchableOpacity onPress={() => setTaskModalOpen(false)}>
                <Ionicons name="close" size={24} color={palette.text} />
              </TouchableOpacity>
            </View>

            {incompleteTasks.length === 0 ? (
              <EmptyState
                icon="checkmark-done-outline"
                title="No Pending Tasks"
                subtitle="All tasks are completed."
              />
            ) : (
              <>
                <Text style={[styles.label, { color: palette.textSecondary }]}>Select Task</Text>
                {incompleteTasks.slice(0, 12).map((t) => {
                  const active = selectedTaskId === t._id
                  return (
                    <TouchableOpacity
                      key={t._id}
                      onPress={() => setSelectedTaskId(t._id)}
                      style={[
                        styles.taskPickRow,
                        {
                          backgroundColor: active ? palette.accentSoft : palette.surface,
                          borderColor: active ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text style={{ color: palette.text, fontWeight: '600', flex: 1 }}>{t.title}</Text>
                      <Text style={{ color: palette.textMuted, fontSize: 11 }}>{t.dueDate || 'Unscheduled'}</Text>
                    </TouchableOpacity>
                  )
                })}

                <InputField label="Date (YYYY-MM-DD)" value={taskDateInput} onChangeText={setTaskDateInput} />
                <InputField label="Time (HH:MM)" value={taskTimeInput} onChangeText={setTaskTimeInput} />

                <Text style={[styles.label, { color: palette.textSecondary }]}>Recurrence</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
                  {(['none', 'daily', 'weekly', 'monthly'] as const).map((r) => {
                    const active = taskRecInput === r
                    return (
                      <TouchableOpacity
                        key={r}
                        onPress={() => setTaskRecInput(r)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? palette.accent : palette.surface,
                            borderColor: active ? palette.accent : palette.border,
                          },
                        ]}
                      >
                        <Text style={{ color: active ? '#fff' : palette.text, fontSize: 12, textTransform: 'capitalize' }}>
                          {r}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>

                <Button title="Save Task Schedule" loading={savingTask} onPress={() => void handleScheduleTask()} />
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  iconBtn: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 1 },
  navBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 12 },
  todayPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  navArrows: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  arrowBtn: { padding: 6 },
  rangeLabel: { fontSize: 14, fontWeight: '700', minWidth: 120, textAlign: 'center' },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  weekHeaderRow: { flexDirection: 'row', marginBottom: 6 },
  weekHdrText: { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '700' },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  dayCell: { width: '14.2857%', aspectRatio: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
  dotRow: { flexDirection: 'row', gap: 2, marginTop: 2 },
  dot: { width: 4, height: 4, borderRadius: 2 },
  weekStrip: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  weekStripDay: { flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: 'center' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  eventRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 12 },
  colorBar: { width: 4, alignSelf: 'stretch', borderRadius: 4, marginRight: 10 },
  eventTitle: { fontSize: 15, fontWeight: '600' },
  overdueRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  modalBody: { padding: 20, paddingBottom: 40 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  modalTitle: { fontSize: 20, fontWeight: '700' },
  label: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', marginBottom: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  weekdayCircle: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  taskPickRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, marginBottom: 8, gap: 8 },
})
