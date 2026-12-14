import { requirePermission, handleAdminPageAuthError } from '@/lib/admin-auth'
import { AcademicDocumentViewerClient } from '@/components/admin/AcademicDocumentViewerClient'

export const dynamic = 'force-dynamic'

export default async function AcademicDocumentViewerPage({
  searchParams,
}: {
  searchParams: Promise<{
    docId?: string
    profileId?: string
    source?: string
    filename?: string
    mimeType?: string
    title?: string
    version?: string
  }>
}) {
  try {
    await requirePermission('academic_verification', 'view', {
      skipActivityUpdate: true,
    })
  } catch (err) {
    handleAdminPageAuthError(err)
  }

  const sp = await searchParams
  const source = sp.source === 'verification_upload' ? 'verification_upload' : 'vault'

  return (
    <AcademicDocumentViewerClient
      docId={sp.docId || ''}
      profileId={sp.profileId || ''}
      source={source}
      filename={sp.filename || 'document'}
      mimeType={sp.mimeType || 'application/octet-stream'}
      title={sp.title || 'Academic Document'}
      version={sp.version}
    />
  )
}
