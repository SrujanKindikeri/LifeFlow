import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { connectDB } from '@/lib/db'
import { getUserConsentState } from '@/lib/legal/consent'
import { isDesktopShellMode } from '@/lib/desktopBridge'
import { recordLastUsedExperience } from '@/lib/experience-server'
import { UpdatedTermsBanner } from '@/components/legal/UpdatedTermsBanner'
import { EntertainmentShell } from '@/components/entertainment/EntertainmentShell'

export default async function EntertainmentLayout({
  children,
}: {
  children: React.ReactNode
}) {
  if (!isDesktopShellMode()) {
    let consentRequired = false
    let authenticatedUserId: string | null = null
    try {
      const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: false })
      authenticatedUserId = auth.userId
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message.includes('Dynamic server usage')) {
        throw err
      }
      if (message === 'ConsentRequired') {
        consentRequired = true
      } else if (
        message === 'UserNotFound' ||
        message === 'AccountDeleted' ||
        message === 'SessionExpired' ||
        message === 'Unauthorized'
      ) {
        redirect('/api/auth/clear-session?reason=session_expired')
      } else {
        throw err
      }
    }

    if (consentRequired) {
      let consentState: Awaited<ReturnType<typeof getUserConsentState>> | null = null
      try {
        const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: true })
        await connectDB()
        consentState = await getUserConsentState(auth.userId, 'user')
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Dynamic server usage')) throw err
      }
      if (consentState?.needsReacceptance) {
        return (
          <div className="app-bg app-shell-min-h flex w-full">
            <UpdatedTermsBanner initialConsentState={consentState} />
          </div>
        )
      }
    }

    if (authenticatedUserId) {
      await recordLastUsedExperience(authenticatedUserId, 'entertainment')
    }
  }

  return <EntertainmentShell>{children}</EntertainmentShell>
}
