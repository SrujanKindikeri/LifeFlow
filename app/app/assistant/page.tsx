import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { AssistantClient } from '@/components/ai/AssistantClient'
import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

export default async function AssistantPage() {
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
    <div className="w-full h-[calc(100dvh-7.5rem)] lg:h-[calc(100dvh-3.5rem)]">
      <Suspense fallback={<PageLoadingSkeleton cards={3} />}>
        <AssistantClient />
      </Suspense>
    </div>
  )
}
