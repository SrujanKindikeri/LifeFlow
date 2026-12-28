'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Ban,
  Calendar,
  CalendarOff,
  CheckCircle2,
  Clock,
  FileCheck2,
  MapPin,
  UserCheck,
  XCircle,
} from 'lucide-react'
import {
  computeDailyAttendanceSummary,
  formatRemainingCountdown,
} from '@/lib/academic/daily-attendance-summary'

type AttendanceStatusValue = 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave'

const ATTENDANCE_STATUS_OPTIONS: Array<{
  value: AttendanceStatusValue
  label: string
  activeClass: string
  idleClass: string
}> = [
  {
    value: 'present',
    label: 'Present',
    activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
    idleClass:
      'bg-emerald-50/70 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800/50 dark:hover:bg-emerald-950/50',
  },
  {
    value: 'duty_leave',
    label: 'Duty Leave (DL)',
    activeClass: 'bg-gradient-to-r from-blue-600 to-purple-600 text-white border-indigo-600 shadow-sm',
    idleClass:
      'bg-indigo-50/80 text-indigo-700 border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/30 dark:text-indigo-300 dark:border-indigo-800/50 dark:hover:bg-indigo-950/50',
  },
  {
    value: 'absent',
    label: 'Absent',
    activeClass: 'bg-red-600 text-white border-red-600 shadow-sm',
    idleClass:
      'bg-red-50/70 text-red-700 border-red-200 hover:bg-red-100 dark:bg-red-950/30 dark:text-red-300 dark:border-red-800/50 dark:hover:bg-red-950/50',
  },
  {
    value: 'excused',
    label: 'Excused',
    activeClass: 'bg-blue-600 text-white border-blue-600 shadow-sm',
    idleClass:
      'bg-blue-50/70 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-800/50 dark:hover:bg-blue-950/50',
  },
  {
    value: 'cancelled',
    label: 'Cancelled',
    activeClass: 'bg-slate-600 text-white border-slate-600 shadow-sm',
    idleClass:
      'bg-slate-100/80 text-slate-700 border-slate-200 hover:bg-slate-200/80 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-800',
  },
  {
    value: 'holiday',
    label: 'Holiday',
    activeClass: 'bg-purple-600 text-white border-purple-600 shadow-sm',
    idleClass:
      'bg-purple-50/70 text-purple-700 border-purple-200 hover:bg-purple-100 dark:bg-purple-950/30 dark:text-purple-300 dark:border-purple-800/50 dark:hover:bg-purple-950/50',
  },
]

interface DailySubjectClass {
  entryId: string
  subjectCode: string
  subjectName: string
  facultyName: string | null
  roomNumber: string | null
  startTime: string
  endTime: string
  status: AttendanceStatusValue | 'pending'
  confirmedAt: string | null
  source: string | null
}

interface DailyAttendanceView {
  studentName: string
  date: string
  timezone: string
  deadlineAt: string
  deadlineLabel: string
  deadlinePassed: boolean
  remainingMs: number
  confirmedCount: number
  totalCount: number
  allConfirmed: boolean
  classes: DailySubjectClass[]
}

function formatDisplayDate(dateYmd: string): string {
  const [y, m, d] = dateYmd.split('-').map(Number)
  if (!y || !m || !d) return dateYmd
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function formatStatusLabel(status: AttendanceStatusValue): string {
  return ATTENDANCE_STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status
}

function StatusBadge({ status }: { status: DailySubjectClass['status'] }) {
  switch (status) {
    case 'present':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 size={13} /> Present
        </span>
      )
    case 'absent':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-red-500/15 text-red-700 dark:text-red-300">
          <XCircle size={13} /> Absent
        </span>
      )
    case 'excused':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300">
          <FileCheck2 size={13} /> Excused
        </span>
      )
    case 'duty_leave':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-gradient-to-r from-blue-500/15 to-purple-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
          <FileCheck2 size={13} /> Duty Leave (DL)
        </span>
      )
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-500/15 text-slate-700 dark:text-slate-300">
          <Ban size={13} /> Cancelled
        </span>
      )
    case 'holiday':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300">
          <CalendarOff size={13} /> Holiday
        </span>
      )
    default:
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
          Pending
        </span>
      )
  }
}

export function DailyAttendanceTodayClient() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token')?.trim() ?? ''

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [view, setView] = useState<DailyAttendanceView | null>(null)
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [remainingMs, setRemainingMs] = useState<number>(0)

  const loadAttendance = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = token ? `?token=${encodeURIComponent(token)}` : ''
      const res = await fetch(`/api/academic/attendance/today${qs}`, { cache: 'no-store' })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.attendance) {
        setError(data?.error ?? 'This attendance link is invalid or has expired.')
        setView(null)
        return
      }
      setView(data.attendance)
      setRemainingMs(data.attendance.remainingMs ?? 0)
    } catch {
      setError('Unable to load today’s timetable. Please check your connection.')
    } finally {
      setLoading(false)
    }
  }, [token])

  useEffect(() => {
    void loadAttendance()
  }, [loadAttendance])

  useEffect(() => {
    if (!view || view.deadlinePassed) return
    const timer = setInterval(() => {
      const left = Math.max(0, new Date(view.deadlineAt).getTime() - Date.now())
      setRemainingMs(left)
      if (left === 0) {
        setView((prev) => (prev ? { ...prev, deadlinePassed: true, remainingMs: 0 } : prev))
      }
    }, 15_000)
    return () => clearInterval(timer)
  }, [view])

  async function markClass(entryId: string, status: AttendanceStatusValue) {
    if (busyEntryId || !view || view.deadlinePassed) return
    setBusyEntryId(entryId)
    setFeedback(null)
    try {
      const res = await fetch('/api/academic/attendance/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timetableEntryId: entryId,
          status,
          ...(token ? { token } : {}),
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setFeedback({ type: 'error', text: data?.error ?? 'Could not save attendance.' })
        return
      }
      if (data?.attendance) {
        setView(data.attendance)
      }
      setFeedback({
        type: 'success',
        text: `${data?.updated?.subjectName ?? 'Class'} marked ${formatStatusLabel(status)}.`,
      })
    } catch {
      setFeedback({ type: 'error', text: 'Network error while saving attendance.' })
    } finally {
      setBusyEntryId(null)
    }
  }

  if (loading) {
    return (
      <div className="w-full max-w-2xl rounded-2xl border border-black/10 bg-white/85 dark:bg-slate-900/85 p-6 shadow-sm space-y-3">
        <div className="h-6 w-48 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
        <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      </div>
    )
  }

  if (error || !view) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white/90 dark:bg-slate-900/90 p-6 shadow-sm text-center space-y-3">
        <AlertTriangle className="mx-auto text-red-500" size={32} />
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">Attendance Link Unavailable</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{error ?? 'Invalid or expired link.'}</p>
      </div>
    )
  }

  const summary = computeDailyAttendanceSummary(view.classes)

  return (
    <div className="w-full max-w-2xl space-y-4">
      <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              {view.deadlinePassed ? "Today's Attendance Completed" : 'LifeFlow Daily Attendance'}
            </p>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              {view.deadlinePassed
                ? `Today's Attendance — ${formatDisplayDate(view.date)}`
                : `${view.studentName}'s Timetable`}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-1">
              <Calendar size={13} /> {view.date} · {summary.confirmedCount}/{summary.totalCount} confirmed ({summary.confirmationPct}%)
            </p>
          </div>
          <div className="text-right">
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${
                view.deadlinePassed
                  ? summary.pendingCount === 0
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
              }`}
            >
              <Clock size={12} />
              {view.deadlinePassed
                ? `Closed (${view.deadlineLabel} IST)`
                : `${formatRemainingCountdown(remainingMs)} · Until ${view.deadlineLabel} IST`}
            </span>
          </div>
        </div>

        {view.deadlinePassed && (
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="rounded-xl bg-slate-100/80 dark:bg-slate-800/70 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-slate-500">Total Classes</p>
              <p className="text-base font-bold text-slate-900 dark:text-white tabular-nums">{summary.totalCount}</p>
            </div>
            <div className="rounded-xl bg-emerald-500/10 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">Present</p>
              <p className="text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">{summary.presentCount}</p>
            </div>
            <div className="rounded-xl bg-red-500/10 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-red-700 dark:text-red-300">Absent</p>
              <p className="text-base font-bold text-red-700 dark:text-red-300 tabular-nums">{summary.absentCount}</p>
            </div>
            <div className="rounded-xl bg-blue-500/10 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-blue-700 dark:text-blue-300">Excused</p>
              <p className="text-base font-bold text-blue-700 dark:text-blue-300 tabular-nums">{summary.excusedCount}</p>
            </div>
            <div className="rounded-xl bg-slate-500/10 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-300">Cancelled</p>
              <p className="text-base font-bold text-slate-700 dark:text-slate-200 tabular-nums">{summary.cancelledCount}</p>
            </div>
            <div className="rounded-xl bg-purple-500/10 px-3 py-2">
              <p className="text-[10px] font-semibold uppercase text-purple-700 dark:text-purple-300">
                {summary.pendingCount > 0 ? 'Pending / Not Confirmed' : 'Holiday'}
              </p>
              <p className="text-base font-bold text-purple-700 dark:text-purple-300 tabular-nums">
                {summary.pendingCount > 0 ? summary.pendingCount : summary.holidayCount}
              </p>
            </div>
          </div>
        )}

        {view.deadlinePassed && summary.pendingCount > 0 && (
          <div className="mt-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            Confirmation closed at {view.deadlineLabel} IST. {summary.pendingCount} unconfirmed class(es) remain marked as Pending / Not Confirmed (read-only).
          </div>
        )}

        {view.allConfirmed && (
          <div className="mt-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 size={15} /> All classes for today have been confirmed (100%).
          </div>
        )}

        {feedback && (
          <div
            className={`mt-3 rounded-xl px-3 py-2 text-xs font-medium border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/50 dark:text-emerald-200'
                : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800/50 dark:text-red-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {view.classes.length === 0 ? (
        <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white/85 dark:bg-slate-900/85 p-8 text-center text-sm text-slate-500">
          No classes are scheduled for today ({view.date}).
        </div>
      ) : (
        <div className="space-y-3">
          {view.classes.map((cls) => {
            const isBusy = busyEntryId === cls.entryId
            return (
              <div
                key={cls.entryId}
                className="rounded-2xl border border-black/10 dark:border-white/10 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md p-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">{cls.subjectName}</h2>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {cls.subjectCode}
                    </span>
                    <StatusBadge status={cls.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Clock size={12} /> {cls.startTime} – {cls.endTime}
                    </span>
                    {cls.facultyName && (
                      <span className="inline-flex items-center gap-1">
                        <UserCheck size={12} /> {cls.facultyName}
                      </span>
                    )}
                    {cls.roomNumber && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} /> Room {cls.roomNumber}
                      </span>
                    )}
                  </div>
                </div>

                {!view.deadlinePassed && (
                  <div
                    role="group"
                    aria-label={`Attendance status for ${cls.subjectName}`}
                    className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 shrink-0"
                  >
                    {ATTENDANCE_STATUS_OPTIONS.map((opt) => {
                      const isSelected = cls.status === opt.value
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={isSelected}
                          disabled={isBusy || isSelected}
                          onClick={() => {
                            if (!isSelected) {
                              void markClass(cls.entryId, opt.value)
                            }
                          }}
                          className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap disabled:cursor-default ${
                            isSelected
                              ? opt.activeClass
                              : `${opt.idleClass} disabled:opacity-45`
                          }`}
                        >
                          {isBusy && !isSelected ? opt.label : isSelected ? `✓ ${opt.label}` : opt.label}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
