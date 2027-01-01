import { PublicEmailPreferencesClient } from '@/components/settings/PublicEmailPreferencesClient'

export const dynamic = 'force-dynamic'

export default async function PublicEmailPreferencesPage({
  searchParams,
}: {
  searchParams?: Promise<{ token?: string | string[] }>
}) {
  const resolved = searchParams ? await searchParams : undefined
  const rawToken = Array.isArray(resolved?.token) ? resolved?.token[0] : resolved?.token

  return (
    <div className="min-h-screen px-4 sm:px-6 py-10 max-w-2xl mx-auto">
      <div className="mb-6 text-center sm:text-left">
        <p
          className="text-xs font-bold uppercase tracking-wider mb-1"
          style={{ color: 'var(--accent)' }}
        >
          LifeFlow Communication Preferences
        </p>
        <h1
          className="text-2xl font-bold tracking-tight mb-1"
          style={{ color: 'var(--text-primary)' }}
        >
          Email Notification Preferences
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Opt in to LifeFlow email notifications securely without needing to sign in.
        </p>
      </div>
      <PublicEmailPreferencesClient initialToken={rawToken} />
    </div>
  )
}
