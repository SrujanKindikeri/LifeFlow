import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { CinemaManagementClient } from './CinemaManagementClient'

export const dynamic = 'force-dynamic'

export default async function AdminCinemaPage() {
  let admin
  try {
    admin = await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Cinema Management"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Operations' }, { label: 'Cinema Management' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <CinemaManagementClient adminRole={admin!.role} />
      </main>
    </div>
  )
}
