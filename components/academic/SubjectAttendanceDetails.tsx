'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Calendar, ChevronLeft, ChevronRight, Clock, Filter, MapPin, User as UserIcon } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/Loading'
import { cn } from '@/lib/utils'
import {
  calculateAttendanceSummary,
  type AttendanceRecordLike,
  type AttendanceStatus,
} from '@/lib/academic/engine'
import type { AcademicSubjectItem } from './types'

export interface AttendanceHistoryRecord extends AttendanceRecordLike {
  _id: string
  semesterId?: string
  note?: string
  confirmedAt?: string | null
  createdAt?: string | null
  roomNumber?: string
  facultyName?: string
}

type HistoryFilterStatus = 'all' | 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday'

const STATUS_BADGE_STYLES: Record<AttendanceStatus | 'pending', { label: string; className: string }> = {
  present: {
    label: 'Present',
    className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  absent: {
    label: 'Absent',
    className: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25',
  },
  excused: {
    label: 'Excused',
    className: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-500/25',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-slate-500/12 text-slate-600 dark:text-slate-300 border-slate-500/25',
  },
  holiday: {
    label: 'Holiday',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  pending: {
    label: 'Pending',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
}

function formatDayName(dateYmd: string): string {
  const [y, m, d] = dateYmd.split('-').map(Number)
  if (!y || !m || !d) return '—'
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
}

function formatDisplayDate(dateYmd: string): string {
  const [y, m, d] = dateYmd.split('-').map(Number)
  if (!y || !m || !d) return dateYmd
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function formatRecordedAt(iso?: string | null): string {
  if (!iso) return '—'
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return '—'
  return dt.toLocaleDateString('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function formatClassTime(startTime?: string, endTime?: string): string {
  if (startTime && endTime) return `${startTime} – ${endTime}`
  if (startTime) return startTime
  return '—'
}

export function SubjectAttendanceDetails({
  subject,
  semesterName,
  initialRecords,
  targetPercent,
  countExcusedAsPresent,
  onBack,
}: {
  subject: AcademicSubjectItem
  semesterName?: string
  initialRecords: AttendanceHistoryRecord[]
  targetPercent: number
  countExcusedAsPresent: boolean
  onBack: () => void
}) {
  const [serverRecords, setServerRecords] = useState<AttendanceHistoryRecord[] | null>(null)
  const [pendingCount, setPendingCount] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(true)
  const [fetchError, setFetchError] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<HistoryFilterStatus>('all')
  const [selectedMonth, setSelectedMonth] = useState<string>('all')
  const [fromDate, setFromDate] = useState<string>('')
  const [toDate, setToDate] = useState<string>('')
  const [selectedRecord, setSelectedRecord] = useState<AttendanceHistoryRecord | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setFetchError(null)

    const qs = new URLSearchParams({ subjectId: subject._id })
    if (subject.semesterId) qs.set('semesterId', subject.semesterId)

    Promise.all([
      fetch(`/api/academic/attendance?${qs.toString()}`, { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return (await res.json()) as { records?: AttendanceHistoryRecord[] }
        }),
      fetch('/api/academic/attendance/prompts', { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) return null
          return (await res.json()) as {
            todaysClasses?: Array<{ subjectId?: string; status?: string | null }>
          }
        })
        .catch(() => null),
    ])
      .then(([attData, promptsData]) => {
        if (!active) return
        if (Array.isArray(attData.records)) {
          setServerRecords(attData.records)
        }
        if (Array.isArray(promptsData?.todaysClasses)) {
          const pending = promptsData.todaysClasses.filter(
            (c) => c.subjectId === subject._id && !c.status,
          ).length
          setPendingCount(pending)
        }
      })
      .catch(() => {
        if (!active) return
        setFetchError('Showing cached attendance records (live refresh unavailable).')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [subject._id, subject.semesterId])

  const subjectRecords = useMemo(() => {
    const base = serverRecords ?? initialRecords
    return [...base]
      .filter((r) => r.subjectId === subject._id)
      .sort((a, b) => {
        const dateCmp = (b.date || '').localeCompare(a.date || '')
        if (dateCmp !== 0) return dateCmp
        const timeCmp = (b.startTime || '').localeCompare(a.startTime || '')
        if (timeCmp !== 0) return timeCmp
        return (b.createdAt || '').localeCompare(a.createdAt || '')
      })
  }, [serverRecords, initialRecords, subject._id])

  const subTarget = subject.attendanceTargetOverride ?? targetPercent
  const summary = useMemo(
    () =>
      calculateAttendanceSummary(subject._id, subjectRecords, {
        targetPercentage: subTarget,
        countExcusedAsPresent,
      }),
    [subject._id, subjectRecords, subTarget, countExcusedAsPresent],
  )

  const rawPresentCount = useMemo(
    () => subjectRecords.filter((r) => r.status === 'present').length,
    [subjectRecords],
  )

  const totalScheduled =
    rawPresentCount +
    summary.absentCount +
    summary.excusedCount +
    summary.cancelledCount +
    summary.holidayCount +
    pendingCount

  const availableMonths = useMemo(() => {
    const set = new Set<string>()
    for (const r of subjectRecords) {
      if (r.date && r.date.length >= 7) set.add(r.date.slice(0, 7))
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a))
  }, [subjectRecords])

  const monthFilteredRecords = useMemo(() => {
    if (selectedMonth === 'all') return subjectRecords
    return subjectRecords.filter((r) => r.date.startsWith(selectedMonth))
  }, [subjectRecords, selectedMonth])

  const monthlySummary = useMemo(
    () =>
      calculateAttendanceSummary(subject._id, monthFilteredRecords, {
        targetPercentage: subTarget,
        countExcusedAsPresent,
      }),
    [subject._id, monthFilteredRecords, subTarget, countExcusedAsPresent],
  )

  const filteredHistory = useMemo(() => {
    return monthFilteredRecords.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false
      if (fromDate && r.date < fromDate) return false
      if (toDate && r.date > toDate) return false
      return true
    })
  }, [monthFilteredRecords, statusFilter, fromDate, toDate])

  const hasFilters = statusFilter !== 'all' || selectedMonth !== 'all' || Boolean(fromDate) || Boolean(toDate)

  const filterTabs: Array<{ id: HistoryFilterStatus; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'present', label: 'Present' },
    { id: 'absent', label: 'Absent' },
    { id: 'excused', label: 'Excused' },
    { id: 'cancelled', label: 'Cancelled' },
    { id: 'holiday', label: 'Holiday' },
  ]

  // Proportions for simple trend bar
  const barTotal = Math.max(1, rawPresentCount + summary.absentCount + summary.excusedCount + summary.cancelledCount)
  const presentPct = (rawPresentCount / barTotal) * 100
  const excusedPct = (summary.excusedCount / barTotal) * 100
  const absentPct = (summary.absentCount / barTotal) * 100
  const cancelledPct = (summary.cancelledCount / barTotal) * 100

  return (
    <div className="flex flex-col gap-4">
      {/* Back button */}
      <div className="flex items-center justify-between gap-2">
        <GlassButton variant="secondary" size="sm" onClick={onBack}>
          <ArrowLeft size={14} /> Back to Attendance
        </GlassButton>
        {loading && (
          <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
            Syncing records…
          </span>
        )}
      </div>

      {fetchError && (
        <div
          className="px-3 py-2 rounded-xl text-xs border"
          style={{
            background: 'rgba(245, 158, 11, 0.1)',
            borderColor: 'rgba(245, 158, 11, 0.25)',
            color: '#b45309',
          }}
        >
          {fetchError}
        </div>
      )}

      {/* Subject Info Header Card */}
      <div className="glass rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span
                className="px-2 py-0.5 rounded-lg text-[11px] font-bold tracking-wide"
                style={{
                  background: 'var(--accent-dim)',
                  color: 'var(--accent)',
                }}
              >
                {subject.code}
              </span>
              {semesterName && (
                <span
                  className="px-2 py-0.5 rounded-lg text-[11px] font-medium glass-subtle"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {semesterName}
                </span>
              )}
              <span className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                Target: {subTarget}%
              </span>
            </div>
            <h2 className="text-lg font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
              {subject.name}
            </h2>
            {subject.facultyName && (
              <p className="text-xs mt-1 flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <UserIcon size={12} /> Faculty: {subject.facultyName}
              </p>
            )}
          </div>

          <div className="text-right shrink-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-faint)' }}>
              Attendance
            </p>
            <p
              className={cn(
                'text-2xl font-bold tabular-nums',
                summary.totalCountedClasses === 0
                  ? ''
                  : summary.belowTarget
                    ? 'text-rose-600'
                    : 'text-emerald-600',
              )}
              style={summary.totalCountedClasses === 0 ? { color: 'var(--text-primary)' } : undefined}
            >
              {summary.totalCountedClasses > 0 ? `${summary.percentage}%` : '—'}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {summary.attendedCount} / {summary.totalCountedClasses} counted
            </p>
          </div>
        </div>

        {/* Visual Attendance Breakdown Bar */}
        {subjectRecords.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-1">
            <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-black/5 dark:bg-white/10">
              {presentPct > 0 && (
                <div style={{ width: `${presentPct}%` }} className="bg-emerald-500 h-full" title={`Present: ${rawPresentCount}`} />
              )}
              {excusedPct > 0 && (
                <div style={{ width: `${excusedPct}%` }} className="bg-blue-500 h-full" title={`Excused: ${summary.excusedCount}`} />
              )}
              {absentPct > 0 && (
                <div style={{ width: `${absentPct}%` }} className="bg-rose-500 h-full" title={`Absent: ${summary.absentCount}`} />
              )}
              {cancelledPct > 0 && (
                <div style={{ width: `${cancelledPct}%` }} className="bg-slate-400 h-full" title={`Cancelled: ${summary.cancelledCount}`} />
              )}
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
              Total scheduled: <b>{totalScheduled}</b> · Cancelled &amp; holidays are excluded from the percentage denominator.
              {countExcusedAsPresent ? ' Excused absences count as present per policy.' : ''}
            </p>
            {summary.totalCountedClasses > 0 && (
              <p
                className={cn(
                  'text-xs font-medium',
                  summary.belowTarget ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400',
                )}
              >
                {summary.belowTarget
                  ? summary.impossibilityReason ??
                    `Attend ${summary.classesNeededToReachTarget} consecutive class(es) to reach ${subTarget}%.`
                  : `You can miss up to ${summary.canSkipSafelyCount} more class(es) while staying above ${subTarget}%.`}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Month-wise Navigation & Monthly Stats */}
      {availableMonths.length > 0 && (
        <div className="glass rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (selectedMonth === 'all') {
                  setSelectedMonth(availableMonths[0])
                } else {
                  const idx = availableMonths.indexOf(selectedMonth)
                  if (idx < availableMonths.length - 1) setSelectedMonth(availableMonths[idx + 1])
                }
              }}
              disabled={selectedMonth !== 'all' && availableMonths.indexOf(selectedMonth) >= availableMonths.length - 1}
              className="p-1.5 rounded-lg glass-subtle disabled:opacity-40"
              aria-label="Older month"
            >
              <ChevronLeft size={14} />
            </button>
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-2.5 py-1 rounded-xl border text-xs font-semibold bg-transparent"
              style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              aria-label="Select month"
            >
              <option value="all">All Months</option>
              {availableMonths.map((ym) => (
                <option key={ym} value={ym}>
                  {ym}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => {
                if (selectedMonth === 'all') return
                const idx = availableMonths.indexOf(selectedMonth)
                if (idx <= 0) setSelectedMonth('all')
                else setSelectedMonth(availableMonths[idx - 1])
              }}
              disabled={selectedMonth === 'all'}
              className="p-1.5 rounded-lg glass-subtle disabled:opacity-40"
              aria-label="Newer month"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {selectedMonth === 'all' ? 'Overall' : selectedMonth}:{' '}
            <b>{monthlySummary.totalCountedClasses > 0 ? `${monthlySummary.percentage}%` : '—'}</b> ·{' '}
            {monthlySummary.attendedCount}/{monthlySummary.totalCountedClasses} attended ·{' '}
            {monthlySummary.absentCount} absent
          </p>
        </div>
      )}

      {/* Attendance Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
            Present
          </p>
          <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: 'var(--text-primary)' }}>
            {rawPresentCount}
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
            Absent
          </p>
          <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: 'var(--text-primary)' }}>
            {summary.absentCount}
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
            Excused
          </p>
          <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: 'var(--text-primary)' }}>
            {summary.excusedCount}
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Cancelled
          </p>
          <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: 'var(--text-primary)' }}>
            {summary.cancelledCount}
          </p>
        </div>
        <div className="glass rounded-2xl p-3.5 col-span-2 sm:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
            {pendingCount > 0 ? 'Pending' : 'Scheduled'}
          </p>
          <p className="text-xl font-bold tabular-nums mt-0.5" style={{ color: 'var(--text-primary)' }}>
            {pendingCount > 0 ? pendingCount : totalScheduled}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="glass rounded-2xl p-3.5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <Filter size={13} /> Filter History
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all')
                setSelectedMonth('all')
                setFromDate('')
                setToDate('')
              }}
              className="text-xs font-medium text-[#007AFF] hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {filterTabs.map((tab) => {
            const active = statusFilter === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border',
                  active
                    ? 'bg-[#007AFF] text-white border-[#007AFF]'
                    : 'glass-subtle hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                )}
                style={active ? undefined : { color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            From Date
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border text-xs bg-transparent"
              style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            To Date
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border text-xs bg-transparent"
              style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
          </label>
        </div>
      </div>

      {/* Date-wise Attendance History */}
      {filteredHistory.length === 0 ? (
        <EmptyState
          icon="📅"
          title={subjectRecords.length === 0 ? 'No attendance records yet' : 'No matching attendance records'}
          description={
            subjectRecords.length === 0
              ? 'Recorded classes for this subject will appear here chronologically.'
              : 'Try adjusting the status or date range filters above.'
          }
        />
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block glass rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr
                    className="text-[11px] font-bold uppercase tracking-wider"
                    style={{ color: 'var(--text-faint)', borderBottom: '1px solid var(--border)' }}
                  >
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Day</th>
                    <th className="py-3 px-4">Class Time</th>
                    <th className="py-3 px-4">Faculty / Room</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Recorded</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.map((rec) => {
                    const badge = STATUS_BADGE_STYLES[rec.status] ?? STATUS_BADGE_STYLES.pending
                    return (
                      <tr
                        key={rec._id}
                        onClick={() => setSelectedRecord(rec)}
                        className="text-xs transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04] cursor-pointer"
                        style={{ borderBottom: '1px solid var(--border-subtle)' }}
                      >
                        <td className="py-3 px-4 font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                          {formatDisplayDate(rec.date)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap" style={{ color: 'var(--text-secondary)' }}>
                          {formatDayName(rec.date)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {formatClassTime(rec.startTime, rec.endTime)}
                        </td>
                        <td className="py-3 px-4" style={{ color: 'var(--text-secondary)' }}>
                          {rec.facultyName || subject.facultyName || rec.sessionLabel || 'Session 1'}
                          {rec.roomNumber ? ` · Room ${rec.roomNumber}` : ''}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={cn('inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border', badge.className)}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap" style={{ color: 'var(--text-faint)' }}>
                          {formatRecordedAt(rec.confirmedAt ?? rec.createdAt)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="md:hidden flex flex-col gap-2.5">
            {filteredHistory.map((rec) => {
              const badge = STATUS_BADGE_STYLES[rec.status] ?? STATUS_BADGE_STYLES.pending
              return (
                <button
                  key={rec._id}
                  type="button"
                  onClick={() => setSelectedRecord(rec)}
                  className="glass rounded-2xl p-3.5 flex flex-col gap-2 text-left w-full"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                      <Calendar size={13} style={{ color: 'var(--accent)' }} />
                      <span>{formatDisplayDate(rec.date)}</span>
                      <span style={{ color: 'var(--text-faint)' }}>({formatDayName(rec.date)})</span>
                    </div>
                    <span className={cn('inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border', badge.className)}>
                      {badge.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span className="flex items-center gap-1 tabular-nums">
                      <Clock size={12} /> {formatClassTime(rec.startTime, rec.endTime)}
                    </span>
                    <span>
                      {rec.facultyName || subject.facultyName || rec.sessionLabel || 'Session 1'}
                      {rec.roomNumber ? ` · Room ${rec.roomNumber}` : ''}
                    </span>
                  </div>
                  {(rec.confirmedAt || rec.createdAt) && (
                    <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                      Recorded: {formatRecordedAt(rec.confirmedAt ?? rec.createdAt)}
                    </p>
                  )}
                </button>
              )
            })}
          </div>
        </>
      )}

      {/* Individual Class Record Detail Modal */}
      <Modal
        isOpen={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title="Class Attendance Details"
        size="sm"
      >
        {selectedRecord && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                {subject.code} · {subject.name}
              </span>
              <span
                className={cn(
                  'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border',
                  (STATUS_BADGE_STYLES[selectedRecord.status] ?? STATUS_BADGE_STYLES.pending).className,
                )}
              >
                {(STATUS_BADGE_STYLES[selectedRecord.status] ?? STATUS_BADGE_STYLES.pending).label}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 glass-subtle rounded-xl p-3">
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Date &amp; Day</p>
                <p className="font-medium mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {formatDisplayDate(selectedRecord.date)} ({formatDayName(selectedRecord.date)})
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Class Timing</p>
                <p className="font-medium mt-0.5 tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {formatClassTime(selectedRecord.startTime, selectedRecord.endTime)}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Faculty</p>
                <p className="font-medium mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {selectedRecord.facultyName || subject.facultyName || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Room</p>
                <p className="font-medium mt-0.5 flex items-center gap-1" style={{ color: 'var(--text-primary)' }}>
                  <MapPin size={11} /> {selectedRecord.roomNumber || '—'}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Session</p>
                <p className="font-medium mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {selectedRecord.sessionLabel || 'Session 1'}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Recorded</p>
                <p className="font-medium mt-0.5" style={{ color: 'var(--text-primary)' }}>
                  {formatRecordedAt(selectedRecord.confirmedAt ?? selectedRecord.createdAt)}
                </p>
              </div>
            </div>
            {selectedRecord.note && (
              <p className="text-xs px-1" style={{ color: 'var(--text-muted)' }}>
                Note: {selectedRecord.note}
              </p>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
