export interface UpcomingEarningViewItem {
  _id: string
  amountMinor: number
  amount: number
  currency: string
  sourceName: string
  expectedDate: string
  description: string
  status: 'pending' | 'received' | 'overdue'
  reminderTiming: 'same_day' | '1_day_before' | 'custom' | 'none'
  customReminderMinutesBefore?: number | null
  reminderTime?: string
}

export interface UpcomingDutyViewItem {
  _id: string
  title: string
  description: string
  scheduledDate: string
  startTime: string
  endTime: string
  location: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  status: 'pending' | 'completed' | 'cancelled'
  recurrence: 'none' | 'weekly'
  reminderTiming: '15_min_before' | '1_hour_before' | '1_day_before' | 'custom' | 'none'
  customReminderMinutesBefore?: number | null
}

export type UpcomingStatusFilter = 'all' | 'active' | 'today' | 'overdue' | 'completed'

export function formatYmdWithWeekday(ymd: string): { dateLabel: string; weekday: string } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return { dateLabel: ymd, weekday: '' }
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  const dateLabel = dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  const weekday = dt.toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  })
  return { dateLabel, weekday }
}

export function formatTime12(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm)
  if (!m) return hhmm
  const h24 = Number(m[1])
  const min = Number(m[2])
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(min).padStart(2, '0')} ${suffix}`
}

export function getDutyDisplayStatus(
  duty: Pick<UpcomingDutyViewItem, 'status' | 'scheduledDate'>,
  todayYmd: string,
): 'Today' | 'Upcoming' | 'Completed' | 'Cancelled' {
  if (duty.status === 'completed') return 'Completed'
  if (duty.status === 'cancelled') return 'Cancelled'
  if (duty.scheduledDate === todayYmd) return 'Today'
  return 'Upcoming'
}

export function getPaymentDisplayStatus(
  earning: Pick<UpcomingEarningViewItem, 'status' | 'expectedDate'>,
  todayYmd: string,
): 'Expected' | 'Overdue' | 'Received' {
  if (earning.status === 'received') return 'Received'
  if (earning.status === 'overdue' || earning.expectedDate < todayYmd) return 'Overdue'
  return 'Expected'
}

export function sortDutiesNearestFirst<T extends Pick<UpcomingDutyViewItem, 'scheduledDate' | 'startTime'>>(
  duties: T[],
): T[] {
  return [...duties].sort((a, b) => {
    const dateCmp = a.scheduledDate.localeCompare(b.scheduledDate)
    if (dateCmp !== 0) return dateCmp
    return (a.startTime || '').localeCompare(b.startTime || '')
  })
}

export function sortEarningsNearestFirst<T extends Pick<UpcomingEarningViewItem, 'expectedDate'>>(
  earnings: T[],
): T[] {
  return [...earnings].sort((a, b) => a.expectedDate.localeCompare(b.expectedDate))
}

export function filterAndSortUpcomingItems(params: {
  earnings: UpcomingEarningViewItem[]
  duties: UpcomingDutyViewItem[]
  todayYmd: string
  search: string
  statusFilter: UpcomingStatusFilter
  showPast: boolean
}) {
  const q = params.search.trim().toLowerCase()
  const includeClosed = params.showPast || params.statusFilter === 'completed' || params.statusFilter === 'all'

  const filteredEarnings = sortEarningsNearestFirst(
    params.earnings.filter((e) => {
      const displayStatus = getPaymentDisplayStatus(e, params.todayYmd)
      if (!includeClosed && displayStatus === 'Received') return false
      if (params.statusFilter === 'active' && displayStatus === 'Received') return false
      if (params.statusFilter === 'today' && e.expectedDate !== params.todayYmd) return false
      if (params.statusFilter === 'overdue' && displayStatus !== 'Overdue') return false
      if (params.statusFilter === 'completed' && displayStatus !== 'Received') return false

      if (q) {
        const hay = `${e.sourceName} ${e.description} ${e.expectedDate} ${displayStatus}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    }),
  )

  const filteredDuties = sortDutiesNearestFirst(
    params.duties.filter((d) => {
      const displayStatus = getDutyDisplayStatus(d, params.todayYmd)
      if (!includeClosed && (displayStatus === 'Completed' || displayStatus === 'Cancelled')) {
        return false
      }
      if (
        params.statusFilter === 'active' &&
        (displayStatus === 'Completed' || displayStatus === 'Cancelled')
      ) {
        return false
      }
      if (params.statusFilter === 'today' && d.scheduledDate !== params.todayYmd) return false
      if (params.statusFilter === 'overdue') return false
      if (
        params.statusFilter === 'completed' &&
        displayStatus !== 'Completed' &&
        displayStatus !== 'Cancelled'
      ) {
        return false
      }

      if (q) {
        const hay = `${d.title} ${d.location} ${d.description} ${d.scheduledDate} ${displayStatus}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    }),
  )

  return { filteredEarnings, filteredDuties }
}

export interface CalendarDayCell {
  ymd: string
  day: number
  earnings: UpcomingEarningViewItem[]
  duties: UpcomingDutyViewItem[]
  totalCount: number
}

export function buildCalendarMonthCells(
  calendarMonth: string,
  earnings: UpcomingEarningViewItem[],
  duties: UpcomingDutyViewItem[],
): CalendarDayCell[] {
  const [y, m] = calendarMonth.split('-').map(Number)
  if (!y || !m) return []
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const list: CalendarDayCell[] = []
  for (let day = 1; day <= daysInMonth; day += 1) {
    const ymd = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const dayEarnings = sortEarningsNearestFirst(earnings.filter((e) => e.expectedDate === ymd))
    const dayDuties = sortDutiesNearestFirst(duties.filter((d) => d.scheduledDate === ymd))
    list.push({
      ymd,
      day,
      earnings: dayEarnings,
      duties: dayDuties,
      totalCount: dayEarnings.length + dayDuties.length,
    })
  }
  return list
}

export function shiftCalendarMonth(calendarMonth: string, deltaMonths: number): string {
  const [y, m] = calendarMonth.split('-').map(Number)
  if (!y || !m) return calendarMonth
  const dt = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`
}
