/**
 * app/api/admin/academic/verifications/route.ts
 *
 * GET  — Paginated queue of academic profiles pending verification.
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import AcademicProfile from '@/models/AcademicProfile'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    await requireAdmin({ skipActivityUpdate: true })
    await connectDB()

    const page = Math.max(1, parseInt(req.nextUrl.searchParams.get('page') ?? '1', 10))
    const limit = Math.min(50, Math.max(1, parseInt(req.nextUrl.searchParams.get('limit') ?? '20', 10)))
    const statusFilter = req.nextUrl.searchParams.get('status') ?? 'pending_verification'

    const filter: Record<string, unknown> = {}
    const allowedStatuses = ['not_submitted', 'pending_verification', 'verified', 'rejected', 'changes_requested']
    if (allowedStatuses.includes(statusFilter)) {
      filter.submissionStatus = statusFilter
    }

    const [profiles, total] = await Promise.all([
      AcademicProfile.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AcademicProfile.countDocuments(filter),
    ])

    // Enrich with user info and ID card metadata
    const enriched = await Promise.all(
      profiles.map(async (profile) => {
        const [user, frontDoc, backDoc] = await Promise.all([
          User.findById(profile.userId)
            .select('name email')
            .lean(),
          profile.idCardFrontDocId
            ? VaultDocument.findOne({ _id: profile.idCardFrontDocId, userId: profile.userId, deleted: false })
                .select('_id title originalFilename mimeType updatedAt')
                .lean()
            : Promise.resolve(null),
          profile.idCardBackDocId
            ? VaultDocument.findOne({ _id: profile.idCardBackDocId, userId: profile.userId, deleted: false })
                .select('_id title originalFilename mimeType updatedAt')
                .lean()
            : Promise.resolve(null),
        ])
        return {
          ...serializeDoc(profile),
          user: user ? { name: user.name, email: user.email } : null,
          idCardFront: frontDoc ? serializeDoc(frontDoc) : null,
          idCardBack: backDoc ? serializeDoc(backDoc) : null,
        }
      }),
    )

    return NextResponse.json({
      verifications: enriched,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
