import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { TasksClient } from '@/components/tasks/TasksClient'
import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

export default async function TasksPage() {
  try { await requireAuth({ skipActivityUpdate: true }) } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    redirect((msg === 'UserNotFound' || msg === 'AccountDeleted' || msg === 'SessionExpired') ? '/api/auth/clear-session?reason=session_expired' : '/login')
  }
  return (
    <div className="w-full py-6">
      <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
        <TasksClient />
      </Suspense>
    </div>
  )
}
