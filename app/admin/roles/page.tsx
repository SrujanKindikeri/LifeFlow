import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { RolesPermissionsClient } from '@/components/admin/RolesPermissionsClient'

export default async function AdminRolesPage() {
  let admin
  try {
    admin = await requirePermission('role_management', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Roles & Permissions"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'System' }, { label: 'Roles & Permissions' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <RolesPermissionsClient />
      </main>
    </div>
  )
}
