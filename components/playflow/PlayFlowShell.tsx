'use client'

import { PlayFlowSidebar } from './PlayFlowSidebar'
import { PlayFlowHeader } from './PlayFlowHeader'
import { InactivityMonitor } from '@/components/providers/InactivityMonitor'
import { SessionHeartbeat } from '@/components/providers/SessionHeartbeat'
import { LegalFooter } from '@/components/legal/LegalFooter'

export function PlayFlowShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-bg app-shell-min-h flex w-full overflow-x-hidden">
      <PlayFlowSidebar />

      <div className="sidebar-offset flex-1 flex flex-col min-w-0 w-full">
        <PlayFlowHeader />

        <main className="flex-1 flex flex-col min-h-0 w-full pb-8">
          <div className="flex-1 w-full min-h-0 px-3 sm:px-6 lg:px-8 py-4 sm:py-5">
            {children}
          </div>
          <LegalFooter className="mt-auto py-4 px-4 shrink-0" />
        </main>
      </div>

      <InactivityMonitor />
      <SessionHeartbeat />
    </div>
  )
}
