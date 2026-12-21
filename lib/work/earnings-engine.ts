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

export function summarizeSimpleWorkDashboard(params: {
  jobs: JobSummaryInput[]
  logs: DailyLogSummaryInput[]
  payments: PaymentSummaryInput[]
  monthPrefix: string
}) {
  const { jobs, logs, payments, monthPrefix } = params

  let monthEarningsMinor = 0
  let totalEarningsMinor = 0
  const monthWorkDates = new Set<string>()
  const earnedByJob = new Map<string, number>()

  for (const log of logs) {
    const amt = Math.max(0, log.finalEarningsMinor || 0)
    totalEarningsMinor += amt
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
    monthEarningsMinor,
    monthReceivedMinor,
    monthPendingMinor,
    monthWorkDays,
    totalEarningsMinor,
    receivedMinor,
    pendingMinor,
    jobBalances,
  }
}
