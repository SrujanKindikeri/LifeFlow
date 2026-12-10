/**
 * /admin/academic-verification — Academic Profile Verification Dashboard
 *
 * Shows:
 *   - Seven status counters (global, never affected by search/filter)
 *   - Paginated student table with per-student verification status
 *   - Correction request creation
 *   - Email delivery tracking per correction
 *
 * Server Component — auth guard runs at render time.
 */
import { requireAdmin, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader }                             from '@/components/admin/AdminHeader'
import { AcademicVerificationClient }              from './AcademicVerificationClient'

export const dynamic = 'force-dynamic'

export default async function AcademicVerificationPage() {
  let admin
  try {
    admin = await requireAdmin({ skipActivityUpdate: true })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Academic Verification"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[{ label: 'Academic' }, { label: 'Verification' }]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <AcademicVerificationClient adminRole={admin!.role} />
      </main>
    </div>
  )
}
