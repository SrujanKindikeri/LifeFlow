import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { EntertainmentAdminClient } from './EntertainmentAdminClient'

export const dynamic = 'force-dynamic'

export default async function AdminEntertainmentPage() {
  let admin
  try {
    admin = await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Entertainment Management"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Control Panel' }, { label: 'Entertainment' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <EntertainmentAdminClient adminRole={admin!.role} />
      </main>
    </div>
  )
}
