import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { AssistantClient } from '@/components/ai/AssistantClient'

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
    <div className="px-4 sm:px-6 py-6 max-w-6xl mx-auto">
      <Suspense>
        <AssistantClient />
      </Suspense>
    </div>
  )
}
