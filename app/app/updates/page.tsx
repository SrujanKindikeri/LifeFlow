import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'
import { UpdateCenter } from '@/components/updates/UpdateCenter'

export const dynamic = 'force-dynamic'

export default async function UpdatesPage() {
  try {
    await requireAuth({ skipActivityUpdate: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    redirect(
      msg === 'UserNotFound' || msg === 'AccountDeleted' || msg === 'SessionExpired'
        ? '/api/auth/clear-session?reason=session_expired'
        : '/login',
    )
  }

  return (
    <Suspense fallback={<PageLoadingSkeleton cards={4} />}>
      <UpdateCenter />
    </Suspense>
  )
}
