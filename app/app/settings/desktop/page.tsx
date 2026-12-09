import { redirect } from 'next/navigation'
import { requireAuth } from '@/lib/session'
import { DesktopServiceStatusClient } from '@/components/desktop/DesktopServiceStatusClient'

export const dynamic = 'force-dynamic'

export default async function DesktopSettingsPage() {
  try {
    await requireAuth({ skipActivityUpdate: true })
  } catch {
    redirect('/login')
  }

  return (
    <div className="px-4 sm:px-6 py-6 max-w-5xl mx-auto">
      <DesktopServiceStatusClient />
    </div>
  )
}
