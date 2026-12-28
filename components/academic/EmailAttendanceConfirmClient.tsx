'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { CheckCircle2, Clock, AlertTriangle, XCircle, Calendar } from 'lucide-react'

type AttendanceStatusValue = 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave'

const STATUS_OPTIONS: Array<{ value: AttendanceStatusValue; label: string }> = [
  { value: 'present', label: 'Present' },
  { value: 'duty_leave', label: 'Duty Leave (DL)' },
  { value: 'absent', label: 'Absent' },
  { value: 'excused', label: 'Excused' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'holiday', label: 'Holiday' },
]

function formatStatusLabel(status: AttendanceStatusValue): string {
  return STATUS_OPTIONS.find((o) => o.value === status)?.label ?? status
}

interface DailyClassRow {
  entryId: string
  subjectCode: string
  subjectName: string
  startTime: string
  endTime: string
  facultyName: string | null
  roomNumber: string | null
  status: AttendanceStatusValue | 'not_marked' | 'expired'
  submittedAt: string | null
  isSelected: boolean
}

interface TokenInspection {
  valid: true
  subjectCode: string
  subjectName: string
  date: string
  startTime: string
  endTime: string
  facultyName: string | null
  roomNumber: string | null
  permittedAction: 'present' | 'absent' | 'choose'
  alreadyUsed: boolean
  usedStatus: AttendanceStatusValue | null
  deadlinePassed: boolean
  deadlineLabel: string
  currentStatus: string | null
  submittedAt: string | null
  dailyTimetable: DailyClassRow[]
}

function StatusPill({ status }: { status: DailyClassRow['status'] }) {
  switch (status) {
    case 'present':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
          Present ✓
        </span>
      )
    case 'absent':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-500/15 text-red-700 dark:text-red-300">
          Absent ✕
        </span>
      )
    case 'excused':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300">
          Excused
        </span>
      )
    case 'duty_leave':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-gradient-to-r from-blue-500/15 to-purple-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
          Duty Leave (DL)
        </span>
      )
    case 'cancelled':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
          Cancelled
        </span>
      )
    case 'holiday':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300">
          Holiday
        </span>
      )
    case 'expired':
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-600 dark:text-slate-300">
          Expired
        </span>
      )
    default:
      return (
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
          Not Marked
        </span>
      )
  }
}

export function EmailAttendanceConfirmClient() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token') ?? ''

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<TokenInspection | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<AttendanceStatusValue>('present')
  const [submitting, setSubmitting] = useState(false)
  const [confirmedStatus, setConfirmedStatus] = useState<AttendanceStatusValue | null>(null)
  const [submittedAt, setSubmittedAt] = useState<string | null>(null)
  const [correctionMode, setCorrectionMode] = useState(false)

  useEffect(() => {
    if (!token) {
      setError('Missing attendance confirmation token.')
      setLoading(false)
      return
    }

    let cancelled = false
    async function inspect() {
      try {
        const res = await fetch(
          `/api/academic/attendance/email-action?token=${encodeURIComponent(token)}`,
          { cache: 'no-store' },
        )
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok || !data?.attendance) {
          setError(data?.error ?? 'This attendance link is invalid or expired.')
          return
        }
        const att = data.attendance as TokenInspection
        setInfo(att)
        if (att.currentStatus === 'absent' || att.permittedAction === 'absent') {
          setSelectedStatus('absent')
        } else {
          setSelectedStatus('present')
        }
        if (att.submittedAt) setSubmittedAt(att.submittedAt)
      } catch {
        if (!cancelled) setError('Unable to reach LifeFlow server. Please try again.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void inspect()
    return () => {
      cancelled = true
    }
  }, [token])

  async function handleConfirm(isCorrection = false) {
    if (!info || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/academic/attendance/email-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          status: selectedStatus,
          allowCorrection: isCorrection,
        }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error ?? 'Failed to record attendance.')
        return
      }
      setConfirmedStatus(selectedStatus)
      setSubmittedAt(data?.attendance?.submittedAt ?? new Date().toISOString())
      setCorrectionMode(false)
      setInfo((prev) =>
        prev
          ? {
              ...prev,
              alreadyUsed: true,
              usedStatus: selectedStatus,
              currentStatus: selectedStatus,
              dailyTimetable: prev.dailyTimetable.map((row) =>
                row.isSelected ? { ...row, status: selectedStatus } : row,
              ),
            }
          : prev,
      )
    } catch {
      setError('Network error while submitting attendance. Please retry.')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="w-full max-w-lg rounded-2xl border border-black/10 bg-white dark:bg-slate-900 p-6 shadow-sm text-center text-sm text-slate-500">
        Verifying your attendance link...
      </div>
    )
  }

  if (!info) {
    return (
      <div className="w-full max-w-lg rounded-2xl border border-red-500/20 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-3 text-center">
        <XCircle className="mx-auto text-red-500" size={36} />
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">
          Invalid Attendance Link
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {error ?? 'This link is no longer valid.'}
        </p>
        <Link
          href="/app/academic"
          className="inline-block rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200"
        >
          Open LifeFlow
        </Link>
      </div>
    )
  }

  const effectiveStatus = confirmedStatus ?? (info.alreadyUsed ? info.usedStatus : null)

  return (
    <div className="w-full max-w-lg space-y-4">
      {/* Selected Class Confirmation Card */}
      <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
            LifeFlow Academic Attendance
          </p>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white mt-1">
            {info.subjectName} ({info.subjectCode})
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 flex items-center gap-1.5">
            <Clock size={14} /> {info.date} · {info.startTime} – {info.endTime}
          </p>
          {(info.facultyName || info.roomNumber) && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {[info.facultyName ? `Faculty: ${info.facultyName}` : null, info.roomNumber ? `Room: ${info.roomNumber}` : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>

        {info.deadlinePassed ? (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 p-4 text-sm text-red-800 dark:text-red-200 flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Attendance submission is closed for today. The deadline was {info.deadlineLabel}.
              </p>
              <p className="text-xs mt-1 opacity-90">
                Existing attendance records are preserved. Corrections after {info.deadlineLabel} require LifeFlow Attendance Manager.
              </p>
            </div>
          </div>
        ) : effectiveStatus && !correctionMode ? (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 space-y-2 text-center">
            <CheckCircle2 className="mx-auto text-emerald-600" size={32} />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Attendance Recorded Successfully
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-200">
              Subject: <strong>{info.subjectCode}</strong> · Status:{' '}
              <strong>{formatStatusLabel(effectiveStatus as AttendanceStatusValue)}</strong>
            </p>
            {submittedAt && (
              <p className="text-xs text-slate-500">
                Submitted at {new Date(submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            )}
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Your attendance has been updated in LifeFlow.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedStatus(
                    (effectiveStatus as AttendanceStatusValue) || 'present',
                  )
                  setCorrectionMode(true)
                }}
                className="rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-black/[0.04]"
              >
                Change Selection Before {info.deadlineLabel}
              </button>
              <Link
                href="/app/academic"
                className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Open Academic Manager
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div>
              <p className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                Select Attendance Status
              </p>
              <div className="flex flex-wrap gap-2">
                {STATUS_OPTIONS.map((opt) => {
                  const active = selectedStatus === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedStatus(opt.value)}
                      className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all ${
                        active
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                      }`}
                    >
                      {active ? `✓ ${opt.label}` : opt.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirm(correctionMode)}
              className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : correctionMode
                  ? `Update to ${formatStatusLabel(selectedStatus)}`
                  : `Confirm ${formatStatusLabel(selectedStatus)}`}
            </button>

            <p className="text-[11px] text-center text-slate-500">
              Active until {info.deadlineLabel} today. No LifeFlow login required.
            </p>
          </>
        )}
      </div>

      {/* Full Daily Timetable Card */}
      {info.dailyTimetable.length > 0 && (
        <div className="rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-slate-900 p-5 shadow-sm space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
            <Calendar size={13} /> Today&apos;s Timetable ({info.date})
          </h2>
          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {info.dailyTimetable.map((cls) => (
              <div
                key={cls.entryId}
                className={`py-2.5 flex items-center justify-between gap-2 ${
                  cls.isSelected ? 'bg-indigo-500/[0.05] -mx-2 px-2 rounded-xl' : ''
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {cls.subjectName} ({cls.subjectCode})
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {cls.startTime} – {cls.endTime}
                    {cls.roomNumber ? ` · Room ${cls.roomNumber}` : ''}
                    {cls.facultyName ? ` · ${cls.facultyName}` : ''}
                  </p>
                </div>
                <StatusPill status={cls.status} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
