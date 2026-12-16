import { notFound, redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import { DesktopIntelligenceClient } from '@/components/desktop/DesktopIntelligenceClient'

export const dynamic = 'force-dynamic'

export default async function DesktopIntelligencePage() {
  try {
    await requireAuth({ skipActivityUpdate: true })
  } catch {
    redirect('/login')
  }

  if (!(await isDesktopIntelligenceEnabled())) {
    notFound()
  }

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto">
      <DesktopIntelligenceClient />
    </div>
  )
}
