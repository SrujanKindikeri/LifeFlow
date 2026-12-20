/**
 * app/admin/academic/page.tsx — Academic Profile Verification Queue.
 *
 * Admin-only page for reviewing and actioning student academic profile
 * verification requests (pending, approve, reject, request changes).
 */
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/admin-auth'
import AcademicVerificationClient from '@/components/admin/AcademicVerificationClient'

export const dynamic = 'force-dynamic'

export default async function AdminAcademicPage() {
  let admin
  try {
    admin = await requireAdmin({ skipActivityUpdate: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'AdminForbidden') {
      redirect('/admin/dashboard')
    }
    redirect('/admin/login')
  }

  return <AcademicVerificationClient adminName={admin.name} adminRole={admin.role} />
}
