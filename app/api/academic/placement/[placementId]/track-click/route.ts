import mongoose from 'mongoose'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { requireAuth } from '@/lib/session'
import { validatePublicApplicationUrl } from '@/lib/academic/placement-url'
import { PlacementClickEvent } from '@/models/PlacementClickEvent'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ placementId: string }> },
) {
  try {
    const session = await requireAuth()
    const { placementId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(placementId)) {
      return NextResponse.json({ error: 'Invalid placement id' }, { status: 400 })
    }

    await connectDB()
    const opp = await PlacementOpportunity.findById(placementId).lean()
    if (!opp || opp.status === 'draft' || opp.status === 'archived') {
      return NextResponse.json({ error: 'Placement opportunity not available' }, { status: 404 })
    }

    const urlCheck = validatePublicApplicationUrl(opp.applicationUrl)
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 })
    }

    const updated = await PlacementOpportunity.findByIdAndUpdate(
      placementId,
      { $inc: { applyClickCount: 1 } },
      { new: true },
    )
      .select('applyClickCount')
      .lean()

    await PlacementClickEvent.create({
      placementId,
      userId: session.userId,
      lifeFlowId: session.lifeFlowId,
      targetHost: urlCheck.host,
      targetUrl: urlCheck.url,
      clickedAt: new Date(),
    })

    return NextResponse.json({
      ok: true,
      targetUrl: urlCheck.url,
      targetHost: urlCheck.host,
      applyClickCount: updated?.applyClickCount ?? (opp.applyClickCount ?? 0) + 1,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
