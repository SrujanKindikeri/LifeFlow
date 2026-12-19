import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { VaultClient } from '@/components/vault/VaultClient'
import { PageLoadingSkeleton } from '@/components/layout/PageLoadingSkeleton'

export default async function VaultPage() {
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
    <div className="px-3 sm:px-5 py-3 sm:py-4 max-w-[1440px] mx-auto">
      <Suspense fallback={<PageLoadingSkeleton cards={6} />}>
        <VaultClient />
      </Suspense>
    </div>
  )
}
