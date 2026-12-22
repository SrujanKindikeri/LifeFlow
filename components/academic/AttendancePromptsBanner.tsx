'use client'

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Clock, MapPin, UserCheck } from 'lucide-react'
import {
  computeDailyAttendanceSummary,
  formatRemainingCountdown,
  type DailyAttendanceStatus,
} from '@/lib/academic/daily-attendance-summary'

type MarkableStatus = 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday'

interface TodayClassItem {
  _id: string
  timetableEntryId?: string
  subjectId?: string | null
  semesterId?: string | null
  subjectCode: string
  subjectName?: string
  facultyName?: string | null
  startTime: string
  endTime: string
  classType: 'L' | 'P' | 'T'
  roomNumber?: string | null
  status?: DailyAttendanceStatus
}

const STATUS_BADGE: Record<DailyAttendanceStatus, { label: string; cls: string }> = {
  present: { label: 'Present', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  absent: { label: 'Absent', cls: 'bg-red-500/15 text-red-700 dark:text-red-300' },
  excused: { label: 'Excused', cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' },
  cancelled: { label: 'Cancelled', cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300' },
  holiday: { label: 'Holiday', cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300' },
  pending: { label: 'Pending', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
}

const STATUS_BUTTONS: Array<{ value: MarkableStatus; label: string; activeCls: string }> = [
  { value: 'present', label: 'Present', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'absent', label: 'Absent', activeCls: 'bg-red-600 text-white border-red-600' },
  { value: 'excused', label: 'Excused', activeCls: 'bg-blue-600 text-white border-blue-600' },
  { value: 'cancelled', label: 'Cancelled', activeCls: 'bg-slate-600 text-white border-slate-600' },
  { value: 'holiday', label: 'Holiday', activeCls: 'bg-purple-600 text-white border-purple-600' },
]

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

export function AttendancePromptsBanner({
  onUpdated,
}: {
  onUpdated?: () => Promise<void>
}) {
  const [date, setDate] = useState<string>('')
  const [deadlineAt, setDeadlineAt] = useState<string | null>(null)
  const [deadlineLabel, setDeadlineLabel] = useState<string>('6:30 PM IST')
  const [deadlinePassed, setDeadlinePassed] = useState<boolean>(false)
  const [remainingMs, setRemainingMs] = useState<number>(0)
  const [todaysClasses, setTodaysClasses] = useState<TodayClassItem[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const loadTodaysSchedule = useCallback(async () => {
    try {
      const res = await fetch('/api/academic/attendance/prompts', { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setDate(d.date ?? '')
      setDeadlineAt(d.deadlineAt ?? null)
      setDeadlineLabel(d.deadlineLabel ?? '6:30 PM IST')
      setDeadlinePassed(Boolean(d.deadlinePassed))
      setRemainingMs(Number(d.remainingMs ?? 0))
      setTodaysClasses(Array.isArray(d.todaysClasses) ? d.todaysClasses : [])
    } catch {
      // ignore offline
    }
  }, [])

  useEffect(() => {
    void loadTodaysSchedule()
  }, [loadTodaysSchedule])

  useEffect(() => {
    if (!deadlineAt || deadlinePassed) return
    const timer = setInterval(() => {
      const left = Math.max(0, new Date(deadlineAt).getTime() - Date.now())
      setRemainingMs(left)
      if (left === 0) {
        setDeadlinePassed(true)
      }
    }, 15_000)
    return () => clearInterval(timer)
  }, [deadlineAt, deadlinePassed])

  async function markClass(cls: TodayClassItem, status: MarkableStatus) {
    if (deadlinePassed || busyId || !cls.subjectId || !cls.semesterId || !date) return
    const key = cls.timetableEntryId ?? cls._id
    setBusyId(key)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/academic/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: cls.subjectId,
          semesterId: cls.semesterId,
          timetableEntryId: key,
          date,
          sessionLabel: `${cls.startTime}-${cls.endTime} (${cls.classType})`,
          status,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        if (data?.deadlinePassed) setDeadlinePassed(true)
        setErrorMsg(data?.error ?? 'Failed to save attendance.')
        return
      }
      await loadTodaysSchedule()
      if (onUpdated) await onUpdated()
    } catch {
      setErrorMsg('Network error while saving attendance.')
    } finally {
      setBusyId(null)
    }
  }

  if (todaysClasses.length === 0) return null

  const summary = computeDailyAttendanceSummary(todaysClasses)

  return (
    <div className="glass rounded-2xl p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
            {deadlinePassed
              ? `Today's Attendance Completed${date ? ` — ${formatDisplayDate(date)}` : ''}`
              : "Today's Attendance Confirmation"}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {summary.confirmedCount}/{summary.totalCount} confirmed ({summary.confirmationPct}%)
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            deadlinePassed
              ? summary.pendingCount === 0
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
              : 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
          }`}
        >
          <Clock size={12} />
          {deadlinePassed
            ? `Closed (${deadlineLabel})`
            : `${formatRemainingCountdown(remainingMs)} · Closes ${deadlineLabel}`}
        </span>
      </div>

      {deadlinePassed && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <div className="rounded-xl glass-subtle px-3 py-2">
            <span className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-faint)' }}>Total</span>
            <p className="font-bold tabular-nums" style={{ color: 'var(--text-primary)' }}>{summary.totalCount}</p>
          </div>
          <div className="rounded-xl bg-emerald-500/10 px-3 py-2">
            <span className="text-[10px] uppercase font-semibold text-emerald-700 dark:text-emerald-300">Present</span>
            <p className="font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{summary.presentCount}</p>
          </div>
          <div className="rounded-xl bg-red-500/10 px-3 py-2">
            <span className="text-[10px] uppercase font-semibold text-red-700 dark:text-red-300">Absent</span>
            <p className="font-bold tabular-nums text-red-700 dark:text-red-300">{summary.absentCount}</p>
          </div>
          <div className="rounded-xl bg-blue-500/10 px-3 py-2">
            <span className="text-[10px] uppercase font-semibold text-blue-700 dark:text-blue-300">Excused</span>
            <p className="font-bold tabular-nums text-blue-700 dark:text-blue-300">{summary.excusedCount}</p>
          </div>
          <div className="rounded-xl bg-slate-500/10 px-3 py-2">
            <span className="text-[10px] uppercase font-semibold text-slate-600 dark:text-slate-300">Cancelled</span>
            <p className="font-bold tabular-nums text-slate-700 dark:text-slate-200">{summary.cancelledCount}</p>
          </div>
          <div className="rounded-xl bg-purple-500/10 px-3 py-2">
            <span className="text-[10px] uppercase font-semibold text-purple-700 dark:text-purple-300">
              {summary.pendingCount > 0 ? 'Pending' : 'Holiday'}
            </span>
            <p className="font-bold tabular-nums text-purple-700 dark:text-purple-300">
              {summary.pendingCount > 0 ? summary.pendingCount : summary.holidayCount}
            </p>
          </div>
        </div>
      )}

      {deadlinePassed && summary.pendingCount === 0 && (
        <div className="rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
          <CheckCircle2 size={14} /> Confirmation: 100% — All today&apos;s classes are confirmed.
        </div>
      )}

      {errorMsg && (
        <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>
      )}

      <div className="flex flex-col gap-2">
        {todaysClasses.map((cls) => {
          const status = cls.status ?? 'pending'
          const badge = STATUS_BADGE[status] ?? STATUS_BADGE.pending
          const key = cls.timetableEntryId ?? cls._id
          const isBusy = busyId === key
          return (
            <div
              key={key}
              className="rounded-xl glass-subtle p-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    {cls.subjectName ?? cls.subjectCode}
                  </span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-black/5 dark:bg-white/10" style={{ color: 'var(--text-secondary)' }}>
                    {cls.subjectCode}
                  </span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badge.cls}`}>
                    {badge.label}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  <span className="tabular-nums">{cls.startTime}–{cls.endTime}</span>
                  {cls.facultyName && (
                    <span className="inline-flex items-center gap-1">
                      <UserCheck size={11} /> {cls.facultyName}
                    </span>
                  )}
                  {cls.roomNumber && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={11} /> Room {cls.roomNumber}
                    </span>
                  )}
                </div>
              </div>

              {!deadlinePassed && (
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {STATUS_BUTTONS.map((btn) => {
                    const selected = status === btn.value
                    return (
                      <button
                        key={btn.value}
                        type="button"
                        disabled={isBusy || selected}
                        onClick={() => void markClass(cls, btn.value)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                          selected
                            ? btn.activeCls
                            : 'glass-subtle hover:bg-black/[0.04] dark:hover:bg-white/[0.08]'
                        }`}
                        style={selected ? undefined : { color: 'var(--text-secondary)', borderColor: 'var(--border)' }}
                      >
                        {selected ? `✓ ${btn.label}` : btn.label}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
