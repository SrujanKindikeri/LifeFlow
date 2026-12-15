import React, { useCallback, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { aiAssistantApi } from '../src/api/domain'
import {
  Badge,
  Button,
  GlassCard,
  InputField,
  Screen,
  SegmentedControl,
} from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import { AiMarkdownMessage } from '../src/components/AiMarkdownMessage'
import { LearningAssistantMobile } from '../src/components/LearningAssistantMobile'
import { formatMoney } from '../src/theme/tokens'
import type {
  AiChatMessageItem,
  AiPendingActionItem,
  AiProviderStatus,
  AiQueryResponse,
  AssistantPeriod,
  PersonalAiContext,
  VaultPermissionRequestItem,
} from '../src/types'

const QUICK_PROMPTS = [
  'Summarize my spending and savings this period',
  'Which budget categories are closest to their limit?',
  'What tasks, habits, and notes need attention?',
]

export default function AssistantScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { user } = useAuthSync()
  const { showToast } = useToast()

  const [assistantTab, setAssistantTab] = useState<'personal' | 'learning'>('personal')
  const [period, setPeriod] = useState<AssistantPeriod>('monthly')
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [response, setResponse] = useState<AiQueryResponse | null>(null)
  const [messages, setMessages] = useState<AiChatMessageItem[]>([])
  const [pendingAction, setPendingAction] = useState<AiPendingActionItem | null>(null)
  const [vaultPermission, setVaultPermission] = useState<VaultPermissionRequestItem | null>(null)
  const [lastVaultQ, setLastVaultQ] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const loadContext = useCallback(
    async (targetPeriod: AssistantPeriod) => {
      try {
        const res = await aiAssistantApi.getContext(targetPeriod)
        setContext(res.context)
        setProviderStatus(res.providerStatus)
        if (Array.isArray(res.messages)) setMessages(res.messages)
        if (Array.isArray(res.pendingActions) && res.pendingActions.length > 0) {
          setPendingAction(res.pendingActions[0])
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to load AI context', 'danger')
      }
    },
    [showToast],
  )

  useFocusEffect(
    useCallback(() => {
      void loadContext(period)
    }, [loadContext, period]),
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    await loadContext(period)
    setRefreshing(false)
  }

  const handleAsk = async (promptText?: string) => {
    const q = (promptText ?? question).trim()
    if (!q) return
    setQuestion('')
    setAsking(true)
    setLastVaultQ(q)
    try {
      const res = await aiAssistantApi.ask({ question: q, period })
      setResponse(res)
      setContext(res.context)
      setProviderStatus(res.providerStatus)
      if (Array.isArray(res.messages)) setMessages(res.messages)
      setPendingAction(res.pendingAction ?? null)
      setVaultPermission(res.vaultPermissionRequest ?? null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Assistant request failed', 'warning')
    } finally {
      setAsking(false)
    }
  }

  const handleConfirmPending = async (decision: 'confirm' | 'cancel') => {
    if (!pendingAction) return
    setAsking(true)
    try {
      const res = await aiAssistantApi.confirmPendingAction({
        confirmPendingActionId: pendingAction.id,
        decision,
        period,
      })
      setResponse(res)
      if (Array.isArray(res.messages)) setMessages(res.messages)
      setPendingAction(res.pendingAction ?? null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action confirmation failed', 'danger')
    } finally {
      setAsking(false)
    }
  }

  const handleVaultDecision = async (decision: 'allow' | 'deny') => {
    if (!vaultPermission) return
    setAsking(true)
    try {
      const res = await aiAssistantApi.respondVaultPermission({
        decision,
        documentIds: vaultPermission.documents.map((d) => d.id),
        operation: vaultPermission.operation,
        purpose: vaultPermission.purpose,
        scope: 'request',
        originalQuestion: lastVaultQ,
        period,
      })
      setResponse(res)
      if (Array.isArray(res.messages)) setMessages(res.messages)
      setVaultPermission(res.vaultPermissionRequest ?? null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Vault permission failed', 'danger')
    } finally {
      setAsking(false)
    }
  }

  const handleClearChat = async () => {
    try {
      const res = await aiAssistantApi.clearHistory()
      setMessages(res.messages ?? [])
      setResponse(null)
      setPendingAction(null)
      setVaultPermission(null)
      showToast('Conversation cleared', 'info')
    } catch {
      showToast('Failed to clear chat history', 'danger')
    }
  }

  const currency = context?.currency || user?.currency || 'INR'

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <Ionicons name="chevron-back" size={24} color={palette.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>LifeFlow AI Assistant</Text>
          <Text style={[styles.sub, { color: palette.textMuted }]}>Synchronized Personal Intelligence</Text>
        </View>
        <TouchableOpacity onPress={() => void handleClearChat()} style={styles.iconBtn}>
          <Ionicons name="trash-outline" size={20} color={palette.textMuted} />
        </TouchableOpacity>
      </View>

      <SegmentedControl
        options={[
          { label: 'Personal AI', value: 'personal' },
          { label: 'Learning', value: 'learning' },
        ]}
        value={assistantTab}
        onChange={setAssistantTab}
      />

      {assistantTab === 'learning' ? (
        <LearningAssistantMobile />
      ) : (
        <>
          <View style={{ marginTop: 10 }}>
            <SegmentedControl
              options={[
                { label: 'Daily', value: 'daily' },
                { label: 'Weekly', value: 'weekly' },
                { label: 'Monthly', value: 'monthly' },
              ]}
              value={period}
              onChange={(next) => {
                setPeriod(next)
                setResponse(null)
              }}
            />
          </View>

      {providerStatus && !providerStatus.configured ? (
        <GlassCard style={{ marginTop: 12 }}>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: palette.warning }]}>External AI Provider Not Configured</Text>
            <Badge label="Summary Active" tone="warning" />
          </View>
          <Text style={[styles.bodyText, { color: palette.textSecondary, marginTop: 6 }]}>
            {providerStatus.configurationMessage}
          </Text>
        </GlassCard>
      ) : null}

      {/* Ask Assistant Card */}
      <GlassCard style={{ marginTop: 12 }}>
        <Text style={[styles.cardTitle, { color: palette.text }]}>Ask About Your Data</Text>
        <InputField
          value={question}
          onChangeText={setQuestion}
          placeholder="Ask about your spending, budgets, tasks, habits, or non-locked docs..."
          multiline
        />
        <View style={styles.promptWrap}>
          {QUICK_PROMPTS.map((p) => (
            <TouchableOpacity
              key={p}
              onPress={() => void handleAsk(p)}
              style={[styles.promptChip, { backgroundColor: palette.surfaceMuted, borderColor: palette.border }]}
            >
              <Text style={{ color: palette.textSecondary, fontSize: 12 }}>{p}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Button
          title="Ask LifeFlow Assistant"
          icon="sparkles-outline"
          loading={asking}
          onPress={() => void handleAsk()}
          style={{ marginTop: 10 }}
        />
      </GlassCard>

      {pendingAction ? (
        <GlassCard style={{ marginTop: 10, borderColor: palette.accent }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Confirm Action: {pendingAction.toolName}</Text>
          <Text style={[styles.bodyText, { color: palette.textSecondary, marginTop: 4 }]}>
            {pendingAction.summary}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Button title="Cancel" variant="secondary" onPress={() => void handleConfirmPending('cancel')} style={{ flex: 1 }} />
            <Button title="Confirm" onPress={() => void handleConfirmPending('confirm')} loading={asking} style={{ flex: 1 }} />
          </View>
        </GlassCard>
      ) : null}

      {vaultPermission ? (
        <GlassCard style={{ marginTop: 10, borderColor: palette.warning }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Vault Access Request</Text>
          <Text style={[styles.bodyText, { color: palette.textSecondary, marginTop: 4 }]}>
            {vaultPermission.purpose}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Button title="Deny" variant="secondary" onPress={() => void handleVaultDecision('deny')} style={{ flex: 1 }} />
            <Button title="Allow Once" onPress={() => void handleVaultDecision('allow')} loading={asking} style={{ flex: 1 }} />
          </View>
        </GlassCard>
      ) : null}

      {messages.length > 0 ? (
        <GlassCard style={{ marginTop: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 8 }]}>Conversation</Text>
          {messages.slice(-8).map((m, idx) => (
            <View
              key={m._id || idx}
              style={{
                marginBottom: 10,
                padding: 10,
                borderRadius: 12,
                backgroundColor: m.role === 'user' ? palette.accentSoft : palette.surfaceMuted,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: m.role === 'user' ? palette.accent : palette.textMuted, marginBottom: 3 }}>
                {m.role === 'user' ? 'You' : 'LifeFlow AI'}
              </Text>
              {m.role === 'user' ? (
                <Text style={{ color: palette.text, fontSize: 13.5 }}>{m.content}</Text>
              ) : (
                <AiMarkdownMessage content={m.content} />
              )}
            </View>
          ))}
        </GlassCard>
      ) : response ? (
        <GlassCard>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Assistant Response</Text>
            <Badge
              label={response.mode === 'ai_provider' ? 'AI Verified' : response.mode === 'unconfigured' ? 'Not Configured' : 'Provider Error'}
              tone={response.mode === 'ai_provider' ? 'success' : 'warning'}
            />
          </View>
          <View style={{ marginTop: 8 }}>
            <AiMarkdownMessage
              content={response.answer || response.providerError || response.configurationMessage}
            />
          </View>
        </GlassCard>
      ) : null}

      {/* Grounded Read-Only Metrics */}
      {context ? (
        <>
          <GlassCard>
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>{context.periodLabel} Finances</Text>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                {context.startDate} → {context.endDate}
              </Text>
            </View>
            <View style={styles.statGrid}>
              <View style={[styles.statBox, { backgroundColor: palette.surfaceMuted }]}>
                <Text style={[styles.statLabel, { color: palette.textMuted }]}>Income</Text>
                <Text style={[styles.statValue, { color: palette.success }]}>
                  {formatMoney(context.spending.incomeTotal, currency)}
                </Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: palette.surfaceMuted }]}>
                <Text style={[styles.statLabel, { color: palette.textMuted }]}>Expenses</Text>
                <Text style={[styles.statValue, { color: palette.danger }]}>
                  {formatMoney(context.spending.expenseTotal, currency)}
                </Text>
              </View>
              <View style={[styles.statBox, { backgroundColor: palette.surfaceMuted }]}>
                <Text style={[styles.statLabel, { color: palette.textMuted }]}>Net Savings</Text>
                <Text style={[styles.statValue, { color: palette.text }]}>
                  {formatMoney(context.spending.netSavings, currency)}
                </Text>
              </View>
            </View>

            {context.spending.topCategories.length > 0 ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[styles.sectionSub, { color: palette.textSecondary }]}>Top Categories</Text>
                {context.spending.topCategories.map((c) => (
                  <View key={c.category} style={styles.catRow}>
                    <Text style={{ color: palette.text, textTransform: 'capitalize', fontWeight: '600' }}>
                      {c.category}
                    </Text>
                    <Text style={{ color: palette.textSecondary }}>
                      {formatMoney(c.amount, currency)} ({c.sharePct}%)
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </GlassCard>

          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Activity, Productivity & Vault Scope</Text>
            <View style={styles.catRow}>
              <Text style={{ color: palette.textSecondary }}>Pending / Overdue Tasks</Text>
              <Text style={{ color: palette.text, fontWeight: '700' }}>
                {context.tasksAndHabits.pendingTasks} / {context.tasksAndHabits.overdueTasks} overdue
              </Text>
            </View>
            <View style={styles.catRow}>
              <Text style={{ color: palette.textSecondary }}>Active Habits / Check-ins</Text>
              <Text style={{ color: palette.text, fontWeight: '700' }}>
                {context.tasksAndHabits.activeHabits} / {context.tasksAndHabits.habitCheckinsInPeriod}
              </Text>
            </View>
            <View style={styles.catRow}>
              <Text style={{ color: palette.textSecondary }}>Active Notes</Text>
              <Text style={{ color: palette.text, fontWeight: '700' }}>{context.notes.activeCount}</Text>
            </View>
            <View style={styles.catRow}>
              <Text style={{ color: palette.textSecondary }}>Vault Docs Accessible / Locked</Text>
              <Text style={{ color: palette.text, fontWeight: '700' }}>
                {context.documents.accessibleCount} open / {context.documents.lockedExcludedCount} locked
              </Text>
            </View>
          </GlassCard>

          {context.trends.length > 0 ? (
            <GlassCard>
              <Text style={[styles.cardTitle, { color: palette.text }]}>Computed Trends</Text>
              {context.trends.map((t, idx) => (
                <Text key={idx} style={[styles.bodyText, { color: palette.textSecondary, marginTop: 6 }]}>
                  • {t}
                </Text>
              ))}
              <Text style={[styles.sub, { color: palette.textMuted, marginTop: 10 }]}>
                {context.dataTransparency.note}
              </Text>
            </GlassCard>
          ) : null}
        </>
      ) : null}
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 8 },
  iconBtn: { padding: 6 },
  title: { fontSize: 22, fontWeight: '700', letterSpacing: -0.3 },
  sub: { fontSize: 12 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  bodyText: { fontSize: 13.5, lineHeight: 20 },
  promptWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  promptChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1 },
  statGrid: { flexDirection: 'row', gap: 8, marginTop: 10 },
  statBox: { flex: 1, padding: 10, borderRadius: 12 },
  statLabel: { fontSize: 11, fontWeight: '600', marginBottom: 3 },
  statValue: { fontSize: 13.5, fontWeight: '700' },
  sectionSub: { fontSize: 12.5, fontWeight: '700', marginBottom: 4 },
  catRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
})
