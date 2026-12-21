import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import {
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
import {
  workApi,
  type MobileWorkDashboardResponse,
  type MobileWorkPaymentType,
} from '../src/api/domain'
import { formatMoney } from '../src/theme/tokens'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

type WorkTab = 'overview' | 'jobs' | 'daily_log' | 'payments'
type ModalKind = 'job' | 'log' | 'payment' | null

export default function WorkEarningsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [tab, setTab] = useState<WorkTab>('overview')
  const [data, setData] = useState<MobileWorkDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [modal, setModal] = useState<ModalKind>(null)
  const [saving, setSaving] = useState(false)

  // Job form
  const [editingJobId, setEditingJobId] = useState<string | null>(null)
  const [jobTitle, setJobTitle] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [paymentType, setPaymentType] = useState<MobileWorkPaymentType>('hourly')
  const [jobRate, setJobRate] = useState('')

  // Daily Log form
  const [logJobId, setLogJobId] = useState('')
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [quantity, setQuantity] = useState('1')
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('17:00')
  const [breakMinutes, setBreakMinutes] = useState('0')
  const [logNotes, setLogNotes] = useState('')

  // Payment form
  const [payJobId, setPayJobId] = useState('')
  const [paySelectedShiftIds, setPaySelectedShiftIds] = useState<string[]>([])
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [payAmount, setPayAmount] = useState('')
  const [payNotes, setPayNotes] = useState('')

  const loadData = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await workApi.getDashboard()
      setData(res)
      if (res.jobs.length > 0) {
        setLogJobId((prev) => prev || res.jobs[0]._id)
        setPayJobId((prev) => prev || res.jobs[0]._id)
      }
      if (res.todayYmd) {
        setWorkDate((prev) => prev || res.todayYmd)
        setPayDate((prev) => prev || res.todayYmd)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load Work & Earnings')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const selectedLogJob = useMemo(
    () => data?.jobs.find((j) => j._id === logJobId) || null,
    [data, logJobId],
  )

  const previewEarnings = useMemo(() => {
    if (!selectedLogJob) return 0
    const qty = Number(quantity)
    if (!Number.isFinite(qty) || qty <= 0) return 0
    return (qty * selectedLogJob.rateMinor) / 100
  }, [selectedLogJob, quantity])

  const handleSaveJob = async () => {
    const rate = Number(jobRate)
    if (!jobTitle.trim() || !companyName.trim() || !Number.isFinite(rate) || rate <= 0) {
      showToast('Enter job name, workplace, and a valid rate', 'warning')
      return
    }
    setSaving(true)
    try {
      if (editingJobId) {
        await workApi.updateJob({
          id: editingJobId,
          jobTitle: jobTitle.trim(),
          companyName: companyName.trim(),
          paymentType,
          rate,
        })
      } else {
        await workApi.createJob({
          jobTitle: jobTitle.trim(),
          companyName: companyName.trim(),
          paymentType,
          rate,
          currency: 'INR',
        })
      }
      setModal(null)
      setEditingJobId(null)
      setJobTitle('')
      setCompanyName('')
      setJobRate('')
      await loadData()
      showToast(editingJobId ? 'Job updated' : 'Job added', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save job', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveLog = async () => {
    if (!logJobId || !selectedLogJob) {
      showToast('Add a job first', 'warning')
      return
    }
    setSaving(true)
    try {
      if (selectedLogJob.paymentType === 'daily') {
        const qty = Number(quantity)
        if (!Number.isFinite(qty) || qty <= 0) {
          showToast('Enter valid days worked', 'warning')
          return
        }
        await workApi.createLog({
          jobProfileId: logJobId,
          workDate: workDate.trim(),
          quantity: qty,
          notes: logNotes.trim() || undefined,
        })
      } else {
        await workApi.createLog({
          jobProfileId: logJobId,
          workDate: workDate.trim(),
          startTime: startTime.trim(),
          endTime: endTime.trim(),
          breakMinutes: Math.max(0, Number(breakMinutes) || 0),
          notes: logNotes.trim() || undefined,
        })
      }
      setModal(null)
      setQuantity('1')
      setLogNotes('')
      await loadData()
      showToast('Work logged', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save log', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const unpaidLedgerForPayJob = useMemo(
    () =>
      (Array.isArray(data?.ledger) ? data.ledger : []).filter(
        (r) => r.jobProfileId === payJobId && r.remainingMinor > 0,
      ),
    [data, payJobId],
  )

  const handleSavePayment = async () => {
    const amt = Number(payAmount)
    if (!payJobId || !Number.isFinite(amt) || amt <= 0) {
      showToast('Select a job and enter a valid amount', 'warning')
      return
    }
    setSaving(true)
    try {
      await workApi.createPayment({
        jobProfileId: payJobId,
        shiftIds: paySelectedShiftIds.length > 0 ? paySelectedShiftIds : undefined,
        paymentDate: payDate.trim(),
        receivedAmount: amt,
        notes: payNotes.trim() || undefined,
      })
      setModal(null)
      setPayAmount('')
      setPayNotes('')
      setPaySelectedShiftIds([])
      await loadData()
      showToast('Payment recorded', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save payment', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleMarkAsPaid = async (jobProfileId: string) => {
    setSaving(true)
    try {
      await workApi.createPayment({
        jobProfileId,
        paymentDate: data?.todayYmd || new Date().toISOString().slice(0, 10),
        markAllPaid: true,
        notes: 'Marked as paid',
      })
      await loadData()
      showToast('Marked as paid', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to mark as paid', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteLog = (id: string) => {
    Alert.alert('Delete Log', 'Remove this work entry?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await workApi.deleteLog(id)
          await loadData()
          showToast('Log deleted', 'success')
        },
      },
    ])
  }

  const handleDeleteJob = (id: string) => {
    Alert.alert('Delete Job', 'Remove this job?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await workApi.deleteJob(id)
          await loadData()
          showToast('Job deleted', 'success')
        },
      },
    ])
  }

  const dash = data?.dashboard

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true)
        void loadData()
      }}
    >
      <PageHeader
        title="Work & Earnings"
        subtitle="Simple daily logs & payouts"
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity
            onPress={() => setModal((data?.jobs.length ?? 0) === 0 ? 'job' : 'log')}
            style={[styles.addBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        }
      />

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={() => void loadData()} /> : null}

      {/* Overview Summary Cards (4 KPIs) */}
      {dash ? (
        <View style={{ gap: 8, marginBottom: 12 }}>
          <View style={styles.kpiRow}>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Total Earnings</Text>
              <Text style={[styles.kpiValue, { color: palette.text }]} numberOfLines={1}>
                {formatMoney(dash.monthEarningsMinor / 100, 'INR')}
              </Text>
            </GlassCard>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Received</Text>
              <Text style={[styles.kpiValue, { color: palette.success }]} numberOfLines={1}>
                {formatMoney(dash.receivedMinor / 100, 'INR')}
              </Text>
            </GlassCard>
          </View>
          <View style={styles.kpiRow}>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Pending</Text>
              <Text style={[styles.kpiValue, { color: palette.warning }]} numberOfLines={1}>
                {formatMoney(dash.pendingMinor / 100, 'INR')}
              </Text>
            </GlassCard>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Work Days</Text>
              <Text style={[styles.kpiValue, { color: palette.text }]} numberOfLines={1}>
                {String(dash.monthWorkDays ?? 0)}
              </Text>
            </GlassCard>
          </View>
        </View>
      ) : null}

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { label: 'Overview', value: 'overview' },
          { label: 'Jobs', value: 'jobs' },
          { label: 'Daily Log', value: 'daily_log' },
          { label: 'Payments', value: 'payments' },
        ]}
      />

      {loading && !data ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : null}

      {data && tab === 'overview' ? (
        <View style={{ marginTop: 14, gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="+ Job" variant="secondary" onPress={() => setModal('job')} style={{ flex: 1 }} />
            <Button
              title="+ Daily Log"
              onPress={() => setModal(data.jobs.length === 0 ? 'job' : 'log')}
              style={{ flex: 1 }}
            />
            <Button
              title="+ Payment"
              variant="secondary"
              onPress={() => setModal(data.jobs.length === 0 ? 'job' : 'payment')}
              style={{ flex: 1 }}
            />
          </View>

          <GlassCard>
            <View style={styles.itemHeader}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>Recent Work</Text>
              <TouchableOpacity onPress={() => setTab('daily_log')}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: palette.accent }}>View All</Text>
              </TouchableOpacity>
            </View>
            {data.logs.length === 0 ? (
              <Text style={[styles.itemSub, { color: palette.textMuted, marginTop: 8 }]}>
                No work entries yet.
              </Text>
            ) : (
              data.logs.slice(0, 5).map((l) => {
                const job = data.jobs.find((j) => j._id === l.jobProfileId)
                return (
                  <View key={l._id} style={[styles.itemHeader, { marginTop: 8 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemTitle, { color: palette.text }]}>
                        {job ? `${job.jobTitle} · ${job.companyName}` : 'Work Entry'}
                      </Text>
                      <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                        {l.workDate} · {l.quantity} {l.paymentType === 'daily' ? 'days' : 'hrs'}
                      </Text>
                    </View>
                    <Text style={[styles.amountText, { color: palette.success }]}>
                      {formatMoney(l.finalEarningsMinor / 100, 'INR')}
                    </Text>
                  </View>
                )
              })
            )}
          </GlassCard>

          <GlassCard>
            <View style={styles.itemHeader}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>Recent Payments</Text>
              <TouchableOpacity onPress={() => setTab('payments')}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: palette.accent }}>View All</Text>
              </TouchableOpacity>
            </View>
            {data.payments.length === 0 ? (
              <Text style={[styles.itemSub, { color: palette.textMuted, marginTop: 8 }]}>
                No payments recorded yet.
              </Text>
            ) : (
              data.payments.slice(0, 5).map((p) => (
                <View key={p._id} style={[styles.itemHeader, { marginTop: 8 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: palette.text }]}>{p.employerName}</Text>
                    <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                      {p.paymentDate} · Received
                    </Text>
                  </View>
                  <Text style={[styles.amountText, { color: palette.success }]}>
                    +{formatMoney(p.receivedAmountMinor / 100, 'INR')}
                  </Text>
                </View>
              ))
            )}
          </GlassCard>

          {dash ? (
            <GlassCard>
              <Text style={[styles.itemTitle, { color: palette.text, marginBottom: 6 }]}>
                Earnings Breakdown
              </Text>
              <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                This Week: {formatMoney((dash.weekEarningsMinor ?? 0) / 100, 'INR')} · This Month:{' '}
                {formatMoney(dash.monthEarningsMinor / 100, 'INR')}
              </Text>
              <Text style={[styles.itemSub, { color: palette.textSecondary, marginTop: 2 }]}>
                Outstanding: {formatMoney(dash.pendingMinor / 100, 'INR')} · Completed Shifts:{' '}
                {String(dash.completedShiftsCount ?? data.logs.length)}
              </Text>
            </GlassCard>
          ) : null}
        </View>
      ) : null}

      {data && tab === 'daily_log' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button
            title={data.jobs.length === 0 ? '+ Add First Job' : '+ Log Daily Work'}
            onPress={() => setModal(data.jobs.length === 0 ? 'job' : 'log')}
          />
          {data.logs.length === 0 ? (
            <EmptyState
              icon="calendar-outline"
              title="No daily logs yet"
              subtitle="Tap above to record today's hours or days worked."
            />
          ) : (
            data.logs.map((l) => {
              const job = data.jobs.find((j) => j._id === l.jobProfileId)
              const unit = l.paymentType === 'daily' ? 'day' : 'hr'
              return (
                <GlassCard key={l._id}>
                  <View style={styles.itemHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemTitle, { color: palette.text }]}>
                        {job ? `${job.companyName} · ${job.jobTitle}` : 'Work Entry'}
                      </Text>
                      <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                        {l.workDate} · {l.quantity} {l.paymentType === 'daily' ? 'days' : 'hrs'} ×{' '}
                        {formatMoney(l.appliedRateMinor / 100, 'INR')}/{unit}
                      </Text>
                      {l.notes ? (
                        <Text style={[styles.itemSub, { color: palette.textMuted }]}>{l.notes}</Text>
                      ) : null}
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 6 }}>
                      <Text style={[styles.amountText, { color: palette.success }]}>
                        {formatMoney(l.finalEarningsMinor / 100, 'INR')}
                      </Text>
                      <TouchableOpacity onPress={() => handleDeleteLog(l._id)}>
                        <Ionicons name="trash-outline" size={17} color={palette.danger} />
                      </TouchableOpacity>
                    </View>
                  </View>
                </GlassCard>
              )
            })
          )}
        </View>
      ) : null}

      {data && tab === 'payments' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button
            title="+ Record Payment"
            onPress={() => setModal(data.jobs.length === 0 ? 'job' : 'payment')}
          />
          {data.paymentOverview ? (
            <GlassCard>
              <Text style={[styles.itemTitle, { color: palette.text, marginBottom: 6 }]}>
                Payment Overview
              </Text>
              <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                Earned: {formatMoney(data.paymentOverview.totalEarnedMinor / 100, 'INR')} · Paid:{' '}
                {formatMoney(data.paymentOverview.totalPaidMinor / 100, 'INR')} · Remaining:{' '}
                {formatMoney(data.paymentOverview.remainingMinor / 100, 'INR')}
              </Text>
              <Text style={[styles.itemSub, { color: palette.textMuted, marginTop: 2 }]}>
                Next Payment: {data.paymentOverview.nextPaymentDate || 'Not set'}
              </Text>
            </GlassCard>
          ) : null}
          {Array.isArray(data.ledger) && data.ledger.length > 0 ? (
            <GlassCard>
              <Text style={[styles.itemTitle, { color: palette.text, marginBottom: 6 }]}>
                Daily Earnings Ledger
              </Text>
              {data.ledger.map((row) => (
                <View key={row.shiftId} style={[styles.itemHeader, { marginTop: 8 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: palette.text }]}>
                      {row.workDate} · {row.companyName}
                    </Text>
                    <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                      Earned {formatMoney(row.earnedMinor / 100, 'INR')} · Paid{' '}
                      {formatMoney(row.paidMinor / 100, 'INR')} · Rem{' '}
                      {formatMoney(row.remainingMinor / 100, 'INR')}
                    </Text>
                  </View>
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '700',
                      color:
                        row.status === 'paid'
                          ? palette.success
                          : row.status === 'partially_paid'
                            ? palette.warning
                            : palette.textMuted,
                    }}
                  >
                    {row.status === 'paid'
                      ? 'Paid'
                      : row.status === 'partially_paid'
                        ? 'Partial'
                        : 'Unpaid'}
                  </Text>
                </View>
              ))}
            </GlassCard>
          ) : null}
          {dash?.jobBalances.map((jb) => (
            <GlassCard key={jb.jobProfileId}>
              <Text style={[styles.itemTitle, { color: palette.text }]}>
                {jb.companyName} — {jb.jobTitle}
              </Text>
              <Text style={[styles.itemSub, { color: palette.textSecondary, marginTop: 4 }]}>
                Earned: {formatMoney(jb.earnedMinor / 100, 'INR')} · Received:{' '}
                {formatMoney(jb.receivedMinor / 100, 'INR')} · Pending:{' '}
                {formatMoney(jb.pendingMinor / 100, 'INR')}
              </Text>
              {jb.pendingMinor > 0 ? (
                <View style={{ marginTop: 8 }}>
                  <Button
                    title={`Mark as Paid (${formatMoney(jb.pendingMinor / 100, 'INR')})`}
                    onPress={() => void handleMarkAsPaid(jb.jobProfileId)}
                    disabled={saving}
                  />
                </View>
              ) : null}
            </GlassCard>
          ))}
          {data.payments.map((p) => {
            const dates = Array.isArray(p.allocations) ? p.allocations.map((a) => a.workDate) : []
            return (
              <GlassCard key={p._id}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: palette.text }]}>{p.employerName}</Text>
                    <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                      {p.paymentDate}
                      {dates.length > 0 ? ` · Covers ${dates.join(', ')}` : ''}
                      {p.notes ? ` · ${p.notes}` : ''}
                    </Text>
                  </View>
                  <Text style={[styles.amountText, { color: palette.success }]}>
                    +{formatMoney(p.receivedAmountMinor / 100, 'INR')}
                  </Text>
                </View>
              </GlassCard>
            )
          })}
        </View>
      ) : null}

      {data && tab === 'jobs' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button
            title="+ Add Job"
            onPress={() => {
              setEditingJobId(null)
              setJobTitle('')
              setCompanyName('')
              setJobRate('')
              setModal('job')
            }}
          />
          {data.jobs.length === 0 ? (
            <EmptyState
              icon="briefcase-outline"
              title="No jobs added"
              subtitle="Add a job with an hourly or daily rate."
            />
          ) : (
            data.jobs.map((j) => (
              <GlassCard key={j._id}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: palette.text }]}>
                      {j.jobTitle} · {j.companyName}
                    </Text>
                    <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                      {j.paymentType === 'daily' ? 'Per Day' : 'Per Hour'} ·{' '}
                      {formatMoney(j.rateMinor / 100, 'INR')}/{j.paymentType === 'daily' ? 'day' : 'hr'}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 12 }}>
                    <TouchableOpacity
                      onPress={() => {
                        setEditingJobId(j._id)
                        setJobTitle(j.jobTitle)
                        setCompanyName(j.companyName)
                        setPaymentType(j.paymentType)
                        setJobRate(String(j.rate))
                        setModal('job')
                      }}
                    >
                      <Ionicons name="pencil-outline" size={18} color={palette.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => handleDeleteJob(j._id)}>
                      <Ionicons name="trash-outline" size={18} color={palette.danger} />
                    </TouchableOpacity>
                  </View>
                </View>
              </GlassCard>
            ))
          )}
        </View>
      ) : null}

      <BottomSheetModal
        visible={modal === 'job'}
        title={editingJobId ? 'Edit Job' : 'Add Job'}
        onClose={() => setModal(null)}
      >
        <InputField label="Job Name" value={jobTitle} onChangeText={setJobTitle} placeholder="e.g., Server" />
        <InputField label="Workplace" value={companyName} onChangeText={setCompanyName} placeholder="e.g., Restaurant" />
        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Payment Type</Text>
        <View style={styles.chipWrap}>
          {(
            [
              { value: 'hourly', label: 'Per Hour' },
              { value: 'daily', label: 'Per Day' },
            ] as const
          ).map((opt) => (
            <TouchableOpacity
              key={opt.value}
              onPress={() => setPaymentType(opt.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: paymentType === opt.value ? palette.accent : palette.surface,
                  borderColor: paymentType === opt.value ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={{ color: paymentType === opt.value ? '#FFF' : palette.text, fontSize: 13, fontWeight: '600' }}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <InputField
          label={paymentType === 'daily' ? 'Daily Payment Amount (₹)' : 'Hourly Payment Amount (₹)'}
          value={jobRate}
          onChangeText={setJobRate}
          keyboardType="decimal-pad"
          placeholder={paymentType === 'daily' ? 'e.g., 800' : 'e.g., 100'}
        />
        <Button title={saving ? 'Saving...' : 'Save Job'} onPress={() => void handleSaveJob()} disabled={saving} />
      </BottomSheetModal>

      <BottomSheetModal
        visible={modal === 'log'}
        title="Record Daily Work"
        onClose={() => setModal(null)}
      >
        <InputField label="Date (YYYY-MM-DD)" value={workDate} onChangeText={setWorkDate} />
        {selectedLogJob?.paymentType === 'daily' ? (
          <InputField
            label="Days Worked"
            value={quantity}
            onChangeText={setQuantity}
            keyboardType="decimal-pad"
            placeholder="e.g., 1"
          />
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <InputField label="Start Time (HH:MM)" value={startTime} onChangeText={setStartTime} />
              </View>
              <View style={{ flex: 1 }}>
                <InputField label="End Time (HH:MM)" value={endTime} onChangeText={setEndTime} />
              </View>
            </View>
            <InputField
              label="Break Duration (min, optional)"
              value={breakMinutes}
              onChangeText={setBreakMinutes}
              keyboardType="number-pad"
              placeholder="0"
            />
          </>
        )}
        <InputField label="Notes (optional)" value={logNotes} onChangeText={setLogNotes} placeholder="Optional note" />
        <Button title={saving ? 'Saving...' : 'Save Work Log'} onPress={() => void handleSaveLog()} disabled={saving} />
      </BottomSheetModal>

      <BottomSheetModal
        visible={modal === 'payment'}
        title="Record Payment"
        onClose={() => setModal(null)}
      >
        {unpaidLedgerForPayJob.length > 0 ? (
          <>
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>
              Work Dates Paid ({paySelectedShiftIds.length} selected)
            </Text>
            <View style={[styles.chipWrap, { flexWrap: 'wrap' }]}>
              {unpaidLedgerForPayJob.map((r) => {
                const selected = paySelectedShiftIds.includes(r.shiftId)
                return (
                  <TouchableOpacity
                    key={r.shiftId}
                    onPress={() => {
                      const next = selected
                        ? paySelectedShiftIds.filter((id) => id !== r.shiftId)
                        : [...paySelectedShiftIds, r.shiftId]
                      setPaySelectedShiftIds(next)
                      const sumMinor = unpaidLedgerForPayJob
                        .filter((item) => next.includes(item.shiftId))
                        .reduce((s, item) => s + item.remainingMinor, 0)
                      setPayAmount(sumMinor > 0 ? String(Math.round((sumMinor / 100) * 100) / 100) : '')
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected ? palette.accent : palette.surface,
                        borderColor: selected ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <Text style={{ color: selected ? '#FFF' : palette.text, fontSize: 11, fontWeight: '600' }}>
                      {r.workDate} (₹{Math.round(r.remainingMinor / 100)})
                    </Text>
                  </TouchableOpacity>
                )
              })}
            </View>
          </>
        ) : null}
        <InputField label="Payment Date (YYYY-MM-DD)" value={payDate} onChangeText={setPayDate} />
        <InputField
          label="Amount Received (₹)"
          value={payAmount}
          onChangeText={setPayAmount}
          keyboardType="decimal-pad"
          placeholder="e.g., 600"
        />
        <InputField label="Notes (optional)" value={payNotes} onChangeText={setPayNotes} placeholder="Optional note" />
        <Button title={saving ? 'Saving...' : 'Save Payment'} onPress={() => void handleSavePayment()} disabled={saving} />
      </BottomSheetModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  kpiCard: {
    flex: 1,
    padding: 10,
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 15,
    fontWeight: '800',
    marginTop: 4,
  },
  itemHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  itemSub: {
    fontSize: 12,
    marginTop: 2,
  },
  amountText: {
    fontSize: 14,
    fontWeight: '800',
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  previewText: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 10,
  },
})
