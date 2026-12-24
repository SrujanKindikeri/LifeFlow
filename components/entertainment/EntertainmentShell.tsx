'use client'

import { EntertainmentSidebar } from './EntertainmentSidebar'
import { EntertainmentHeader } from './EntertainmentHeader'
import { InactivityMonitor } from '@/components/providers/InactivityMonitor'
import { SessionHeartbeat } from '@/components/providers/SessionHeartbeat'
import { LegalFooter } from '@/components/legal/LegalFooter'
import { MusicPlayerProvider } from './MusicPlayerContext'
import { MusicPlayerBar } from './MusicPlayerBar'

export function EntertainmentShell({ children }: { children: React.ReactNode }) {
  return (
    <MusicPlayerProvider>
      <div className="app-bg app-shell-min-h flex w-full overflow-x-hidden">
        {/* Desktop / tablet sidebar */}
        <EntertainmentSidebar />

        {/* Main column matching Personal's .sidebar-offset */}
        <div className="sidebar-offset flex-1 flex flex-col min-w-0 w-full">
          <EntertainmentHeader />

          <main className="flex-1 flex flex-col min-h-0 w-full pb-20">
            <div className="flex-1 w-full min-h-0 max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
              {children}
            </div>
            <LegalFooter className="mt-auto py-4 px-4 shrink-0" />
          </main>
        </div>

        <MusicPlayerBar />
        <InactivityMonitor />
        <SessionHeartbeat />
      </div>
    </MusicPlayerProvider>
  )
}
