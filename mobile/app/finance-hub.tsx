import React, { useCallback, useEffect, useState } from 'react'
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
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
  SkeletonCard,
} from '../src/components/ui'
import {
  financialReviewApi,
  moneyApi,
  peopleApi,
  savingsApi,
  subscriptionsApi,
  type PersonRecord,
  type SavingsGoalRecord,
  type SubscriptionRecord,
} from '../src/api/domain'
import { formatMoney } from '../src/theme/tokens'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import type { BudgetSummary } from '../src/types'

type FinanceSection = 'subscriptions' | 'savings' | 'budgets' | 'people' | 'review' | 'analytics'

const SECTIONS: Array<{ key: FinanceSection; label: string }> = [
  { key: 'subscriptions', label: 'Subscriptions' },
  { key: 'savings', label: 'Savings' },
  { key: 'budgets', label: 'Budgets' },
  { key: 'people', label: 'People' },
  { key: 'review', label: 'Review' },
  { key: 'analytics', label: 'Analytics' },
]

export default function FinanceHubScreen() {
  const navigation = useNavigation()
  const route = useRoute()
  const { palette } = useAppTheme()
  const { user } = useAuthSync()
  const { showToast } = useToast()

  const currency = user?.currency || 'INR'
  const currentMonth = new Date().toISOString().slice(0, 7)
  const initialSection = ((route.params as { section?: FinanceSection } | undefined)?.section) ?? 'subscriptions'

  const [section, setSection] = useState<FinanceSection>(initialSection)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [subs, setSubs] = useState<SubscriptionRecord[]>([])
  const [goals, setGoals] = useState<SavingsGoalRecord[]>([])
  const [budgets, setBudgets] = useState<BudgetSummary[]>([])
  const [people, setPeople] = useState<PersonRecord[]>([])
  const [moneyRecords, setMoneyRecords] = useState<Array<Record<string, unknown>>>([])
  const [review, setReview] = useState<Record<string, unknown> | null>(null)

  // Quick add modal state
  const [addOpen, setAddOpen] = useState(false)
  const [field1, setField1] = useState('')
  const [field2, setField2] = useState('')
  const [field3, setField3] = useState('')
  const [saving, setSaving] = useState(false)

  // Money record explicit send email modal
  const [emailRecord, setEmailRecord] = useState<Record<string, unknown> | null>(null)
  const [recipientEmail, setRecipientEmail] = useState('')

  const load = useCallback(async () => {
    setErrorMsg(null)
    try {
      if (section === 'subscriptions') {
        const res = await subscriptionsApi.list()
        setSubs(Array.isArray(res.subscriptions) ? res.subscriptions : [])
      } else if (section === 'savings') {
        const res = await savingsApi.list()
        setGoals(Array.isArray(res.goals) ? res.goals : [])
      } else if (section === 'budgets') {
        const res = await moneyApi.listBudgets(currentMonth)
        setBudgets(Array.isArray(res.budgets) ? res.budgets : [])
      } else if (section === 'people') {
        const [pRes, mRes] = await Promise.all([peopleApi.list(), peopleApi.listMoneyRecords()])
        setPeople(Array.isArray(pRes.people) ? pRes.people : [])
        setMoneyRecords(Array.isArray(mRes.records) ? mRes.records : [])
      } else {
        const res = await financialReviewApi.get(currentMonth)
        setReview(res)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load financial data')
    } finally {
      setLoading(false)
    }
  }, [section, currentMonth])

  useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  async function handleCreate() {
    setSaving(true)
    try {
      if (section === 'subscriptions') {
        await subscriptionsApi.create({
          name: field1.trim(),
          amount: Number(field2) || 0,
          billingCycle: 'monthly',
          nextBillingDate: field3.trim() || new Date().toISOString().slice(0, 10),
        })
      } else if (section === 'savings') {
        await savingsApi.create({
          title: field1.trim(),
          targetAmount: Number(field2) || 0,
          deadline: field3.trim() || undefined,
        })
      } else if (section === 'budgets') {
        await moneyApi.saveBudget({
          category: (field1.trim().toLowerCase() || 'other') as never,
          amount: Number(field2) || 0,
          month: currentMonth,
        })
      } else if (section === 'people') {
        await peopleApi.create({
          name: field1.trim(),
          email: field2.trim() || undefined,
          phone: field3.trim() || undefined,
        })
      }
      setAddOpen(false)
      setField1('')
      setField2('')
      setField3('')
      await load()
      showToast('Saved successfully', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save', 'danger')
    } finally {
      setSaving(false)
    }
  }

  async function handleSendMoneyEmail() {
    if (!emailRecord || !recipientEmail.trim()) return
    try {
      await peopleApi.sendMoneyRecordEmail(String(emailRecord._id), recipientEmail.trim())
      setEmailRecord(null)
      setRecipientEmail('')
      showToast('Email sent', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send email', 'danger')
    }
  }

  function confirmDelete(onYes: () => Promise<void>) {
    Alert.alert('Confirm Delete', 'Remove this item?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void onYes() },
    ])
  }

  const canAdd = section === 'subscriptions' || section === 'savings' || section === 'budgets' || section === 'people'

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        title="Finance Hub"
        subtitle={currentMonth}
        onBack={() => navigation.goBack()}
        right={
          canAdd ? (
            <TouchableOpacity
              onPress={() => setAddOpen(true)}
              style={[styles.addBtn, { backgroundColor: palette.accent }]}
            >
              <Ionicons name="add" size={22} color="#fff" />
            </TouchableOpacity>
          ) : null
        }
      />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {SECTIONS.map((s) => {
            const active = section === s.key
            return (
              <TouchableOpacity
                key={s.key}
                onPress={() => setSection(s.key)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? palette.accent : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={{ color: active ? '#fff' : palette.textSecondary, fontWeight: '700', fontSize: 12.5 }}>
                  {s.label}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={load} /> : null}

      {loading ? (
        <SkeletonCard lines={4} />
      ) : section === 'subscriptions' ? (
        subs.length === 0 ? (
          <EmptyState icon="repeat-outline" title="No subscriptions" subtitle="Track recurring bills and renewal dates." />
        ) : (
          subs.map((s) => (
            <GlassCard key={s._id} style={{ marginBottom: 10 }}>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: palette.text }]}>{s.name}</Text>
                  <Text style={[styles.sub, { color: palette.textMuted }]}>
                    {s.billingCycle} · Next: {String(s.nextBillingDate).slice(0, 10)}
                  </Text>
                </View>
                <Text style={[styles.amount, { color: palette.accent }]}>{formatMoney(s.amount, currency)}</Text>
                <TouchableOpacity
                  onPress={() =>
                    confirmDelete(async () => {
                      await subscriptionsApi.remove(s._id)
                      setSubs((prev) => prev.filter((x) => x._id !== s._id))
                    })
                  }
                  style={{ paddingLeft: 10 }}
                >
                  <Ionicons name="trash-outline" size={18} color={palette.danger} />
                </TouchableOpacity>
              </View>
            </GlassCard>
          ))
        )
      ) : section === 'savings' ? (
        goals.length === 0 ? (
          <EmptyState icon="wallet-outline" title="No savings goals" subtitle="Create a target and log contributions." />
        ) : (
          goals.map((g) => {
            const pct = g.targetAmount > 0 ? Math.min(100, Math.round((g.currentAmount / g.targetAmount) * 100)) : 0
            return (
              <GlassCard key={g._id} style={{ marginBottom: 10 }}>
                <View style={styles.row}>
                  <Text style={[styles.title, { color: palette.text, flex: 1 }]}>{g.title}</Text>
                  <Badge label={`${pct}%`} tone="success" />
                </View>
                <Text style={[styles.sub, { color: palette.textMuted }]}>
                  {formatMoney(g.currentAmount, currency)} of {formatMoney(g.targetAmount, currency)}
                </Text>
                <View style={[styles.barTrack, { backgroundColor: palette.surfaceMuted }]}>
                  <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: palette.success }]} />
                </View>
              </GlassCard>
            )
          })
        )
      ) : section === 'budgets' ? (
        budgets.length === 0 ? (
          <EmptyState icon="pie-chart-outline" title="No budgets set" subtitle="Set monthly category spending limits." />
        ) : (
          budgets.map((b) => (
            <GlassCard key={b.category} style={{ marginBottom: 10 }}>
              <View style={styles.row}>
                <Text style={[styles.title, { color: palette.text, flex: 1, textTransform: 'capitalize' }]}>
                  {b.category}
                </Text>
                <Badge label={`${Math.round(b.pct)}%`} tone={b.pct >= 100 ? 'danger' : b.pct >= 80 ? 'warning' : 'success'} />
              </View>
              <Text style={[styles.sub, { color: palette.textMuted }]}>
                Spent {formatMoney(b.spent, currency)} / {formatMoney(b.amount, currency)}
              </Text>
            </GlassCard>
          ))
        )
      ) : section === 'people' ? (
        <View>
          {people.length === 0 && moneyRecords.length === 0 ? (
            <EmptyState icon="people-outline" title="No people or records" subtitle="Add contacts or track lent/borrowed amounts." />
          ) : null}
          {people.map((p) => (
            <GlassCard key={p._id} style={{ marginBottom: 8 }}>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: palette.text }]}>{p.name}</Text>
                  <Text style={[styles.sub, { color: palette.textMuted }]}>{p.email || p.phone || 'Contact'}</Text>
                </View>
                <TouchableOpacity
                  onPress={() =>
                    confirmDelete(async () => {
                      await peopleApi.remove(p._id)
                      setPeople((prev) => prev.filter((x) => x._id !== p._id))
                    })
                  }
                >
                  <Ionicons name="trash-outline" size={18} color={palette.danger} />
                </TouchableOpacity>
              </View>
            </GlassCard>
          ))}
          {moneyRecords.map((m) => (
            <GlassCard key={String(m._id)} style={{ marginBottom: 8 }}>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: palette.text }]}>{String(m.title ?? m.personName ?? 'Record')}</Text>
                  <Text style={[styles.sub, { color: palette.textMuted }]}>
                    {String(m.direction ?? 'lent')} · {formatMoney(Number(m.amount ?? 0), currency)}
                  </Text>
                </View>
                <Button
                  title="Send Email"
                  variant="secondary"
                  onPress={() => {
                    setEmailRecord(m)
                    setRecipientEmail(String(m.personEmail ?? ''))
                  }}
                />
              </View>
            </GlassCard>
          ))}
        </View>
      ) : (
        <GlassCard>
          <Text style={[styles.title, { color: palette.text, marginBottom: 8 }]}>
            {section === 'review' ? 'Monthly Financial Review' : 'Financial Analytics'}
          </Text>
          <Text style={[styles.sub, { color: palette.textSecondary }]}>
            Personal Spend: {formatMoney(Number(review?.totalPersonalSpend ?? 0), currency)}
          </Text>
          <Text style={[styles.sub, { color: palette.textSecondary }]}>
            Active Subscriptions: {formatMoney(Number(review?.monthlySubscriptionTotal ?? 0), currency)}/mo
          </Text>
          <Text style={[styles.sub, { color: palette.textSecondary }]}>
            Savings Contributions: {formatMoney(Number(review?.totalSavingsThisMonth ?? 0), currency)}
          </Text>
        </GlassCard>
      )}

      <BottomSheetModal visible={addOpen} onClose={() => setAddOpen(false)} title={`Add ${section}`}>
        <InputField
          label={section === 'budgets' ? 'Category (e.g. food, transport)' : 'Name / Title'}
          value={field1}
          onChangeText={setField1}
          placeholder="Enter name"
        />
        <InputField
          label={section === 'people' ? 'Email (optional)' : 'Amount'}
          value={field2}
          onChangeText={setField2}
          placeholder={section === 'people' ? 'name@example.com' : '1000'}
          keyboardType={section === 'people' ? 'email-address' : 'numeric'}
          autoCapitalize="none"
        />
        {section !== 'budgets' ? (
          <InputField
            label={section === 'people' ? 'Phone (optional)' : 'Date (YYYY-MM-DD)'}
            value={field3}
            onChangeText={setField3}
            placeholder={section === 'people' ? '+91...' : '2026-12-31'}
            autoCapitalize="none"
          />
        ) : null}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Cancel" variant="secondary" onPress={() => setAddOpen(false)} style={{ flex: 1 }} />
          <Button title="Save" onPress={handleCreate} loading={saving} style={{ flex: 1 }} />
        </View>
      </BottomSheetModal>

      <BottomSheetModal
        visible={Boolean(emailRecord)}
        onClose={() => setEmailRecord(null)}
        title="Send Money Record Email"
      >
        <InputField
          label="Recipient Email"
          value={recipientEmail}
          onChangeText={setRecipientEmail}
          placeholder="recipient@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Cancel" variant="secondary" onPress={() => setEmailRecord(null)} style={{ flex: 1 }} />
          <Button title="Send Email" onPress={handleSendMoneyEmail} style={{ flex: 1 }} />
        </View>
      </BottomSheetModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  addBtn: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 15, fontWeight: '700' },
  sub: { fontSize: 12.5, marginTop: 3 },
  amount: { fontSize: 15, fontWeight: '800' },
  barTrack: { height: 7, borderRadius: 4, overflow: 'hidden', marginTop: 8 },
  barFill: { height: '100%', borderRadius: 4 },
})
