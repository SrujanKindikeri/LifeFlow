import { requireAdmin, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { CommandCenterClient } from '@/components/admin/CommandCenterClient'

export default async function AdminCommandCenterPage() {
  let admin
  try {
    admin = await requireAdmin({ skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Command Center"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Control Panel' }, { label: 'Command Center' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <CommandCenterClient adminRole={admin!.role} />
      </main>
    </div>
  )
}
