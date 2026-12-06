'use client'

import { useCallback, useEffect, useState } from 'react'
import { BellRing, Check, Clock, ShieldCheck, X } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface AttendancePromptItem {
  _id: string
  subjectCode: string
  subjectName?: string
  date: string
  startTime: string
  endTime: string
  classType: 'L' | 'P' | 'T'
  roomNumber?: string
  status: string
}

interface TodayClassItem {
  _id: string
  subjectCode: string
  subjectName?: string
  startTime: string
  endTime: string
  classType: 'L' | 'P' | 'T'
  roomNumber?: string
}

export function AttendancePromptsBanner({
  onUpdated,
}: {
  onUpdated: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [prompts, setPrompts] = useState<AttendancePromptItem[]>([])
  const [todaysClasses, setTodaysClasses] = useState<TodayClassItem[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  const loadPrompts = useCallback(async () => {
    try {
      const res = await fetch('/api/academic/attendance/prompts', { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setPrompts(d.pendingPrompts ?? [])
      setTodaysClasses(d.todaysClasses ?? [])
    } catch {
      // ignore offline
    }
  }, [])

  useEffect(() => {
    void loadPrompts()
  }, [loadPrompts])

  const respond = async (
    promptId: string,
    action: 'present' | 'absent' | 'duty_leave' | 'remind_later',
  ) => {
    setBusyId(promptId)
    try {
      const res = await fetch('/api/academic/attendance/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ promptId, action }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to record response')
      if (action === 'remind_later') {
        success('Reminder snoozed for 30 minutes')
      } else {
        success(`Marked ${action.replace('_', ' ')}`)
      }
      await Promise.all([loadPrompts(), onUpdated()])
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to update attendance')
    } finally {
      setBusyId(null)
    }
  }

  if (prompts.length === 0 && todaysClasses.length === 0) return null

  return (
    <div className="space-y-3">
      {prompts.length > 0 && (
        <div className="glass rounded-2xl p-4 border border-indigo-500/25 bg-indigo-500/[0.04] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide flex items-center gap-1.5 text-indigo-600 dark:text-indigo-300">
              <BellRing size={13} /> Post-Class Attendance Confirmations ({prompts.length})
            </h3>
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Student-reported · Never auto-marked
            </span>
          </div>

          <div className="space-y-2">
            {prompts.map((p) => (
              <div
                key={p._id}
                className="rounded-xl p-3 glass-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
              >
                <div>
                  <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    {p.subjectCode}
                    {p.subjectName ? ` — ${p.subjectName}` : ''}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {p.date} · {p.startTime}–{p.endTime} ({p.classType})
                    {p.roomNumber ? ` · Room ${p.roomNumber}` : ''} — Did you attend this class?
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <GlassButton
                    size="sm"
                    variant="primary"
                    loading={busyId === p._id}
                    icon={<Check size={12} />}
                    onClick={() => void respond(p._id, 'present')}
                  >
                    Present
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    loading={busyId === p._id}
                    icon={<X size={12} />}
                    onClick={() => void respond(p._id, 'absent')}
                  >
                    Absent
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    loading={busyId === p._id}
                    icon={<ShieldCheck size={12} />}
                    onClick={() => void respond(p._id, 'duty_leave')}
                  >
                    Duty Leave
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    loading={busyId === p._id}
                    icon={<Clock size={12} />}
                    onClick={() => void respond(p._id, 'remind_later')}
                  >
                    Remind Later
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {todaysClasses.length > 0 && (
        <div className="glass rounded-2xl p-3.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Today&apos;s Timetable:
          </span>
          {todaysClasses.map((c) => (
            <span
              key={c._id}
              className="px-2.5 py-1 rounded-lg glass-subtle text-[11px] tabular-nums"
              style={{ color: 'var(--text-secondary)' }}
            >
              <strong>{c.subjectCode}</strong> {c.startTime}–{c.endTime} ({c.classType})
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
