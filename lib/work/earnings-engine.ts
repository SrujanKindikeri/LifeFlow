export type WorkPaymentType = 'hourly' | 'daily'

export interface ShiftDurationResult {
  rawMinutes: number
  netMinutes: number
  netHours: number
  isOvernight: boolean
}

export function parseHmToMinutes(hm: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(hm.trim())
  if (!m) return Number.NaN
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return Number.NaN
  return hh * 60 + mm
}

export function computeShiftDuration(params: {
  startTime: string
  endTime: string
  breakMinutes?: number
}): ShiftDurationResult {
  const startMin = parseHmToMinutes(params.startTime)
  const endMin = parseHmToMinutes(params.endTime)
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin)) {
    throw new Error('Invalid startTime or endTime (expected HH:MM)')
  }
  if (startMin === endMin) {
    throw new Error('Start time and end time cannot be identical')
  }

  const isOvernight = endMin < startMin
  const rawMinutes = isOvernight ? 24 * 60 - startMin + endMin : endMin - startMin
  const breakMinutes = Math.max(0, Math.round(params.breakMinutes ?? 0))
  if (breakMinutes >= rawMinutes) {
    throw new Error('Break duration must be less than total shift duration')
  }

  const netMinutes = rawMinutes - breakMinutes
  const netHours = Math.round((netMinutes / 60) * 100) / 100
  return {
    rawMinutes,
    netMinutes,
    netHours,
    isOvernight,
  }
}

export interface DailyLogSummaryInput {
  jobProfileId: string
  workDate: string
  finalEarningsMinor: number
}

export interface PaymentSummaryInput {
  jobProfileId: string
  paymentDate?: string
  receivedAmountMinor: number
}

export interface JobSummaryInput {
  _id: string
  companyName: string
  jobTitle: string
  paymentType: WorkPaymentType
  rateMinor: number
  currency: string
}

export function calculateDailyLogEarningsMinor(params: {
  quantity: number
  rateMinor: number
}): number {
  const qty = Number(params.quantity)
  const rate = Number(params.rateMinor)
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
    return 0
  }
  return Math.round(qty * rate)
}

export function getWeekBoundsYmd(todayYmd: string): { startYmd: string; endYmd: string } {
  const dt = new Date(`${todayYmd}T00:00:00Z`)
  const dow = dt.getUTCDay()
  const diffToMon = dow === 0 ? -6 : 1 - dow
  const start = new Date(dt)
  start.setUTCDate(start.getUTCDate() + diffToMon)
  const end = new Date(start)
  end.setUTCDate(end.getUTCDate() + 6)
  return {
    startYmd: start.toISOString().slice(0, 10),
    endYmd: end.toISOString().slice(0, 10),
  }
}

export function summarizeSimpleWorkDashboard(params: {
  jobs: JobSummaryInput[]
  logs: DailyLogSummaryInput[]
  payments: PaymentSummaryInput[]
  monthPrefix: string
  todayYmd?: string
}) {
  const { jobs, logs, payments, monthPrefix, todayYmd } = params
  const refYmd =
    todayYmd && /^\d{4}-\d{2}-\d{2}$/.test(todayYmd)
      ? todayYmd
      : `${monthPrefix}-01`
  const { startYmd: weekStartYmd, endYmd: weekEndYmd } = getWeekBoundsYmd(refYmd)

  let weekEarningsMinor = 0
  let monthEarningsMinor = 0
  let totalEarningsMinor = 0
  const monthWorkDates = new Set<string>()
  const earnedByJob = new Map<string, number>()

  for (const log of logs) {
    const amt = Math.max(0, log.finalEarningsMinor || 0)
    totalEarningsMinor += amt
    if (log.workDate >= weekStartYmd && log.workDate <= weekEndYmd) {
      weekEarningsMinor += amt
    }
    if (log.workDate.startsWith(monthPrefix)) {
      monthEarningsMinor += amt
      if (log.workDate) monthWorkDates.add(log.workDate)
    }
    earnedByJob.set(log.jobProfileId, (earnedByJob.get(log.jobProfileId) || 0) + amt)
  }

  let receivedMinor = 0
  let monthReceivedMinor = 0
  const receivedByJob = new Map<string, number>()
  for (const p of payments) {
    const amt = Math.max(0, p.receivedAmountMinor || 0)
    receivedMinor += amt
    if (p.paymentDate && p.paymentDate.startsWith(monthPrefix)) {
      monthReceivedMinor += amt
    }
    receivedByJob.set(p.jobProfileId, (receivedByJob.get(p.jobProfileId) || 0) + amt)
  }

  const pendingMinor = Math.max(0, totalEarningsMinor - receivedMinor)
  const monthPendingMinor = Math.max(0, monthEarningsMinor - monthReceivedMinor)
  const monthWorkDays = monthWorkDates.size

  const jobBalances = jobs.map((j) => {
    const earned = earnedByJob.get(j._id) || 0
    const received = receivedByJob.get(j._id) || 0
    return {
      jobProfileId: j._id,
      jobTitle: j.jobTitle,
      companyName: j.companyName,
      paymentType: j.paymentType,
      rateMinor: j.rateMinor,
      currency: j.currency,
      earnedMinor: earned,
      receivedMinor: received,
      pendingMinor: Math.max(0, earned - received),
    }
  })

  return {
    monthPrefix,
    weekEarningsMinor,
    monthEarningsMinor,
    monthReceivedMinor,
    monthPendingMinor,
    monthWorkDays,
    completedShiftsCount: logs.length,
    totalEarningsMinor,
    receivedMinor,
    pendingMinor,
    jobBalances,
  }
}

export type LedgerPaymentStatus = 'paid' | 'partially_paid' | 'unpaid'

export interface LedgerShiftInput {
  _id: string
  jobProfileId: string
  workDate: string
  paymentType: WorkPaymentType
  quantity: number
  appliedRateMinor: number
  finalEarningsMinor: number
}

export interface LedgerPaymentAllocationInput {
  shiftId: string
  workDate: string
  allocatedMinor: number
}

export interface LedgerPaymentInput {
  _id: string
  jobProfileId: string
  receivedAmountMinor: number
  paymentDate: string
  nextPaymentDate?: string | null
  allocations?: LedgerPaymentAllocationInput[]
}

export interface DailyLedgerRow {
  shiftId: string
  workDate: string
  jobProfileId: string
  jobTitle: string
  companyName: string
  paymentType: WorkPaymentType
  quantity: number
  rateMinor: number
  earnedMinor: number
  paidMinor: number
  remainingMinor: number
  status: LedgerPaymentStatus
}

export function allocatePaymentAcrossShifts(params: {
  shifts: Array<{ _id: string; workDate: string; remainingMinor: number }>
  selectedShiftIds?: string[]
  amountMinor: number
}): { allocations: LedgerPaymentAllocationInput[]; totalAllocatedMinor: number } {
  const { shifts, selectedShiftIds, amountMinor } = params
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
    throw new Error('Payment amount must be greater than 0')
  }

  const filterSet =
    selectedShiftIds && selectedShiftIds.length > 0 ? new Set(selectedShiftIds) : null

  const eligible = shifts
    .filter((s) => (!filterSet || filterSet.has(s._id)) && s.remainingMinor > 0)
    .sort((a, b) => a.workDate.localeCompare(b.workDate))

  const totalRemaining = eligible.reduce((sum, s) => sum + s.remainingMinor, 0)
  if (eligible.length === 0 || totalRemaining <= 0) {
    throw new Error('No unpaid work balance remains for the selected work dates')
  }
  if (amountMinor > totalRemaining) {
    throw new Error(
      `Payment amount exceeds remaining unpaid balance (₹${(totalRemaining / 100).toFixed(2)})`,
    )
  }

  let left = Math.round(amountMinor)
  const allocations: LedgerPaymentAllocationInput[] = []
  for (const s of eligible) {
    if (left <= 0) break
    const alloc = Math.min(left, s.remainingMinor)
    if (alloc > 0) {
      allocations.push({
        shiftId: s._id,
        workDate: s.workDate,
        allocatedMinor: alloc,
      })
      left -= alloc
    }
  }

  return {
    allocations,
    totalAllocatedMinor: Math.round(amountMinor) - left,
  }
}

export function buildPaymentLedger(params: {
  jobs: JobSummaryInput[]
  logs: LedgerShiftInput[]
  payments: LedgerPaymentInput[]
}) {
  const { jobs, logs, payments } = params
  const jobMap = new Map(jobs.map((j) => [j._id, j]))

  const paidByShift = new Map<string, number>()
  const unallocatedByJob: Array<{ jobProfileId: string; amountMinor: number }> = []

  for (const p of payments) {
    if (Array.isArray(p.allocations) && p.allocations.length > 0) {
      for (const alloc of p.allocations) {
        paidByShift.set(
          alloc.shiftId,
          (paidByShift.get(alloc.shiftId) || 0) + Math.max(0, alloc.allocatedMinor || 0),
        )
      }
    } else if (p.receivedAmountMinor > 0) {
      unallocatedByJob.push({ jobProfileId: p.jobProfileId, amountMinor: p.receivedAmountMinor })
    }
  }

  // Chronological FIFO fallback only for legacy payments created before per-date allocations
  if (unallocatedByJob.length > 0) {
    const logsAsc = [...logs].sort((a, b) => a.workDate.localeCompare(b.workDate))
    for (const legacyPay of unallocatedByJob) {
      let left = legacyPay.amountMinor
      for (const log of logsAsc) {
        if (left <= 0) break
        if (log.jobProfileId !== legacyPay.jobProfileId) continue
        const already = paidByShift.get(log._id) || 0
        const avail = Math.max(0, (log.finalEarningsMinor || 0) - already)
        if (avail > 0) {
          const alloc = Math.min(left, avail)
          paidByShift.set(log._id, already + alloc)
          left -= alloc
        }
      }
    }
  }

  const ledgerRows: DailyLedgerRow[] = logs.map((l) => {
    const job = jobMap.get(l.jobProfileId)
    const earnedMinor = Math.max(0, l.finalEarningsMinor || 0)
    const paidMinor = Math.min(earnedMinor, paidByShift.get(l._id) || 0)
    const remainingMinor = Math.max(0, earnedMinor - paidMinor)
    const status: LedgerPaymentStatus =
      remainingMinor === 0 && earnedMinor > 0
        ? 'paid'
        : paidMinor > 0
          ? 'partially_paid'
          : 'unpaid'

    return {
      shiftId: l._id,
      workDate: l.workDate,
      jobProfileId: l.jobProfileId,
      jobTitle: job?.jobTitle || 'Job',
      companyName: job?.companyName || 'Workplace',
      paymentType: l.paymentType,
      quantity: l.quantity,
      rateMinor: l.appliedRateMinor,
      earnedMinor,
      paidMinor,
      remainingMinor,
      status,
    }
  })

  const totalEarnedMinor = ledgerRows.reduce((s, r) => s + r.earnedMinor, 0)
  const totalPaidMinor = payments.reduce((s, p) => s + Math.max(0, p.receivedAmountMinor || 0), 0)
  const remainingMinor = Math.max(0, totalEarnedMinor - totalPaidMinor)

  const nextPaymentDates = payments
    .map((p) => p.nextPaymentDate)
    .filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
  const nextPaymentDate = nextPaymentDates.length > 0 ? nextPaymentDates[nextPaymentDates.length - 1] : null

  const paidWorkDates = new Set<string>()
  const unpaidWorkDates = new Set<string>()
  for (const r of ledgerRows) {
    if (r.status === 'paid') paidWorkDates.add(r.workDate)
    else unpaidWorkDates.add(r.workDate)
  }

  return {
    ledger: ledgerRows,
    paymentOverview: {
      totalEarnedMinor,
      totalPaidMinor,
      remainingMinor,
      nextPaymentDate,
      paidWorkDays: paidWorkDates.size,
      unpaidWorkDays: unpaidWorkDates.size,
    },
  }
}
