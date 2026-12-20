/**
 * app/api/admin/placement/listings/[id]/notify/route.ts
 *
 * POST — Send placement opportunity notification to all eligible users.
 * Idempotent via Notification deduplication in notifyPlacementUsers.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePlacementAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import { notifyPlacementUsers } from '@/lib/academic/placement-server'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const admin = await requirePlacementAdmin()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    await connectDB()
    const opp = await PlacementOpportunity.findById(id).lean()
    if (!opp) return NextResponse.json({ error: 'Opportunity not found' }, { status: 404 })
    if (opp.status !== 'published') {
      return NextResponse.json(
        { error: 'Only published opportunities can be broadcast.' },
        { status: 400 },
      )
    }

    const body = await req.json().catch(() => ({}))
    const customTitle = body?.title
      ? String(body.title).trim().slice(0, 160)
      : `Placement Drive: ${opp.companyName}`
    const customMessage = body?.message
      ? String(body.message).trim().slice(0, 800)
      : `${opp.title} (${opp.employmentType.replace('_', ' ')}) is open for applications.`
    const onlyEligible = body?.onlyEligible !== false

    const notifiedCount = await notifyPlacementUsers({
      opportunity: opp,
      title: customTitle,
      message: customMessage,
      onlyEligible,
    })

    await writeAuditLog({
      actor: admin,
      action: 'announcement_updated',
      target: { type: 'placement_opportunity', id },
      metadata: {
        module: 'placement_notify',
        notifiedCount,
        onlyEligible,
        companyName: opp.companyName,
        title: opp.title,
      },
      result: 'success',
    })

    return NextResponse.json({ notified: true, notifiedCount, opportunity: serializeDoc(opp) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
