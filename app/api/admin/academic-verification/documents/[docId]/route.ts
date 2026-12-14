import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { serveAcademicDocument } from '@/lib/academic/document-serve'

export const dynamic = 'force-dynamic'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'view', {
      skipActivityUpdate: true,
    })
    const { docId } = await params
    const profileId = req.nextUrl.searchParams.get('profileId') ?? ''
    const mode = req.nextUrl.searchParams.get('mode') === 'download' ? 'download' : 'preview'
    const source =
      req.nextUrl.searchParams.get('source') === 'verification_upload'
        ? 'verification_upload'
        : 'vault'

    if (!profileId) {
      return NextResponse.json({ error: 'profileId is required.' }, { status: 400 })
    }

    await connectDB()
    return await serveAcademicDocument({
      docId,
      profileId,
      mode,
      source,
      viewerRole: 'admin',
      adminActor: admin,
      headers: req.headers,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
