import { Suspense } from 'react'
import { EmailAttendanceConfirmClient } from '@/components/academic/EmailAttendanceConfirmClient'

export const dynamic = 'force-dynamic'

export default function EmailAttendanceConfirmPage() {
  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-br from-slate-50 to-indigo-50/40 dark:from-slate-950 dark:to-slate-900">
      <Suspense
        fallback={
          <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white/80 p-6 shadow-sm text-center text-sm text-slate-500">
            Loading attendance details...
          </div>
        }
      >
        <EmailAttendanceConfirmClient />
      </Suspense>
    </main>
  )
}
