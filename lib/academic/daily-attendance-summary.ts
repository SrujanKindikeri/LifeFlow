export type DailyAttendanceStatus =
  | 'present'
  | 'absent'
  | 'excused'
  | 'cancelled'
  | 'holiday'
  | 'duty_leave'
  | 'pending'

export interface DailyAttendanceSummaryCounts {
  totalCount: number
  presentCount: number
  absentCount: number
  excusedCount: number
  dutyLeaveCount: number
  cancelledCount: number
  holidayCount: number
  pendingCount: number
  confirmedCount: number
  confirmationPct: number
}

export function computeDailyAttendanceSummary(
  classes: Array<{ status?: string | null }>,
): DailyAttendanceSummaryCounts {
  let presentCount = 0
  let absentCount = 0
  let excusedCount = 0
  let dutyLeaveCount = 0
  let cancelledCount = 0
  let holidayCount = 0
  let pendingCount = 0

  for (const cls of classes) {
    switch (cls.status) {
      case 'present':
        presentCount++
        break
      case 'absent':
        absentCount++
        break
      case 'excused':
        excusedCount++
        break
      case 'duty_leave':
        dutyLeaveCount++
        break
      case 'cancelled':
        cancelledCount++
        break
      case 'holiday':
        holidayCount++
        break
      default:
        pendingCount++
        break
    }
  }

  const totalCount = classes.length
  const confirmedCount = totalCount - pendingCount
  const confirmationPct = totalCount > 0 ? Math.round((confirmedCount / totalCount) * 100) : 100

  return {
    totalCount,
    presentCount,
    absentCount,
    excusedCount,
    dutyLeaveCount,
    cancelledCount,
    holidayCount,
    pendingCount,
    confirmedCount,
    confirmationPct,
  }
}

export function formatRemainingCountdown(ms: number): string {
  if (ms <= 0) return 'Closed'
  const totalMins = Math.ceil(ms / 60_000)
  const hrs = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hrs > 0) return `${hrs}h ${mins}m left`
  return `${mins}m left`
}
