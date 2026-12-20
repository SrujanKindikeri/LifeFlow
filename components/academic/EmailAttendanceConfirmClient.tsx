'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { CheckCircle2, Clock, AlertTriangle, XCircle } from 'lucide-react'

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
  usedStatus: 'present' | 'absent' | null
  deadlinePassed: boolean
  deadlineLabel: string
  currentStatus: string | null
}

export function EmailAttendanceConfirmClient() {
  const searchParams = useSearchParams()
  const token = searchParams.get('token') ?? ''

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<TokenInspection | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<'present' | 'absent'>('present')
  const [submitting, setSubmitting] = useState(false)
  const [confirmedStatus, setConfirmedStatus] = useState<'present' | 'absent' | null>(null)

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
        if (att.permittedAction === 'absent' || att.permittedAction === 'present') {
          setSelectedStatus(att.permittedAction)
        }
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

  async function handleConfirm() {
    if (!info || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/academic/attendance/email-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, status: selectedStatus }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setError(data?.error ?? 'Failed to record attendance.')
        return
      }
      setConfirmedStatus(selectedStatus)
    } catch {
      setError('Network error while submitting attendance. Please retry.')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white dark:bg-slate-900 p-6 shadow-sm text-center text-sm text-slate-500">
        Verifying your attendance link...
      </div>
    )
  }

  if (confirmedStatus && info) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-emerald-500/20 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-4 text-center">
        <CheckCircle2 className="mx-auto text-emerald-500" size={40} />
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          Attendance Recorded
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Marked <strong className="uppercase">{confirmedStatus}</strong> for{' '}
          <strong>{info.subjectName}</strong> ({info.subjectCode}) on {info.date} ({info.startTime} – {info.endTime}).
        </p>
        <Link
          href="/app/academic"
          className="inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
        >
          Open Academic Manager
        </Link>
      </div>
    )
  }

  if (!info) {
    return (
      <div className="w-full max-w-md rounded-2xl border border-red-500/20 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-3 text-center">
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

  return (
    <div className="w-full max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-slate-900 p-6 shadow-sm space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
          LifeFlow Attendance Confirmation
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

      {info.alreadyUsed ? (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3.5 text-sm text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            This link has already been used to mark <strong>{info.usedStatus ?? info.currentStatus ?? 'attendance'}</strong>.
            To make corrections, open LifeFlow Attendance Manager.
          </div>
        </div>
      ) : info.deadlinePassed ? (
        <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 p-3.5 text-sm text-red-800 dark:text-red-200 flex items-start gap-2.5">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div>
            The attendance window closed at <strong>{info.deadlineLabel}</strong>.
            Existing attendance is preserved, and corrections can only be made inside LifeFlow Attendance Manager.
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={info.permittedAction === 'absent'}
              onClick={() => setSelectedStatus('present')}
              className={`rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                selectedStatus === 'present'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 opacity-60'
              }`}
            >
              Present
            </button>
            <button
              type="button"
              disabled={info.permittedAction === 'present'}
              onClick={() => setSelectedStatus('absent')}
              className={`rounded-xl border px-4 py-3 text-sm font-semibold transition ${
                selectedStatus === 'absent'
                  ? 'border-red-600 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 opacity-60'
              }`}
            >
              Absent
            </button>
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? 'Confirming...' : `Confirm ${selectedStatus === 'present' ? 'Present' : 'Absent'}`}
          </button>

          <p className="text-[11px] text-center text-slate-500">
            Attendance links remain active until {info.deadlineLabel} today.
          </p>
        </>
      )}
    </div>
  )
}
