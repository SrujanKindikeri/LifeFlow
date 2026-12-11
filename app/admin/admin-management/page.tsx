import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { StaffManagementClient } from '@/components/admin/StaffManagementClient'

export default async function AdminManagementPage() {
  let admin
  try {
    admin = await requirePermission('staff_management', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }
  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Staff & Role Management"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'System' }, { label: 'Staff Management' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <StaffManagementClient currentAdminId={admin!.adminId} adminRole={admin!.role} />
      </main>
    </div>
  )
}
