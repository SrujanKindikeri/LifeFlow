import { requireAdmin, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { CategoryAnalyticsClient } from '@/components/admin/CategoryAnalyticsClient'

export const dynamic = 'force-dynamic'

export default async function AdminExpensesAnalyticsPage() {
  let admin
  try {
    admin = await requireAdmin({ skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Expenses Analytics"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Categories' }, { label: 'Expenses' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <CategoryAnalyticsClient category="expenses" />
      </main>
    </div>
  )
}
