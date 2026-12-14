import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requirePermission } from '@/lib/admin-auth'
import { verifySignedDocumentToken } from '@/lib/academic/document-links'
import { serveAcademicDocument } from '@/lib/academic/document-serve'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get('token') ?? ''
  const payload = verifySignedDocumentToken(token)
  if (!payload) {
    return NextResponse.json(
      { error: 'Download link is invalid or has expired.' },
      { status: 403 },
    )
  }

  try {
    await connectDB()

    let adminActor: Awaited<ReturnType<typeof requirePermission>> | null = null
    let studentUserId: string | null = null
    let studentLifeFlowId: string | null = null

    if (payload.viewerRole === 'admin') {
      try {
        adminActor = await requirePermission('academic_verification', 'view', {
          skipActivityUpdate: true,
        })
      } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      if (adminActor.adminId !== payload.viewerId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    } else {
      try {
        const auth = await requireAuth()
        studentUserId = auth.userId
        studentLifeFlowId = auth.lifeFlowId
      } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
      }
      if (studentUserId !== payload.viewerId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }

    return await serveAcademicDocument({
      docId: payload.docId,
      profileId: payload.profileId,
      mode: payload.mode,
      source: payload.source === 'verification_upload' ? 'verification_upload' : 'vault',
      viewerRole: payload.viewerRole,
      adminActor,
      studentUserId,
      studentLifeFlowId,
      headers: req.headers,
    })
  } catch (err) {
    console.error('[signed academic document GET]', err)
    return NextResponse.json({ error: 'Failed to serve document.' }, { status: 500 })
  }
}
