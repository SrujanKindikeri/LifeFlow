import { redirect }                 from 'next/navigation'
import { requireAuth }              from '@/lib/session'
import { connectDB }                from '@/lib/db'
import { getUserConsentState }      from '@/lib/legal/consent'
import { isDesktopShellMode }       from '@/lib/desktopBridge'
import { recordLastUsedExperience } from '@/lib/experience-server'
import { Sidebar }                  from '@/components/layout/Sidebar'
import { AppHeader }                 from '@/components/layout/AppHeader'
import { CommandPaletteShell }       from '@/components/ui/CommandPaletteShell'
import { PushRegistrar }             from '@/components/notifications/PushRegistrar'
import { NotificationPermissionOnboarding } from '@/components/notifications/NotificationPermissionOnboarding'
import { InactivityMonitor }         from '@/components/providers/InactivityMonitor'
import { NotificationDeepLinkListener } from '@/components/providers/NotificationDeepLinkListener'
import { DesktopUpdateBanner }          from '@/components/desktop/DesktopUpdateBanner'
import { SessionHeartbeat }             from '@/components/providers/SessionHeartbeat'
import { SyncProvider }              from '@/components/sync/SyncProvider'
import { ClientConflictBridge }      from '@/components/sync/ClientConflictBridge'
import { FloatingAssistantShell }    from '@/components/ai/FloatingAssistantShell'
import { LegalFooter }               from '@/components/legal/LegalFooter'
import { UpdatedTermsBanner }        from '@/components/legal/UpdatedTermsBanner'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  let consentState: Awaited<ReturnType<typeof getUserConsentState>> | null = null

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
      try {
        const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: true })
        await connectDB()
        consentState = await getUserConsentState(auth.userId, 'user')
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Dynamic server usage')) {
          throw err
        }
        console.error('[AppLayout] consent check skipped on transient DB error:', msg)
      }
    }

    if (consentState?.needsReacceptance) {
      return (
        <div className="app-bg app-shell-min-h flex w-full">
          <UpdatedTermsBanner initialConsentState={consentState} />
        </div>
      )
    }

    if (authenticatedUserId) {
      await recordLastUsedExperience(authenticatedUserId, 'personal')
    }
  }

  return (
    /*
      SyncProvider wraps the entire authenticated shell.
      It fetches the server-confirmed userId, calls setActiveUser(), and
      initialises the sync engine. Teardown happens on unmount (logout/session
      expiry navigates away from /app/*).
    */
    <SyncProvider>
      <div className="app-bg app-shell-min-h flex w-full">

        {/* Desktop sidebar — position:fixed, hidden below lg (1024 px) */}
        <Sidebar />

        {/*
          Main column — full width on mobile (sidebar hidden).
          On desktop (lg+) the sidebar-offset class (defined in globals.css) adds
          padding-left equal to --sidebar-width so content never slides under the
          fixed sidebar.  The transition matches the sidebar collapse animation.
        */}
        <div className="sidebar-offset flex-1 flex flex-col min-w-0 w-full">

          {/* Mobile / tablet top bar — hidden on lg+ */}
          <AppHeader />

          {/*
            Page content scroll container.
          */}
          <main className="flex-1 flex flex-col min-h-0 w-full pb-2">
            <div className="flex-1 w-full min-h-0">
              {children}
            </div>
            <LegalFooter className="mt-auto py-4 px-4 shrink-0" />
          </main>
        </div>
      </div>

      {/* Global command palette — loaded lazily on Cmd/Ctrl+K */}
      <CommandPaletteShell />

      {/* Globally accessible floating LifeFlow AI Assistant — loaded lazily on open */}
      <FloatingAssistantShell />

      {/*
        Service worker registration.
        Now registers /public/sw.js (static file) which handles both
        push notifications AND app-shell caching for offline use.
      */}
      <PushRegistrar />
      <NotificationPermissionOnboarding />

      {/*
        Client-side inactivity guard.  Redirects to /login with a toast if the
        user has been idle for SESSION_IDLE_TIMEOUT_MINUTES.
      */}
      <InactivityMonitor />
      <NotificationDeepLinkListener />
      <SessionHeartbeat />

      {/*
        Conflict resolution modal — shown when a record has been modified
        both locally and on the server. ClientConflictBridge is a 'use client'
        component that reads the userId from sessionStorage and conditionally
        renders ConflictResolutionModal.
      */}
      <ClientConflictBridge />
      <DesktopUpdateBanner />
      {isDesktopShellMode() ? <UpdatedTermsBanner /> : null}
    </SyncProvider>
  )
}
