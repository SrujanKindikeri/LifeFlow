import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { EmailCampaignsClient } from '@/components/admin/EmailCampaignsClient'

export default async function AdminEmailCampaignsPage() {
  let admin
  try {
    admin = await requirePermission('notifications', 'view', { skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Email Campaigns"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Communications' }, { label: 'Email Campaigns' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <EmailCampaignsClient />
      </main>
    </div>
  )
}
