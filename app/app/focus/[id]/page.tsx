import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { FocusModeClient } from '@/components/focus/FocusModeClient'
import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

export default async function FocusPage({ params }: { params: Promise<{ id: string }> }) {
  try { await requireAuth({ skipActivityUpdate: true }) } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    redirect((msg === 'UserNotFound' || msg === 'AccountDeleted' || msg === 'SessionExpired') ? '/api/auth/clear-session?reason=session_expired' : '/login')
  }
  const { id } = await params
  return (
    <Suspense fallback={<PageLoadingSkeleton cards={2} />}>
      <FocusModeClient taskId={id} />
    </Suspense>
  )
}
