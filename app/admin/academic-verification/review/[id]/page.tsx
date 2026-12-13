import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AdminHeader } from '@/components/admin/AdminHeader'
import { AcademicVerificationReviewClient } from '@/components/admin/AcademicVerificationReviewClient'

export const dynamic = 'force-dynamic'

export default async function AcademicVerificationReviewPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  let admin
  try {
    admin = await requirePermission('academic_verification', 'view', {
      skipActivityUpdate: true,
    })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  const { id } = await params

  return (
    <div className="flex flex-col min-h-screen">
      <AdminHeader
        title="Academic Verification Review"
        adminName={admin!.name}
        adminRole={admin!.role}
        breadcrumb={[
          { label: 'Academic' },
          { label: 'Verification', href: '/admin/academic-verification' },
          { label: 'Review' },
        ]}
      />
      <main className="flex-1 p-4 lg:p-6">
        <AcademicVerificationReviewClient reviewId={id} />
      </main>
    </div>
  )
}
