import { Suspense } from 'react'
import { DailyAttendanceTodayClient } from '@/components/academic/DailyAttendanceTodayClient'

export const dynamic = 'force-dynamic'

export default function DailyAttendanceTodayPage() {
  return (
    <main className="min-h-screen flex items-start justify-center p-4 sm:p-6 bg-gradient-to-br from-slate-50 to-blue-50/40 dark:from-slate-950 dark:to-slate-900">
      <Suspense
        fallback={
          <div className="w-full max-w-2xl rounded-2xl border border-black/10 bg-white/80 p-6 shadow-sm text-center text-sm text-slate-500">
            Loading today&apos;s timetable...
          </div>
        }
      >
        <DailyAttendanceTodayClient />
      </Suspense>
    </main>
  )
}
