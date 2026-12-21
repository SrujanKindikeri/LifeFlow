export type WorkPaymentType = 'hourly' | 'daily' | 'weekly' | 'monthly'
export type WorkShiftType = 'regular' | 'overtime' | 'extra_day' | 'saturday' | 'sunday' | 'holiday'
export type WorkPaymentStatus = 'pending' | 'partially_paid' | 'paid'

export interface WorkJobRateConfig {
  paymentType: WorkPaymentType
  baseHourlyRateMinor: number
  baseDailyRateMinor: number
  baseWeeklyRateMinor?: number
  baseMonthlyRateMinor?: number
  weeklyWorkingDays: number
  standardWorkingHours: number
  saturdayMultiplier: number
  sundayMultiplier: number
  overtimeMultiplier: number
  holidayMultiplier?: number
  customHolidayRateMinor?: number | null
}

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

export function resolveEffectiveHourlyRateMinor(job: WorkJobRateConfig): number {
  if (job.baseHourlyRateMinor > 0) return job.baseHourlyRateMinor
  const stdHours = Math.max(1, job.standardWorkingHours || 8)
  if (job.paymentType === 'daily' && job.baseDailyRateMinor > 0) {
    return Math.round(job.baseDailyRateMinor / stdHours)
  }
  const workDays = Math.max(1, job.weeklyWorkingDays || 5)
  if (job.paymentType === 'weekly' && (job.baseWeeklyRateMinor ?? 0) > 0) {
    return Math.round((job.baseWeeklyRateMinor ?? 0) / (workDays * stdHours))
  }
  if (job.paymentType === 'monthly' && (job.baseMonthlyRateMinor ?? 0) > 0) {
    return Math.round((job.baseMonthlyRateMinor ?? 0) / (workDays * 4.33 * stdHours))
  }
  return 0
}

export function resolveEffectiveDailyRateMinor(job: WorkJobRateConfig): number {
  if (job.baseDailyRateMinor > 0) return job.baseDailyRateMinor
  const stdHours = Math.max(1, job.standardWorkingHours || 8)
  if (job.baseHourlyRateMinor > 0) return Math.round(job.baseHourlyRateMinor * stdHours)
  const workDays = Math.max(1, job.weeklyWorkingDays || 5)
  if (job.paymentType === 'weekly' && (job.baseWeeklyRateMinor ?? 0) > 0) {
    return Math.round((job.baseWeeklyRateMinor ?? 0) / workDays)
  }
  if (job.paymentType === 'monthly' && (job.baseMonthlyRateMinor ?? 0) > 0) {
    return Math.round((job.baseMonthlyRateMinor ?? 0) / (workDays * 4.33))
  }
  return 0
}

/**
 * Calculates shift earnings strictly from the user's configured job agreement.
 * Never double-counts weekend and overtime multipliers on the same shift.
 */
export function calculateShiftEarningsMinor(params: {
  shiftType: WorkShiftType
  netHours: number
  job: WorkJobRateConfig
}): number {
  const { shiftType, netHours, job } = params
  const hourly = resolveEffectiveHourlyRateMinor(job)
  const daily = resolveEffectiveDailyRateMinor(job)

  switch (shiftType) {
    case 'overtime': {
      const mult = Math.max(0, job.overtimeMultiplier || 1)
      return Math.round(netHours * hourly * mult)
    }
    case 'saturday': {
      const mult = Math.max(0, job.saturdayMultiplier || 1)
      return job.paymentType === 'daily'
        ? Math.round(daily * mult)
        : Math.round(netHours * hourly * mult)
    }
    case 'sunday': {
      const mult = Math.max(0, job.sundayMultiplier || 1)
      return job.paymentType === 'daily'
        ? Math.round(daily * mult)
        : Math.round(netHours * hourly * mult)
    }
    case 'holiday': {
      if (job.customHolidayRateMinor && job.customHolidayRateMinor > 0) {
        return job.paymentType === 'daily'
          ? Math.round(job.customHolidayRateMinor)
          : Math.round(netHours * job.customHolidayRateMinor)
      }
      const mult = Math.max(0, job.holidayMultiplier ?? 1)
      return job.paymentType === 'daily'
        ? Math.round(daily * mult)
        : Math.round(netHours * hourly * mult)
    }
    case 'extra_day':
    case 'regular':
    default: {
      if (job.paymentType === 'daily') {
        return daily
      }
      return Math.round(netHours * hourly)
    }
  }
}

export interface ShiftSummaryInput {
  workDate: string
  netHours: number
  shiftType: WorkShiftType
  finalEarningsMinor: number
}

export interface PaymentSummaryInput {
  paymentDate: string
  expectedAmountMinor: number
  receivedAmountMinor: number
  status: WorkPaymentStatus
}

export function getWeekStartYmd(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  const dow = d.getUTCDay()
  const diffToMon = dow === 0 ? -6 : 1 - dow
  d.setUTCDate(d.getUTCDate() + diffToMon)
  return d.toISOString().slice(0, 10)
}

export function summarizeWorkDashboard(params: {
  shifts: ShiftSummaryInput[]
  payments: PaymentSummaryInput[]
  todayYmd: string
}) {
  const { shifts, payments, todayYmd } = params
  const weekStart = getWeekStartYmd(todayYmd)
  const monthPrefix = todayYmd.slice(0, 7)

  let todayHours = 0
  let weekHours = 0
  let monthHours = 0

  let regularEarningsMinor = 0
  let overtimeEarningsMinor = 0
  let weekendEarningsMinor = 0
  let extraDayEarningsMinor = 0

  for (const s of shifts) {
    if (s.workDate === todayYmd) todayHours += s.netHours
    if (s.workDate >= weekStart && s.workDate <= todayYmd) weekHours += s.netHours
    if (s.workDate.startsWith(monthPrefix)) {
      monthHours += s.netHours
    }

    if (s.shiftType === 'regular') {
      regularEarningsMinor += s.finalEarningsMinor
    } else if (s.shiftType === 'overtime') {
      overtimeEarningsMinor += s.finalEarningsMinor
    } else if (s.shiftType === 'saturday' || s.shiftType === 'sunday') {
      weekendEarningsMinor += s.finalEarningsMinor
    } else {
      extraDayEarningsMinor += s.finalEarningsMinor
    }
  }

  const totalExpectedMinor =
    regularEarningsMinor + overtimeEarningsMinor + weekendEarningsMinor + extraDayEarningsMinor
  const receivedIncomeMinor = payments.reduce((sum, p) => sum + Math.max(0, p.receivedAmountMinor || 0), 0)
  const pendingPaymentMinor = Math.max(0, totalExpectedMinor - receivedIncomeMinor)

  // Weekly Mon-Sun chart
  const weekDays: Array<{ date: string; label: string; hours: number; expectedMinor: number }> = []
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const startDt = new Date(`${weekStart}T00:00:00Z`)
  for (let i = 0; i < 7; i++) {
    const dt = new Date(startDt)
    dt.setUTCDate(dt.getUTCDate() + i)
    const ymd = dt.toISOString().slice(0, 10)
    const dayShifts = shifts.filter((s) => s.workDate === ymd)
    weekDays.push({
      date: ymd,
      label: labels[i],
      hours: Math.round(dayShifts.reduce((a, s) => a + s.netHours, 0) * 100) / 100,
      expectedMinor: dayShifts.reduce((a, s) => a + s.finalEarningsMinor, 0),
    })
  }

  // Monthly 6-month chart
  const monthBuckets = new Map<string, { month: string; hours: number; expectedMinor: number; receivedMinor: number }>()
  for (let i = 5; i >= 0; i--) {
    const d = new Date(`${todayYmd.slice(0, 7)}-01T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() - i)
    const key = d.toISOString().slice(0, 7)
    monthBuckets.set(key, { month: key, hours: 0, expectedMinor: 0, receivedMinor: 0 })
  }
  for (const s of shifts) {
    const bucket = monthBuckets.get(s.workDate.slice(0, 7))
    if (bucket) {
      bucket.hours = Math.round((bucket.hours + s.netHours) * 100) / 100
      bucket.expectedMinor += s.finalEarningsMinor
    }
  }
  for (const p of payments) {
    const bucket = monthBuckets.get(p.paymentDate.slice(0, 7))
    if (bucket) {
      bucket.receivedMinor += Math.max(0, p.receivedAmountMinor || 0)
    }
  }

  return {
    todayHours: Math.round(todayHours * 100) / 100,
    weekHours: Math.round(weekHours * 100) / 100,
    monthHours: Math.round(monthHours * 100) / 100,
    regularEarningsMinor,
    overtimeEarningsMinor,
    weekendEarningsMinor,
    extraDayEarningsMinor,
    totalExpectedMinor,
    receivedIncomeMinor,
    pendingPaymentMinor,
    weeklySeries: weekDays,
    monthlySeries: Array.from(monthBuckets.values()),
  }
}
