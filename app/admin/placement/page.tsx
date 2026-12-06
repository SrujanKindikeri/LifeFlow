import { redirect } from 'next/navigation'
import { requirePlacementAdmin } from '@/lib/admin-auth'
import { PlacementAdminClient } from '@/components/admin/PlacementAdminClient'

export const dynamic = 'force-dynamic'

export default async function AdminPlacementPage() {
  let admin
  try {
    admin = await requirePlacementAdmin({ skipActivityUpdate: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'AdminForbidden') {
      redirect('/admin/dashboard')
    }
    redirect('/admin/login')
  }

  return <PlacementAdminClient adminName={admin.name} adminRole={admin.role} />
}
