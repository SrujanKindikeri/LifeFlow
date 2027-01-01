import { requireAuth } from '@/lib/session'
import { redirect } from 'next/navigation'
import { EmailPreferencesClient } from '@/components/settings/EmailPreferencesClient'

export default async function EmailPreferencesPage() {
  try {
    await requireAuth({ skipActivityUpdate: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    redirect(
      msg === 'UserNotFound' || msg === 'AccountDeleted' || msg === 'SessionExpired'
        ? '/api/auth/clear-session?reason=session_expired'
        : '/login'
    )
  }

  return (
    <div className="px-4 sm:px-6 py-6 max-w-3xl mx-auto">
      <div className="mb-6">
        <h1
          className="text-[22px] font-bold tracking-tight mb-1"
          style={{ color: 'var(--text-primary)' }}
        >
          Email Preferences
        </h1>
        <p className="text-[14px]" style={{ color: 'var(--text-muted)' }}>
          Manage your email notification consent, categories, and preference history.
        </p>
      </div>
      <EmailPreferencesClient />
    </div>
  )
}
