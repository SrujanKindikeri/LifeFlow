import React, { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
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
import {
  workApi,
  type MobileWorkDashboardResponse,
  type MobileWorkPaymentType,
  type MobileWorkShiftType,
} from '../src/api/domain'
import { formatMoney } from '../src/theme/tokens'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'

type WorkTab = 'overview' | 'shifts' | 'payments' | 'jobs'
type ModalKind = 'job' | 'shift' | 'payment' | null

const SHIFT_TYPES: Array<{ label: string; value: MobileWorkShiftType }> = [
  { label: 'Regular', value: 'regular' },
  { label: 'Overtime', value: 'overtime' },
  { label: 'Extra Day', value: 'extra_day' },
  { label: 'Saturday', value: 'saturday' },
  { label: 'Sunday', value: 'sunday' },
  { label: 'Holiday', value: 'holiday' },
]

const PAY_TYPES: Array<{ label: string; value: MobileWorkPaymentType }> = [
  { label: 'Hourly', value: 'hourly' },
  { label: 'Daily', value: 'daily' },
  { label: 'Weekly', value: 'weekly' },
  { label: 'Monthly', value: 'monthly' },
]

export default function WorkEarningsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { user } = useAuthSync()
  const { showToast } = useToast()

  const [tab, setTab] = useState<WorkTab>('overview')
  const [data, setData] = useState<MobileWorkDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [modal, setModal] = useState<ModalKind>(null)
  const [saving, setSaving] = useState(false)

  // Job form
  const [companyName, setCompanyName] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [paymentType, setPaymentType] = useState<MobileWorkPaymentType>('hourly')
  const [baseRate, setBaseRate] = useState('')
  const [satMult, setSatMult] = useState('1')
  const [sunMult, setSunMult] = useState('1')
  const [otMult, setOtMult] = useState('1.5')

  // Shift form
  const [shiftJobId, setShiftJobId] = useState('')
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [startTime, setStartTime] = useState('09:00')
  const [endTime, setEndTime] = useState('17:00')
  const [breakMins, setBreakMins] = useState('30')
  const [shiftType, setShiftType] = useState<MobileWorkShiftType>('regular')
  const [shiftNotes, setShiftNotes] = useState('')

  // Payment form
  const [payJobId, setPayJobId] = useState('')
  const [periodStart, setPeriodStart] = useState(() => {
    const d = new Date()
    d.setDate(1)
    return d.toISOString().slice(0, 10)
  })
  const [periodEnd, setPeriodEnd] = useState(() => new Date().toISOString().slice(0, 10))
  const [receivedAmt, setReceivedAmt] = useState('')
  const [payMethod, setPayMethod] = useState('net_banking')

  const currency = data?.currency || user?.currency || 'INR'

  const loadData = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await workApi.getDashboard()
      setData(res)
      if (res.jobs.length > 0) {
        setShiftJobId((prev) => prev || res.jobs[0]._id)
        setPayJobId((prev) => prev || res.jobs[0]._id)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load work & earnings')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const handleSaveJob = async () => {
    if (!companyName.trim() || !jobTitle.trim()) {
      showToast('Enter company name and job title', 'warning')
      return
    }
    const rate = Number(baseRate)
    if (!Number.isFinite(rate) || rate < 0) {
      showToast('Enter a valid base rate', 'warning')
      return
    }
    setSaving(true)
    try {
      await workApi.createJob({
        companyName: companyName.trim(),
        jobTitle: jobTitle.trim(),
        paymentType,
        baseHourlyRate: paymentType === 'hourly' ? rate : 0,
        baseDailyRate: paymentType === 'daily' ? rate : 0,
        currency,
        saturdayMultiplier: Number(satMult) || 1,
        sundayMultiplier: Number(sunMult) || 1,
        overtimeMultiplier: Number(otMult) || 1.5,
      })
      setModal(null)
      setCompanyName('')
      setJobTitle('')
      setBaseRate('')
      await loadData()
      showToast('Job profile saved', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save job', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveShift = async () => {
    if (!shiftJobId) {
      showToast('Create a job profile first', 'warning')
      return
    }
    setSaving(true)
    try {
      await workApi.createShift({
        jobProfileId: shiftJobId,
        workDate: workDate.trim(),
        startTime: startTime.trim(),
        endTime: endTime.trim(),
        breakMinutes: Math.max(0, Number(breakMins) || 0),
        shiftType,
        notes: shiftNotes.trim() || undefined,
      })
      setModal(null)
      setShiftNotes('')
      await loadData()
      showToast('Shift logged', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to log shift', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleSavePayment = async () => {
    if (!payJobId) {
      showToast('Create a job profile first', 'warning')
      return
    }
    setSaving(true)
    try {
      await workApi.createPayment({
        jobProfileId: payJobId,
        periodStart: periodStart.trim(),
        periodEnd: periodEnd.trim(),
        receivedAmount: Math.max(0, Number(receivedAmt) || 0),
        paymentDate: new Date().toISOString().slice(0, 10),
        paymentMethod: payMethod,
      })
      setModal(null)
      setReceivedAmt('')
      await loadData()
      showToast('Payment recorded', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to record payment', 'danger')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteShift = (id: string) => {
    Alert.alert('Delete Shift', 'Remove this work shift?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await workApi.deleteShift(id)
            await loadData()
            showToast('Shift deleted', 'success')
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Delete failed', 'danger')
          }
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
        subtitle="Track shifts, overtime, weekend pay & payouts"
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity
            onPress={() => setModal((data?.jobs.length ?? 0) === 0 ? 'job' : 'shift')}
            style={[styles.addBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={20} color="#FFFFFF" />
          </TouchableOpacity>
        }
      />

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={() => void loadData()} /> : null}

      <SegmentedControl
        value={tab}
        onChange={setTab}
        options={[
          { label: 'Overview', value: 'overview' },
          { label: 'Shifts', value: 'shifts' },
          { label: 'Payments', value: 'payments' },
          { label: 'Jobs', value: 'jobs' },
        ]}
      />

      {loading && !data ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : null}

      {data && tab === 'overview' && dash ? (
        <View style={{ marginTop: 14, gap: 12 }}>
          <View style={styles.gridRow}>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Expected Earnings</Text>
              <Text style={[styles.kpiValue, { color: palette.text }]}>
                {formatMoney(dash.totalExpectedMinor / 100, currency)}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.textSecondary }]}>
                {dash.monthHours.toFixed(1)}h this month
              </Text>
            </GlassCard>
            <GlassCard style={styles.kpiCard}>
              <Text style={[styles.kpiLabel, { color: palette.textMuted }]}>Received Income</Text>
              <Text style={[styles.kpiValue, { color: palette.success }]}>
                {formatMoney(dash.receivedIncomeMinor / 100, currency)}
              </Text>
              <Text style={[styles.kpiSub, { color: palette.warning }]}>
                Pending: {formatMoney(dash.pendingPaymentMinor / 100, currency)}
              </Text>
            </GlassCard>
          </View>

          <GlassCard>
            <Text style={[styles.sectionTitle, { color: palette.text }]}>Hours & Breakdown</Text>
            <View style={styles.breakdownRow}>
              <Text style={[styles.breakdownLabel, { color: palette.textSecondary }]}>Today / Week</Text>
              <Text style={[styles.breakdownVal, { color: palette.text }]}>
                {dash.todayHours.toFixed(1)}h / {dash.weekHours.toFixed(1)}h
              </Text>
            </View>
            <View style={styles.breakdownRow}>
              <Text style={[styles.breakdownLabel, { color: palette.textSecondary }]}>Regular Earnings</Text>
              <Text style={[styles.breakdownVal, { color: palette.text }]}>
                {formatMoney(dash.regularEarningsMinor / 100, currency)}
              </Text>
            </View>
            <View style={styles.breakdownRow}>
              <Text style={[styles.breakdownLabel, { color: palette.textSecondary }]}>Overtime</Text>
              <Text style={[styles.breakdownVal, { color: palette.accent }]}>
                {formatMoney(dash.overtimeEarningsMinor / 100, currency)}
              </Text>
            </View>
            <View style={styles.breakdownRow}>
              <Text style={[styles.breakdownLabel, { color: palette.textSecondary }]}>Weekend / Extra</Text>
              <Text style={[styles.breakdownVal, { color: palette.text }]}>
                {formatMoney((dash.weekendEarningsMinor + dash.extraDayEarningsMinor) / 100, currency)}
              </Text>
            </View>
          </GlassCard>

          <View style={styles.actionRow}>
            <Button title="Log Shift" onPress={() => setModal('shift')} style={{ flex: 1 }} />
            <Button title="Record Payment" variant="secondary" onPress={() => setModal('payment')} style={{ flex: 1 }} />
          </View>
        </View>
      ) : null}

      {data && tab === 'shifts' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button title="+ Log Work Shift" onPress={() => setModal('shift')} />
          {data.shifts.length === 0 ? (
            <EmptyState
              icon="time-outline"
              title="No shifts logged"
              subtitle="Log your first work shift to calculate earnings automatically."
            />
          ) : (
            data.shifts.map((s) => {
              const job = data.jobs.find((j) => j._id === s.jobProfileId)
              return (
                <GlassCard key={s._id}>
                  <View style={styles.itemHeader}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemTitle, { color: palette.text }]}>
                        {job ? `${job.companyName} · ${job.jobTitle}` : 'Work Shift'}
                      </Text>
                      <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                        {s.workDate} · {s.startTime}–{s.endTime} ({s.netHours.toFixed(2)}h)
                      </Text>
                    </View>
                    <Text style={[styles.amountText, { color: palette.success }]}>
                      {formatMoney(s.finalEarningsMinor / 100, s.currency)}
                    </Text>
                  </View>
                  <View style={styles.itemFooter}>
                    <Badge label={s.shiftType.replace('_', ' ')} tone="neutral" />
                    <TouchableOpacity onPress={() => handleDeleteShift(s._id)}>
                      <Ionicons name="trash-outline" size={18} color={palette.danger} />
                    </TouchableOpacity>
                  </View>
                </GlassCard>
              )
            })
          )}
        </View>
      ) : null}

      {data && tab === 'payments' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button title="+ Record Payment" onPress={() => setModal('payment')} />
          {data.payments.length === 0 ? (
            <EmptyState
              icon="cash-outline"
              title="No payments recorded"
              subtitle="Reconcile expected wages and mark received payouts."
            />
          ) : (
            data.payments.map((p) => (
              <GlassCard key={p._id}>
                <View style={styles.itemHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: palette.text }]}>{p.employerName}</Text>
                    <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                      {p.periodStart} → {p.periodEnd}
                    </Text>
                  </View>
                  <Badge
                    label={p.status.replace('_', ' ')}
                    tone={p.status === 'paid' ? 'success' : p.status === 'partially_paid' ? 'warning' : 'neutral'}
                  />
                </View>
                <View style={[styles.breakdownRow, { marginTop: 8 }]}>
                  <Text style={[styles.itemSub, { color: palette.textSecondary }]}>
                    Expected: {formatMoney(p.expectedAmountMinor / 100, p.currency)}
                  </Text>
                  <Text style={[styles.itemSub, { color: palette.success, fontWeight: '700' }]}>
                    Received: {formatMoney(p.receivedAmountMinor / 100, p.currency)}
                  </Text>
                </View>
              </GlassCard>
            ))
          )}
        </View>
      ) : null}

      {data && tab === 'jobs' ? (
        <View style={{ marginTop: 14, gap: 10 }}>
          <Button title="+ Add Job Profile" onPress={() => setModal('job')} />
          {data.jobs.length === 0 ? (
            <EmptyState
              icon="briefcase-outline"
              title="No job profiles"
              subtitle="Add your part-time employer, pay rate, and optional weekend/overtime multipliers."
            />
          ) : (
            data.jobs.map((j) => (
              <GlassCard key={j._id}>
                <Text style={[styles.itemTitle, { color: palette.text }]}>
                  {j.companyName} — {j.jobTitle}
                </Text>
                <Text style={[styles.itemSub, { color: palette.textSecondary, marginTop: 4 }]}>
                  {j.paymentType.toUpperCase()} · Base:{' '}
                  {formatMoney(
                    (j.paymentType === 'daily' ? j.baseDailyRateMinor : j.baseHourlyRateMinor) / 100,
                    j.currency,
                  )}{' '}
                  · OT {j.overtimeMultiplier}x · Sat {j.saturdayMultiplier}x · Sun {j.sundayMultiplier}x
                </Text>
              </GlassCard>
            ))
          )}
        </View>
      ) : null}

      <BottomSheetModal
        visible={modal === 'job'}
        title="Add Job Profile"
        onClose={() => setModal(null)}
      >
        <InputField label="Company / Workplace" value={companyName} onChangeText={setCompanyName} placeholder="e.g., Blue Bottle Cafe" />
        <InputField label="Job Title" value={jobTitle} onChangeText={setJobTitle} placeholder="e.g., Barista" />
        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Payment Type</Text>
        <View style={styles.chipWrap}>
          {PAY_TYPES.map((p) => (
            <TouchableOpacity
              key={p.value}
              onPress={() => setPaymentType(p.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: paymentType === p.value ? palette.accent : palette.surface,
                  borderColor: paymentType === p.value ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={{ color: paymentType === p.value ? '#FFF' : palette.text, fontSize: 12, fontWeight: '600' }}>
                {p.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <InputField
          label={paymentType === 'daily' ? `Daily Rate (${currency})` : `Hourly Rate (${currency})`}
          value={baseRate}
          onChangeText={setBaseRate}
          keyboardType="decimal-pad"
          placeholder="e.g., 250"
        />
        <View style={styles.gridRow}>
          <View style={{ flex: 1 }}>
            <InputField label="OT Mult" value={otMult} onChangeText={setOtMult} keyboardType="decimal-pad" />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Sat Mult" value={satMult} onChangeText={setSatMult} keyboardType="decimal-pad" />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Sun Mult" value={sunMult} onChangeText={setSunMult} keyboardType="decimal-pad" />
          </View>
        </View>
        <Button title={saving ? 'Saving...' : 'Save Job Profile'} onPress={() => void handleSaveJob()} disabled={saving} />
      </BottomSheetModal>

      <BottomSheetModal
        visible={modal === 'shift'}
        title="Log Work Shift"
        onClose={() => setModal(null)}
      >
        <InputField label="Work Date (YYYY-MM-DD)" value={workDate} onChangeText={setWorkDate} />
        <View style={styles.gridRow}>
          <View style={{ flex: 1 }}>
            <InputField label="Start (HH:MM)" value={startTime} onChangeText={setStartTime} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="End (HH:MM)" value={endTime} onChangeText={setEndTime} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Break (min)" value={breakMins} onChangeText={setBreakMins} keyboardType="number-pad" />
          </View>
        </View>
        <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Shift Type</Text>
        <View style={styles.chipWrap}>
          {SHIFT_TYPES.map((st) => (
            <TouchableOpacity
              key={st.value}
              onPress={() => setShiftType(st.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: shiftType === st.value ? palette.accent : palette.surface,
                  borderColor: shiftType === st.value ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={{ color: shiftType === st.value ? '#FFF' : palette.text, fontSize: 12, fontWeight: '600' }}>
                {st.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <InputField label="Notes (optional)" value={shiftNotes} onChangeText={setShiftNotes} placeholder="Optional shift details" />
        <Button title={saving ? 'Saving...' : 'Save Shift'} onPress={() => void handleSaveShift()} disabled={saving} />
      </BottomSheetModal>

      <BottomSheetModal
        visible={modal === 'payment'}
        title="Record Payment"
        onClose={() => setModal(null)}
      >
        <View style={styles.gridRow}>
          <View style={{ flex: 1 }}>
            <InputField label="Period Start" value={periodStart} onChangeText={setPeriodStart} />
          </View>
          <View style={{ flex: 1 }}>
            <InputField label="Period End" value={periodEnd} onChangeText={setPeriodEnd} />
          </View>
        </View>
        <InputField
          label={`Received Amount (${currency})`}
          value={receivedAmt}
          onChangeText={setReceivedAmt}
          keyboardType="decimal-pad"
          placeholder="0"
        />
        <InputField label="Payment Method" value={payMethod} onChangeText={setPayMethod} />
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
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  kpiCard: {
    flex: 1,
  },
  kpiLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 4,
  },
  kpiSub: {
    fontSize: 11,
    marginTop: 3,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 8,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  breakdownLabel: {
    fontSize: 13,
  },
  breakdownVal: {
    fontSize: 13,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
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
  itemFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
  },
})
