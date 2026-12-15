import React, { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation, useRoute } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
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
} from '../src/components/ui'
import { dailyIntelligenceApi, goalsApi, weeklyPlanningApi } from '../src/api/domain'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

type PlanningSection = 'weekly' | 'goals' | 'intelligence'

export default function PlanningScreen() {
  const navigation = useNavigation()
  const route = useRoute()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const initialSection = ((route.params as { section?: PlanningSection } | undefined)?.section) ?? 'weekly'
  const [section, setSection] = useState<PlanningSection>(initialSection)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [weeklyData, setWeeklyData] = useState<Record<string, unknown> | null>(null)
  const [goals, setGoals] = useState<Array<Record<string, unknown>>>([])
  const [briefingType, setBriefingType] = useState<'morning' | 'evening'>('morning')
  const [briefing, setBriefing] = useState<Record<string, unknown> | null>(null)

  const [goalModal, setGoalModal] = useState(false)
  const [goalTitle, setGoalTitle] = useState('')
  const [goalDesc, setGoalDesc] = useState('')
  const [goalDate, setGoalDate] = useState('')
  const [savingGoal, setSavingGoal] = useState(false)

  const load = useCallback(async () => {
    setErrorMsg(null)
    try {
      if (section === 'weekly') {
        const res = await weeklyPlanningApi.get()
        setWeeklyData(res)
      } else if (section === 'goals') {
        const res = await goalsApi.list()
        setGoals(Array.isArray(res.goals) ? res.goals : [])
      } else {
        const res = await dailyIntelligenceApi.get(briefingType)
        setBriefing(res)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load planning data')
    } finally {
      setLoading(false)
    }
  }, [section, briefingType])

  useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  async function createGoal() {
    if (!goalTitle.trim()) {
      showToast('Goal title is required', 'warning')
      return
    }
    setSavingGoal(true)
    try {
      const res = await goalsApi.create({
        title: goalTitle.trim(),
        description: goalDesc.trim() || undefined,
        targetDate: goalDate.trim() || undefined,
      })
      setGoals((prev) => [res.goal, ...prev])
      setGoalModal(false)
      setGoalTitle('')
      setGoalDesc('')
      setGoalDate('')
      showToast('Goal created', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create goal', 'danger')
    } finally {
      setSavingGoal(false)
    }
  }

  function deleteGoal(id: string) {
    Alert.alert('Delete Goal', 'Remove this goal?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await goalsApi.remove(id)
            setGoals((prev) => prev.filter((g) => String(g._id) !== id))
          } catch {
            showToast('Failed to delete goal', 'danger')
          }
        },
      },
    ])
  }

  async function regenerateBriefing() {
    try {
      const res = await dailyIntelligenceApi.regenerate(briefingType)
      setBriefing(res)
      showToast('Briefing refreshed', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Please wait before regenerating', 'warning')
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        title={section === 'weekly' ? 'Weekly Planning' : section === 'goals' ? 'Goals' : 'Daily Intelligence'}
        subtitle="Plan, track milestones & review briefings"
        onBack={() => navigation.goBack()}
        right={
          section === 'goals' ? (
            <TouchableOpacity
              onPress={() => setGoalModal(true)}
              style={[styles.addBtn, { backgroundColor: palette.accent }]}
            >
              <Ionicons name="add" size={22} color="#fff" />
            </TouchableOpacity>
          ) : null
        }
      />

      <View style={{ marginBottom: 14 }}>
        <SegmentedControl
          value={section}
          onChange={setSection}
          options={[
            { label: 'Weekly', value: 'weekly' },
            { label: 'Goals', value: 'goals' },
            { label: 'Briefing', value: 'intelligence' },
          ]}
        />
      </View>

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={load} /> : null}

      {loading ? (
        <SkeletonCard lines={4} />
      ) : section === 'weekly' ? (
        <View>
          <GlassCard style={{ marginBottom: 12 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>This Week Overview</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              Tasks scheduled: {Array.isArray(weeklyData?.tasks) ? weeklyData.tasks.length : 0} ·
              Habits tracked: {Array.isArray(weeklyData?.habits) ? weeklyData.habits.length : 0}
            </Text>
          </GlassCard>
          {Array.isArray(weeklyData?.tasks) && weeklyData.tasks.length > 0 ? (
            (weeklyData.tasks as Array<Record<string, unknown>>).slice(0, 10).map((t, i) => (
              <GlassCard key={String(t._id ?? i)} style={{ marginBottom: 8 }}>
                <View style={styles.row}>
                  <Text style={[styles.itemTitle, { color: palette.text, flex: 1 }]}>{String(t.title ?? 'Task')}</Text>
                  <Badge label={t.completed ? 'Done' : String(t.priority ?? 'medium')} tone={t.completed ? 'success' : 'info'} />
                </View>
              </GlassCard>
            ))
          ) : (
            <EmptyState icon="calendar-outline" title="No tasks this week" subtitle="Tasks with due dates this week appear here." />
          )}
        </View>
      ) : section === 'goals' ? (
        goals.length === 0 ? (
          <EmptyState
            icon="flag-outline"
            title="No goals yet"
            subtitle="Set personal or career milestones and track progress."
            action={<Button title="Create Goal" onPress={() => setGoalModal(true)} icon="add-circle-outline" />}
          />
        ) : (
          goals.map((g) => (
            <GlassCard key={String(g._id)} style={{ marginBottom: 10 }}>
              <View style={styles.row}>
                <Text style={[styles.itemTitle, { color: palette.text, flex: 1 }]}>{String(g.title ?? 'Goal')}</Text>
                <TouchableOpacity onPress={() => deleteGoal(String(g._id))}>
                  <Ionicons name="trash-outline" size={18} color={palette.danger} />
                </TouchableOpacity>
              </View>
              {g.description ? (
                <Text style={[styles.cardSub, { color: palette.textSecondary }]}>{String(g.description)}</Text>
              ) : null}
              {g.targetDate ? (
                <Text style={[styles.cardSub, { color: palette.accent }]}>Target: {String(g.targetDate).slice(0, 10)}</Text>
              ) : null}
            </GlassCard>
          ))
        )
      ) : (
        <View>
          <View style={{ marginBottom: 12 }}>
            <SegmentedControl
              value={briefingType}
              onChange={setBriefingType}
              options={[
                { label: 'Morning Briefing', value: 'morning' },
                { label: 'Evening Review', value: 'evening' },
              ]}
            />
          </View>
          <GlassCard style={{ marginBottom: 12 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              {briefingType === 'morning' ? 'Morning Intelligence' : 'Evening Intelligence'}
            </Text>
            <Text style={[styles.cardSub, { color: palette.textSecondary, marginTop: 6, lineHeight: 20 }]}>
              {String((briefing?.briefing as Record<string, unknown> | undefined)?.summary ?? briefing?.summary ?? 'Your daily summary is ready.')}
            </Text>
            <Button
              title="Regenerate Briefing"
              variant="secondary"
              icon="refresh-outline"
              onPress={regenerateBriefing}
              style={{ marginTop: 12 }}
            />
          </GlassCard>
        </View>
      )}

      <BottomSheetModal visible={goalModal} onClose={() => setGoalModal(false)} title="New Goal">
        <InputField label="Goal Title" value={goalTitle} onChangeText={setGoalTitle} placeholder="Master System Design" />
        <InputField label="Description" value={goalDesc} onChangeText={setGoalDesc} placeholder="Key milestones..." multiline />
        <InputField label="Target Date (YYYY-MM-DD)" value={goalDate} onChangeText={setGoalDate} placeholder="2026-12-31" autoCapitalize="none" />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Cancel" variant="secondary" onPress={() => setGoalModal(false)} style={{ flex: 1 }} />
          <Button title="Save" onPress={createGoal} loading={savingGoal} style={{ flex: 1 }} />
        </View>
      </BottomSheetModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  addBtn: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardSub: { fontSize: 13, marginTop: 4 },
  itemTitle: { fontSize: 15, fontWeight: '700' },
})
