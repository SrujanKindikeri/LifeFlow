import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useNavigation, useRoute } from '@react-navigation/native'
import {
  Badge,
  BottomSheetModal,
  Button,
  EmptyState,
  ErrorBanner,
  GlassCard,
  InputField,
  PageHeader,
  Screen,
  SegmentedControl,
  SkeletonCard,
  SyncStatusPill,
} from '../../src/components/ui'
import { tasksApi } from '../../src/api/domain'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import type { TaskRecord } from '../../src/types'

type TaskFilter = 'all' | 'pending' | 'completed'

export default function TasksScreen() {
  const { palette } = useAppTheme()
  const { syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()
  const route = useRoute<any>()
  const navigation = useNavigation<any>()

  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [filter, setFilter] = useState<TaskFilter>('pending')
  const [search, setSearch] = useState('')

  // Create / Edit modal
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<TaskRecord | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium')
  const [dueDate, setDueDate] = useState('')
  const [saving, setSaving] = useState(false)

  // Focus timer modal
  const [focusTask, setFocusTask] = useState<TaskRecord | null>(null)
  const [focusSeconds, setFocusSeconds] = useState(25 * 60)
  const [focusRunning, setFocusRunning] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const loadTasks = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await tasksApi.list()
      setTasks(Array.isArray(res.tasks) ? res.tasks : [])
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load tasks')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTasks()
  }, [loadTasks])

  useEffect(() => {
    if (route.params?.quick === 'create') {
      setEditing(null)
      setTitle('')
      setDescription('')
      setPriority('medium')
      setDueDate('')
      setModalOpen(true)
      navigation.setParams({ quick: undefined })
    }
  }, [route.params, navigation])

  useEffect(() => {
    if (focusRunning) {
      timerRef.current = setInterval(() => {
        setFocusSeconds((prev) => {
          if (prev <= 1) {
            setFocusRunning(false)
            showToast('Focus session complete!', 'success')
            return 0
          }
          return prev - 1
        })
      }, 1000)
    } else if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [focusRunning, showToast])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await Promise.all([loadTasks(), syncNow()])
    setRefreshing(false)
  }, [loadTasks, syncNow])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return tasks.filter((t) => {
      if (filter === 'pending' && t.completed) return false
      if (filter === 'completed' && !t.completed) return false
      if (q && !t.title.toLowerCase().includes(q) && !(t.description ?? '').toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [tasks, filter, search])

  const counts = useMemo(() => {
    const completed = tasks.filter((t) => t.completed).length
    const high = tasks.filter((t) => !t.completed && t.priority === 'high').length
    return { total: tasks.length, pending: tasks.length - completed, completed, high }
  }, [tasks])

  function openNew() {
    setEditing(null)
    setTitle('')
    setDescription('')
    setPriority('medium')
    setDueDate('')
    setModalOpen(true)
  }

  function openEdit(t: TaskRecord) {
    setEditing(t)
    setTitle(t.title)
    setDescription(t.description ?? '')
    setPriority(t.priority ?? 'medium')
    setDueDate(t.dueDate ? t.dueDate.slice(0, 10) : '')
    setModalOpen(true)
  }

  async function handleSave() {
    if (!title.trim()) {
      showToast('Task title is required', 'warning')
      return
    }
    setSaving(true)
    try {
      if (editing) {
        const res = await tasksApi.update(editing._id, {
          title: title.trim(),
          description: description.trim() || undefined,
          priority,
          dueDate: dueDate.trim() || null,
        })
        setTasks((prev) => prev.map((x) => (x._id === editing._id ? res.task : x)))
        showToast('Task updated', 'success')
      } else {
        const res = await tasksApi.create({
          title: title.trim(),
          description: description.trim() || undefined,
          priority,
          dueDate: dueDate.trim() || undefined,
        })
        setTasks((prev) => [res.task, ...prev])
        showToast('Task created', 'success')
      }
      setModalOpen(false)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save task', 'danger')
    } finally {
      setSaving(false)
    }
  }

  async function toggleComplete(t: TaskRecord) {
    const next = !t.completed
    setTasks((prev) => prev.map((x) => (x._id === t._id ? { ...x, completed: next } : x)))
    try {
      await tasksApi.update(t._id, { completed: next })
    } catch {
      setTasks((prev) => prev.map((x) => (x._id === t._id ? { ...x, completed: !next } : x)))
      showToast('Failed to update task', 'danger')
    }
  }

  function confirmDelete(t: TaskRecord) {
    Alert.alert('Delete Task', `Delete "${t.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await tasksApi.remove(t._id)
            setTasks((prev) => prev.filter((x) => x._id !== t._id))
            showToast('Task deleted', 'info')
          } catch {
            showToast('Failed to delete task', 'danger')
          }
        },
      },
    ])
  }

  function startFocus(t: TaskRecord) {
    setFocusTask(t)
    setFocusSeconds(25 * 60)
    setFocusRunning(false)
  }

  const mm = String(Math.floor(focusSeconds / 60)).padStart(2, '0')
  const ss = String(focusSeconds % 60).padStart(2, '0')

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        title="Tasks"
        subtitle={`${counts.pending} pending · ${counts.completed} completed`}
        right={
          <TouchableOpacity
            onPress={openNew}
            accessibilityLabel="Add task"
            style={[styles.addFab, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={22} color="#fff" />
          </TouchableOpacity>
        }
      />

      <SyncStatusPill syncState={syncState} />

      <View style={styles.statsRow}>
        <GlassCard variant="subtle" style={styles.statCard}>
          <Text style={[styles.statVal, { color: palette.accent }]}>{counts.pending}</Text>
          <Text style={[styles.statLbl, { color: palette.textMuted }]}>Pending</Text>
        </GlassCard>
        <GlassCard variant="subtle" style={styles.statCard}>
          <Text style={[styles.statLbl, { color: palette.textMuted }]}>High Priority</Text>
          <Text style={[styles.statVal, { color: palette.danger }]}>{counts.high}</Text>
        </GlassCard>
        <GlassCard variant="subtle" style={styles.statCard}>
          <Text style={[styles.statVal, { color: palette.success }]}>{counts.completed}</Text>
          <Text style={[styles.statLbl, { color: palette.textMuted }]}>Done</Text>
        </GlassCard>
      </View>

      <View style={{ marginBottom: 12 }}>
        <SegmentedControl
          value={filter}
          onChange={setFilter}
          options={[
            { label: 'Pending', value: 'pending' },
            { label: 'Completed', value: 'completed' },
            { label: 'All', value: 'all' },
          ]}
        />
      </View>

      <InputField
        value={search}
        onChangeText={setSearch}
        placeholder="Search tasks..."
        autoCapitalize="none"
      />

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={loadTasks} /> : null}

      {loading ? (
        <>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
        </>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="checkbox-outline"
          title="No tasks here"
          subtitle="Tap + to add a task with priority, due date, and focus timer."
          action={<Button title="Add Task" onPress={openNew} icon="add-circle-outline" />}
        />
      ) : (
        filtered.map((t) => {
          const prioTone =
            t.priority === 'high' ? 'danger' : t.priority === 'low' ? 'neutral' : 'warning'
          return (
            <GlassCard key={t._id} style={{ marginBottom: 10 }}>
              <View style={styles.taskRow}>
                <TouchableOpacity
                  onPress={() => void toggleComplete(t)}
                  style={[
                    styles.checkBox,
                    {
                      borderColor: t.completed ? palette.success : palette.border,
                      backgroundColor: t.completed ? palette.success : 'transparent',
                    },
                  ]}
                >
                  {t.completed ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
                </TouchableOpacity>
                <TouchableOpacity style={{ flex: 1 }} onPress={() => openEdit(t)}>
                  <Text
                    style={[
                      styles.taskTitle,
                      {
                        color: t.completed ? palette.textMuted : palette.text,
                        textDecorationLine: t.completed ? 'line-through' : 'none',
                      },
                    ]}
                  >
                    {t.title}
                  </Text>
                  {t.description ? (
                    <Text style={[styles.taskDesc, { color: palette.textSecondary }]} numberOfLines={2}>
                      {t.description}
                    </Text>
                  ) : null}
                  <View style={styles.metaRow}>
                    <Badge label={t.priority ?? 'medium'} tone={prioTone} />
                    {t.dueDate ? (
                      <Text style={[styles.metaText, { color: palette.textMuted }]}>
                        Due {t.dueDate.slice(0, 10)}
                      </Text>
                    ) : null}
                  </View>
                </TouchableOpacity>
                <View style={styles.actionsCol}>
                  {!t.completed ? (
                    <TouchableOpacity onPress={() => startFocus(t)} style={styles.iconBtn}>
                      <Ionicons name="timer-outline" size={19} color={palette.accent} />
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity onPress={() => confirmDelete(t)} style={styles.iconBtn}>
                    <Ionicons name="trash-outline" size={18} color={palette.danger} />
                  </TouchableOpacity>
                </View>
              </View>
            </GlassCard>
          )
        })
      )}

      <BottomSheetModal
        visible={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Task' : 'New Task'}
      >
        <InputField label="Title" value={title} onChangeText={setTitle} placeholder="What needs to be done?" />
        <InputField
          label="Description"
          value={description}
          onChangeText={setDescription}
          placeholder="Optional details..."
          multiline
        />
        <Text style={[styles.label, { color: palette.textSecondary }]}>Priority</Text>
        <View style={{ marginBottom: 14 }}>
          <SegmentedControl
            value={priority}
            onChange={setPriority}
            options={[
              { label: 'Low', value: 'low' },
              { label: 'Medium', value: 'medium' },
              { label: 'High', value: 'high' },
            ]}
          />
        </View>
        <InputField
          label="Due Date (YYYY-MM-DD)"
          value={dueDate}
          onChangeText={setDueDate}
          placeholder="2026-12-20"
          autoCapitalize="none"
        />
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
          <Button title="Cancel" variant="secondary" onPress={() => setModalOpen(false)} style={{ flex: 1 }} />
          <Button title={editing ? 'Save' : 'Create'} onPress={handleSave} loading={saving} style={{ flex: 1 }} />
        </View>
      </BottomSheetModal>

      <BottomSheetModal
        visible={Boolean(focusTask)}
        onClose={() => {
          setFocusRunning(false)
          setFocusTask(null)
        }}
        title="Deep Focus Timer"
      >
        <View style={{ alignItems: 'center', paddingVertical: 14 }}>
          <Text style={[styles.focusTaskName, { color: palette.textSecondary }]} numberOfLines={2}>
            {focusTask?.title}
          </Text>
          <Text style={[styles.focusClock, { color: palette.accent }]}>
            {mm}:{ss}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, width: '100%', marginTop: 14 }}>
            <Button
              title={focusRunning ? 'Pause' : 'Start Focus'}
              icon={focusRunning ? 'pause' : 'play'}
              onPress={() => setFocusRunning((r) => !r)}
              style={{ flex: 1 }}
            />
            <Button
              title="Reset"
              variant="secondary"
              onPress={() => {
                setFocusRunning(false)
                setFocusSeconds(25 * 60)
              }}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </BottomSheetModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  addFab: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  statCard: { flex: 1, alignItems: 'center', paddingVertical: 12 },
  statVal: { fontSize: 20, fontWeight: '800' },
  statLbl: { fontSize: 11.5, fontWeight: '600', marginTop: 2 },
  taskRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkBox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  taskTitle: { fontSize: 15.5, fontWeight: '700' },
  taskDesc: { fontSize: 13, marginTop: 3, lineHeight: 18 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  metaText: { fontSize: 11.5, fontWeight: '600' },
  actionsCol: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  iconBtn: { padding: 6 },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  focusTaskName: { fontSize: 15, fontWeight: '600', textAlign: 'center', marginBottom: 8 },
  focusClock: { fontSize: 48, fontWeight: '800', letterSpacing: 1 },
})
