'use client'

import { useCallback, useEffect, useState } from 'react'

interface TodayClassItem {
  _id: string
  subjectCode: string
  subjectName?: string
  startTime: string
  endTime: string
  classType: 'L' | 'P' | 'T'
  roomNumber?: string
}

export function AttendancePromptsBanner(_props: {
  onUpdated?: () => Promise<void>
}) {
  const [todaysClasses, setTodaysClasses] = useState<TodayClassItem[]>([])

  const loadTodaysSchedule = useCallback(async () => {
    try {
      const res = await fetch('/api/academic/attendance/prompts', { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setTodaysClasses(Array.isArray(d.todaysClasses) ? d.todaysClasses : [])
    } catch {
      // ignore offline
    }
  }, [])

  useEffect(() => {
    void loadTodaysSchedule()
  }, [loadTodaysSchedule])

  if (todaysClasses.length === 0) return null

  return (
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
  )
}
