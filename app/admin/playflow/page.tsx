import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { PlayFlowAdminClient } from './PlayFlowAdminClient'

export const dynamic = 'force-dynamic'

export default async function AdminPlayFlowPage() {
  let admin
  try {
    admin = await requirePermission('playflow', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="PlayFlow Management"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Control Panel' }, { label: 'PlayFlow' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <PlayFlowAdminClient adminRole={admin!.role} />
      </main>
    </div>
  )
}
