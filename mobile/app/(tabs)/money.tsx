import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native'
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons'
import { dashboardApi, moneyApi } from '../../src/api/domain'
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  InputField,
  KeyboardAwareModal,
  Screen,
  SegmentedControl,
  SyncBanner,
} from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import { EXPENSE_CATEGORY_META, formatMoney } from '../../src/theme/tokens'
import type {
  BudgetSummary,
  EntryType,
  ExpenseCategory,
  PaymentMethod,
  TransactionRecord,
} from '../../src/types'

const PAYMENT_METHODS: Array<{ label: string; value: PaymentMethod }> = [
  { label: 'UPI', value: 'upi' },
  { label: 'Card', value: 'card' },
  { label: 'Cash', value: 'cash' },
  { label: 'Bank', value: 'net_banking' },
  { label: 'Wallet', value: 'wallet' },
]

export default function MoneyScreen() {
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()
  const route = useRoute<any>()
  const navigation = useNavigation<any>()

  const currency = user?.currency || 'INR'
  const currentMonth = useMemo(() => new Date().toISOString().slice(0, 7), [])

  const [tab, setTab] = useState<'transactions' | 'budgets' | 'insights'>('transactions')
  const [typeFilter, setTypeFilter] = useState<'all' | EntryType>('all')
  const [search, setSearch] = useState('')
  const [refreshing, setRefreshing] = useState(false)

  const [transactions, setTransactions] = useState<TransactionRecord[]>([])
  const [budgets, setBudgets] = useState<BudgetSummary[]>([])
  const [insights, setInsights] = useState<Array<{ text: string; icon: string }>>([])

  // Add/Edit Transaction Modal
  const [txModalOpen, setTxModalOpen] = useState(false)
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null)
  const [txType, setTxType] = useState<EntryType>('expense')
  const [txAmount, setTxAmount] = useState('')
  const [txCategory, setTxCategory] = useState<ExpenseCategory>('food')
  const [txMethod, setTxMethod] = useState<PaymentMethod>('upi')
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [txDesc, setTxDesc] = useState('')
  const [savingTx, setSavingTx] = useState(false)

  // Budget Modal
  const [budgetModalOpen, setBudgetModalOpen] = useState(false)
  const [budgetCategory, setBudgetCategory] = useState<ExpenseCategory>('food')
  const [budgetAmount, setBudgetAmount] = useState('')
  const [savingBudget, setSavingBudget] = useState(false)

  // Send Email Preview Modal
  const [emailTx, setEmailTx] = useState<TransactionRecord | null>(null)
  const [emailRecipient, setEmailRecipient] = useState('')
  const [emailSubject, setEmailSubject] = useState('')
  const [emailMessage, setEmailMessage] = useState('')
  const [emailIncludeNotes, setEmailIncludeNotes] = useState(false)
  const [emailIdemKey, setEmailIdemKey] = useState('')
  const [sendingTxEmail, setSendingTxEmail] = useState(false)

  const openEmailPreview = (tx: TransactionRecord) => {
    const id = tx._id
    if (!id || String(id).startsWith('local_')) {
      showToast('Sync this transaction online before sending an email.', 'warning')
      return
    }
    const title = tx.description || tx.category
    setEmailTx(tx)
    setEmailRecipient(user?.email ?? '')
    setEmailSubject(`Transaction Details: ${title} (${formatMoney(tx.amount, currency)})`)
    setEmailMessage(`Sharing the details for "${title}".`)
    setEmailIncludeNotes(false)
    setEmailIdemKey(`mob-tx-${id}-${Date.now()}`)
  }

  const handleConfirmSendEmail = async () => {
    if (!emailTx || sendingTxEmail) return
    const id = String(emailTx._id)
    const cleanEmail = emailRecipient.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      showToast('Please enter a valid recipient email address.', 'warning')
      return
    }
    setSendingTxEmail(true)
    try {
      const res = await moneyApi.sendTransactionEmail(id, {
        recipientEmail: cleanEmail,
        subject: emailSubject.trim(),
        message: emailMessage.trim(),
        includeNotes: emailIncludeNotes,
        idempotencyKey: emailIdemKey,
      })
      if (!res.sent) {
        showToast(res.error || 'Failed to send email', 'danger')
        return
      }
      showToast(`Email sent to ${cleanEmail}`, 'success')
      setEmailTx(null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send email', 'danger')
    } finally {
      setSendingTxEmail(false)
    }
  }

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    setTransactions(db.listTransactions(userId, { month: currentMonth }))
    setBudgets(db.listBudgets(userId, currentMonth))
  }, [db, userId, currentMonth])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const [txRes, budRes] = await Promise.all([
        moneyApi.listTransactions({ month: currentMonth }),
        moneyApi.listBudgets(currentMonth),
      ])
      if (db) {
        db.upsertSyncedTransactions(userId, txRes.expenses)
        db.saveBudgets(userId, currentMonth, budRes.budgets)
        loadLocal()
      } else {
        setTransactions(txRes.expenses)
        setBudgets(budRes.budgets)
      }
      const now = new Date()
      const analytics = await dashboardApi
        .getAnalytics(now.getFullYear(), now.getMonth() + 1)
        .catch(() => null)
      if (analytics?.insights) setInsights(analytics.insights)
    } catch {
      loadLocal()
    }
  }, [db, userId, currentMonth, loadLocal])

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
    loadLocal()
    setRefreshing(false)
  }

  const filteredTx = useMemo(() => {
    const q = search.trim().toLowerCase()
    return transactions.filter((t) => {
      if (typeFilter !== 'all' && t.entryType !== typeFilter) return false
      if (q) {
        const hay = `${t.description ?? ''} ${t.category} ${t.date}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [transactions, typeFilter, search])

  const totals = useMemo(() => {
    let income = 0
    let expense = 0
    const byCat = new Map<ExpenseCategory, number>()
    for (const t of transactions) {
      if (t.entryType === 'income') {
        income += t.amount
      } else {
        expense += t.amount
        byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount)
      }
    }
    const categoryTotals = Array.from(byCat.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount)

    return { income, expense, net: income - expense, categoryTotals }
  }, [transactions])

  const openNewTx = useCallback((presetType: EntryType = 'expense') => {
    setEditingTx(null)
    setTxType(presetType)
    setTxAmount('')
    setTxCategory(presetType === 'income' ? 'salary' : 'food')
    setTxMethod('upi')
    setTxDate(new Date().toISOString().slice(0, 10))
    setTxDesc('')
    setTxModalOpen(true)
  }, [])

  useEffect(() => {
    const q = route.params?.quick
    if (q === 'expense' || q === 'income') {
      openNewTx(q)
      navigation.setParams({ quick: undefined })
    }
  }, [route.params, navigation, openNewTx])

  const openEditTx = (tx: TransactionRecord) => {
    setEditingTx(tx)
    setTxType(tx.entryType)
    setTxAmount(String(tx.amount))
    setTxCategory(tx.category)
    setTxMethod(tx.paymentMethod ?? 'upi')
    setTxDate(tx.date.slice(0, 10))
    setTxDesc(tx.description ?? '')
    setTxModalOpen(true)
  }

  const handleSaveTx = async () => {
    const parsedAmount = Number(txAmount)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      showToast('Enter a valid amount greater than 0', 'warning')
      return
    }
    if (!userId) return

    setSavingTx(true)
    try {
      const payload = {
        amount: parsedAmount,
        entryType: txType,
        category: txCategory,
        description: txDesc.trim() || undefined,
        date: /^\d{4}-\d{2}-\d{2}$/.test(txDate.trim())
          ? txDate.trim()
          : new Date().toISOString().slice(0, 10),
        paymentMethod: txMethod,
      }

      if (db) {
        if (editingTx) {
          db.updateTransactionOffline(userId, editingTx._id, payload)
        } else {
          db.createTransactionOffline(userId, payload)
        }
        loadLocal()
        setTxModalOpen(false)
        void syncNow().then(() => loadLocal())
        showToast(
          syncState.isOnline
            ? editingTx
              ? 'Transaction updated'
              : 'Transaction saved'
            : 'Saved offline — queued to sync',
          'success',
        )
      }
    } finally {
      setSavingTx(false)
    }
  }

  const handleDeleteTx = (tx: TransactionRecord) => {
    Alert.alert('Delete Transaction', 'Remove this transaction from your ledger?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (!db || !userId) return
          db.deleteTransactionOffline(userId, tx._id)
          loadLocal()
          void syncNow()
          showToast('Transaction deleted', 'success')
        },
      },
    ])
  }

  const handleSaveBudget = async () => {
    const amt = Number(budgetAmount)
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('Enter a valid monthly budget amount', 'warning')
      return
    }
    setSavingBudget(true)
    try {
      await moneyApi.saveBudget({
        category: budgetCategory,
        amount: amt,
        currency,
        month: currentMonth,
      })
      await fetchRemote()
      setBudgetModalOpen(false)
      showToast('Monthly budget saved', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save budget offline', 'danger')
    } finally {
      setSavingBudget(false)
    }
  }

  const handleDeleteBudget = (b: BudgetSummary) => {
    Alert.alert('Remove Budget', `Delete ${b.category} budget for ${b.month}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await moneyApi.deleteBudget(b._id)
            await fetchRemote()
            showToast('Budget removed', 'success')
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Connect to internet to remove budget', 'warning')
          }
        },
      },
    ])
  }

  const visibleCategories = useMemo(
    () => EXPENSE_CATEGORY_META.filter((c) => c.forType === 'both' || c.forType === txType),
    [txType],
  )

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.topHeader}>
        <Text style={[styles.screenTitle, { color: palette.text }]}>Money Tracking</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            onPress={() => navigation.navigate('WorkEarnings')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 16,
              backgroundColor: palette.surface,
              borderWidth: 1,
              borderColor: palette.border,
            }}
          >
            <Ionicons name="briefcase-outline" size={14} color={palette.accent} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: palette.text }}>Work</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => (tab === 'budgets' ? setBudgetModalOpen(true) : openNewTx('expense'))}
            style={[styles.addCircleBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      {/* Summary Strip */}
      <View style={styles.summaryRow}>
        <GlassCard style={styles.summaryMini}>
          <Text style={[styles.miniLabel, { color: palette.textMuted }]}>Income</Text>
          <Text style={[styles.miniValue, { color: palette.success }]} numberOfLines={1}>
            {formatMoney(totals.income, currency)}
          </Text>
        </GlassCard>
        <GlassCard style={styles.summaryMini}>
          <Text style={[styles.miniLabel, { color: palette.textMuted }]}>Expenses</Text>
          <Text style={[styles.miniValue, { color: palette.danger }]} numberOfLines={1}>
            {formatMoney(totals.expense, currency)}
          </Text>
        </GlassCard>
        <GlassCard style={styles.summaryMini}>
          <Text style={[styles.miniLabel, { color: palette.textMuted }]}>Net</Text>
          <Text
            style={[
              styles.miniValue,
              { color: totals.net >= 0 ? palette.text : palette.danger },
            ]}
            numberOfLines={1}
          >
            {formatMoney(totals.net, currency)}
          </Text>
        </GlassCard>
      </View>

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { label: 'Transactions', value: 'transactions' },
          { label: 'Budgets', value: 'budgets' },
          { label: 'Insights', value: 'insights' },
        ]}
      />

      {tab === 'transactions' ? (
        <View style={{ marginTop: 14 }}>
          <InputField
            value={search}
            onChangeText={setSearch}
            placeholder="Search description, category, or date..."
            autoCapitalize="none"
          />
          <View style={styles.filterPills}>
            {(['all', 'expense', 'income'] as const).map((f) => {
              const active = typeFilter === f
              return (
                <TouchableOpacity
                  key={f}
                  onPress={() => setTypeFilter(f)}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? palette.accent : palette.surface,
                      borderColor: active ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: active ? '#FFFFFF' : palette.textSecondary,
                      fontSize: 12.5,
                      fontWeight: '600',
                    }}
                  >
                    {f === 'all' ? 'All' : f === 'expense' ? 'Expenses' : 'Income'}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>

          {filteredTx.length === 0 ? (
            <EmptyState
              icon="wallet-outline"
              title="No transactions match"
              subtitle="Add an expense or income entry—changes save instantly offline too."
              actionLabel="Add Transaction"
              onAction={() => openNewTx('expense')}
            />
          ) : (
            <GlassCard>
              {filteredTx.map((tx, idx) => {
                const meta = EXPENSE_CATEGORY_META.find((m) => m.value === tx.category)
                const isIncome = tx.entryType === 'income'
                return (
                  <TouchableOpacity
                    key={tx._id}
                    onPress={() => openEditTx(tx)}
                    onLongPress={() => handleDeleteTx(tx)}
                    style={[
                      styles.txRow,
                      idx > 0 ? { borderTopWidth: 1, borderTopColor: palette.border } : undefined,
                    ]}
                  >
                    <View
                      style={[
                        styles.txIcon,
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
                      <Text style={[styles.txTitle, { color: palette.text }]} numberOfLines={1}>
                        {tx.description || meta?.label || tx.category}
                      </Text>
                      <View style={styles.txMetaRow}>
                        <Text style={[styles.txDate, { color: palette.textMuted }]}>
                          {tx.date} • {(tx.paymentMethod || 'upi').toUpperCase()}
                        </Text>
                        {tx.syncStatus === 'pending_sync' ? (
                          <Badge label="Offline" tone="warning" />
                        ) : tx.syncStatus === 'conflict' ? (
                          <Badge label="Conflict" tone="danger" />
                        ) : null}
                      </View>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text
                        style={[
                          styles.txAmt,
                          { color: isIncome ? palette.success : palette.text },
                        ]}
                      >
                        {isIncome ? '+' : '-'}
                        {formatMoney(tx.amount, currency)}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 }}>
                        <TouchableOpacity onPress={() => openEmailPreview(tx)} hitSlop={8}>
                          <Ionicons name="mail-outline" size={15} color={palette.accent} />
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => handleDeleteTx(tx)} hitSlop={8}>
                          <Ionicons name="trash-outline" size={15} color={palette.textMuted} />
                        </TouchableOpacity>
                      </View>
                    </View>
                  </TouchableOpacity>
                )
              })}
            </GlassCard>
          )}
        </View>
      ) : null}

      {tab === 'budgets' ? (
        <View style={{ marginTop: 14 }}>
          {budgets.length === 0 ? (
            <EmptyState
              icon="pie-chart-outline"
              title="No budgets configured"
              subtitle="Set a monthly category limit to track real-time spending alerts."
              actionLabel="Set Monthly Budget"
              onAction={() => setBudgetModalOpen(true)}
            />
          ) : (
            budgets.map((b) => {
              const pct = Math.min(100, Math.max(0, b.pct))
              const barColor = b.overBudget ? palette.danger : pct > 80 ? palette.warning : palette.accent
              return (
                <GlassCard key={b._id} style={{ marginBottom: 12 }}>
                  <View style={styles.budgetHeader}>
                    <Text style={[styles.budgetTitle, { color: palette.text }]}>
                      {b.category.charAt(0).toUpperCase() + b.category.slice(1)}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Badge
                        label={b.overBudget ? 'Over Budget' : `${b.pct}% used`}
                        tone={b.overBudget ? 'danger' : pct > 80 ? 'warning' : 'accent'}
                      />
                      <TouchableOpacity onPress={() => handleDeleteBudget(b)}>
                        <Ionicons name="trash-outline" size={18} color={palette.textMuted} />
                      </TouchableOpacity>
                    </View>
                  </View>
                  <Text style={[styles.budgetDetail, { color: palette.textSecondary }]}>
                    {formatMoney(b.spent, currency)} spent of {formatMoney(b.amount, currency)} limit
                  </Text>
                  <View style={[styles.track, { backgroundColor: palette.surfaceMuted }]}>
                    <View style={[styles.fill, { width: `${pct}%`, backgroundColor: barColor }]} />
                  </View>
                </GlassCard>
              )
            })
          )}
          <Button
            title="Set or Update Category Budget"
            variant="secondary"
            icon="options-outline"
            onPress={() => setBudgetModalOpen(true)}
            style={{ marginTop: 4 }}
          />
        </View>
      ) : null}

      {tab === 'insights' ? (
        <View style={{ marginTop: 14 }}>
          <GlassCard style={{ marginBottom: 14 }}>
            <Text style={[styles.cardHeading, { color: palette.text }]}>
              Spending Breakdown ({currentMonth})
            </Text>
            {totals.categoryTotals.length === 0 ? (
              <Text style={{ color: palette.textMuted, fontSize: 13.5 }}>
                No expenses recorded yet for {currentMonth}.
              </Text>
            ) : (
              totals.categoryTotals.map((c) => {
                const share = totals.expense > 0 ? Math.round((c.amount / totals.expense) * 100) : 0
                return (
                  <View key={c.category} style={{ marginBottom: 12 }}>
                    <View style={styles.budgetHeader}>
                      <Text style={{ color: palette.text, fontWeight: '600', fontSize: 14 }}>
                        {c.category.charAt(0).toUpperCase() + c.category.slice(1)}
                      </Text>
                      <Text style={{ color: palette.textSecondary, fontWeight: '600', fontSize: 13 }}>
                        {formatMoney(c.amount, currency)} ({share}%)
                      </Text>
                    </View>
                    <View style={[styles.track, { backgroundColor: palette.surfaceMuted }]}>
                      <View style={[styles.fill, { width: `${share}%`, backgroundColor: palette.accent }]} />
                    </View>
                  </View>
                )
              })
            )}
          </GlassCard>

          {insights.length > 0 ? (
            <GlassCard>
              <Text style={[styles.cardHeading, { color: palette.text }]}>Smart Insights</Text>
              {insights.map((ins, i) => (
                <Text key={i} style={{ color: palette.textSecondary, fontSize: 13.5, lineHeight: 20, marginBottom: 6 }}>
                  {ins.icon} {ins.text}
                </Text>
              ))}
            </GlassCard>
          ) : null}
        </View>
      ) : null}

      {/* Add / Edit Transaction Modal */}
      <KeyboardAwareModal
        visible={txModalOpen}
        animationType="slide"
        onClose={() => setTxModalOpen(false)}
      >
        <GlassCard style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingTx ? 'Edit Transaction' : 'New Transaction'}
              </Text>
              <TouchableOpacity onPress={() => setTxModalOpen(false)}>
                <Ionicons name="close" size={24} color={palette.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <SegmentedControl
                value={txType}
                onChange={(next) => {
                  setTxType(next)
                  setTxCategory(next === 'income' ? 'salary' : 'food')
                }}
                options={[
                  { label: 'Expense', value: 'expense' },
                  { label: 'Income', value: 'income' },
                ]}
              />

              <View style={{ marginTop: 14 }}>
                <InputField
                  label={`Amount (${currency})`}
                  value={txAmount}
                  onChangeText={setTxAmount}
                  placeholder="0.00"
                  keyboardType="numeric"
                />
                <InputField
                  label="Description"
                  value={txDesc}
                  onChangeText={setTxDesc}
                  placeholder="Lunch, Salary, Groceries..."
                />
                <InputField
                  label="Date (YYYY-MM-DD)"
                  value={txDate}
                  onChangeText={setTxDate}
                  placeholder="2026-12-03"
                  autoCapitalize="none"
                />
              </View>

              <Text style={[styles.sectionMiniLabel, { color: palette.textSecondary }]}>Category</Text>
              <View style={styles.chipGrid}>
                {visibleCategories.map((c) => {
                  const selected = txCategory === c.value
                  return (
                    <TouchableOpacity
                      key={c.value}
                      onPress={() => setTxCategory(c.value)}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: selected ? palette.accent : palette.surfaceMuted,
                          borderColor: selected ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: selected ? '#FFFFFF' : palette.text,
                          fontSize: 12.5,
                          fontWeight: '600',
                        }}
                      >
                        {c.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>

              <Text style={[styles.sectionMiniLabel, { color: palette.textSecondary }]}>Payment Method</Text>
              <View style={styles.chipGrid}>
                {PAYMENT_METHODS.map((pm) => {
                  const selected = txMethod === pm.value
                  return (
                    <TouchableOpacity
                      key={pm.value}
                      onPress={() => setTxMethod(pm.value)}
                      style={[
                        styles.catChip,
                        {
                          backgroundColor: selected ? palette.accent : palette.surfaceMuted,
                          borderColor: selected ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: selected ? '#FFFFFF' : palette.text,
                          fontSize: 12.5,
                          fontWeight: '600',
                        }}
                      >
                        {pm.label}
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>

              <Button
                title={editingTx ? 'Save Changes' : 'Save Transaction'}
                onPress={handleSaveTx}
                loading={savingTx}
                style={{ marginTop: 12 }}
              />
            </ScrollView>
          </GlassCard>
      </KeyboardAwareModal>

      {/* Email Preview Modal */}
      <KeyboardAwareModal
        visible={!!emailTx}
        animationType="slide"
        onClose={() => { if (!sendingTxEmail) setEmailTx(null) }}
      >
        <GlassCard style={[styles.modalSheet, { backgroundColor: palette.surface }]}>
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: palette.text }]}>Email Preview</Text>
                <TouchableOpacity onPress={() => { if (!sendingTxEmail) setEmailTx(null) }}>
                  <Ionicons name="close" size={22} color={palette.textMuted} />
                </TouchableOpacity>
              </View>
              {emailTx ? (
                <View style={{ gap: 8 }}>
                  <View style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surfaceMuted }}>
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: palette.text }}>
                      {emailTx.description || emailTx.category}
                    </Text>
                    <Text style={{ fontSize: 12, color: palette.textMuted, marginTop: 2 }}>
                      {formatMoney(emailTx.amount, currency)} ({currency}) • {emailTx.date} • {emailTx.category}
                      {emailTx.paymentMethod ? ` • ${emailTx.paymentMethod.replace(/_/g, ' ').toUpperCase()}` : ''}
                    </Text>
                  </View>
                  <InputField
                    label="Recipient Email"
                    value={emailRecipient}
                    onChangeText={setEmailRecipient}
                    placeholder="name@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                  <InputField
                    label="Subject"
                    value={emailSubject}
                    onChangeText={setEmailSubject}
                  />
                  <InputField
                    label="Message"
                    value={emailMessage}
                    onChangeText={setEmailMessage}
                    multiline
                  />
                  <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
                    <Button
                      title="Cancel"
                      variant="secondary"
                      onPress={() => setEmailTx(null)}
                      disabled={sendingTxEmail}
                      style={{ flex: 1 }}
                    />
                    <Button
                      title="Send Email"
                      onPress={() => void handleConfirmSendEmail()}
                      loading={sendingTxEmail}
                      disabled={sendingTxEmail}
                      style={{ flex: 1 }}
                    />
                  </View>
                </View>
              ) : null}
            </ScrollView>
          </GlassCard>
      </KeyboardAwareModal>

      {/* Budget Modal */}
      <KeyboardAwareModal
        visible={budgetModalOpen}
        animationType="fade"
        centered
        onClose={() => setBudgetModalOpen(false)}
      >
        <GlassCard style={styles.modalCenterCard}>
            <Text style={[styles.modalTitle, { color: palette.text, marginBottom: 12 }]}>
              Set Monthly Budget ({currentMonth})
            </Text>
            <View style={styles.chipGrid}>
              {EXPENSE_CATEGORY_META.filter((c) => c.forType !== 'income').map((c) => {
                const selected = budgetCategory === c.value
                return (
                  <TouchableOpacity
                    key={c.value}
                    onPress={() => setBudgetCategory(c.value)}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: selected ? palette.accent : palette.surfaceMuted,
                        borderColor: selected ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: selected ? '#FFFFFF' : palette.text, fontSize: 12, fontWeight: '600' }}>
                      {c.label}
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
            <InputField
              label={`Monthly Limit (${currency})`}
              value={budgetAmount}
              onChangeText={setBudgetAmount}
              placeholder="5000"
              keyboardType="numeric"
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => setBudgetModalOpen(false)}
                style={{ flex: 1 }}
              />
              <Button title="Save" onPress={handleSaveBudget} loading={savingBudget} style={{ flex: 1 }} />
            </View>
          </GlassCard>
      </KeyboardAwareModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  addCircleBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  summaryRow: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  summaryMini: { flex: 1, padding: 12, borderRadius: 16 },
  miniLabel: { fontSize: 11, fontWeight: '600' },
  miniValue: { fontSize: 15, fontWeight: '800', marginTop: 4 },
  filterPills: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  txRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 10 },
  txIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  txTitle: { fontSize: 14.5, fontWeight: '600' },
  txMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  txDate: { fontSize: 12 },
  txAmt: { fontSize: 15, fontWeight: '700' },
  budgetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  budgetTitle: { fontSize: 15.5, fontWeight: '700' },
  budgetDetail: { fontSize: 13, marginBottom: 8 },
  track: { height: 8, borderRadius: 999, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 999 },
  cardHeading: { fontSize: 16, fontWeight: '700', marginBottom: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '88%', padding: 20 },
  modalBackdropCenter: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCenterCard: { padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  sectionMiniLabel: { fontSize: 13, fontWeight: '600', marginBottom: 8, marginTop: 4 },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  catChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
})
