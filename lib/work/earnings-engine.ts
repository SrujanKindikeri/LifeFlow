export type WorkPaymentType = 'hourly' | 'daily'

export interface DailyLogSummaryInput {
  jobProfileId: string
  workDate: string
  finalEarningsMinor: number
}

export interface PaymentSummaryInput {
  jobProfileId: string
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
  const earnedByJob = new Map<string, number>()

  for (const log of logs) {
    const amt = Math.max(0, log.finalEarningsMinor || 0)
    totalEarningsMinor += amt
    if (log.workDate.startsWith(monthPrefix)) {
      monthEarningsMinor += amt
    }
    earnedByJob.set(log.jobProfileId, (earnedByJob.get(log.jobProfileId) || 0) + amt)
  }

  let receivedMinor = 0
  const receivedByJob = new Map<string, number>()
  for (const p of payments) {
    const amt = Math.max(0, p.receivedAmountMinor || 0)
    receivedMinor += amt
    receivedByJob.set(p.jobProfileId, (receivedByJob.get(p.jobProfileId) || 0) + amt)
  }

  const pendingMinor = Math.max(0, totalEarningsMinor - receivedMinor)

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
    monthEarningsMinor,
    totalEarningsMinor,
    receivedMinor,
    pendingMinor,
    jobBalances,
  }
}
