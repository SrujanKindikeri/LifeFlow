/**
 * app/api/admin/academic/verifications/[userId]/route.ts
 *
 * GET   — Get a specific user's academic profile for review.
 * PATCH — Approve, reject, or request changes on the profile.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { serializeDoc } from '@/lib/academic/server'
import AcademicProfile from '@/models/AcademicProfile'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    await requireAdmin({ skipActivityUpdate: true })
    const { userId } = await params
    if (!isValidObjectId(userId)) {
      return NextResponse.json({ error: 'Invalid userId' }, { status: 400 })
    }
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId }).lean()
    if (!profile) return NextResponse.json({ error: 'Academic profile not found' }, { status: 404 })

    const [user, frontDoc, backDoc] = await Promise.all([
      User.findById(userId).select('name email').lean(),
      profile.idCardFrontDocId
        ? VaultDocument.findOne({ _id: profile.idCardFrontDocId, userId, deleted: false })
            .select('_id title originalFilename mimeType updatedAt')
            .lean()
        : Promise.resolve(null),
      profile.idCardBackDocId
        ? VaultDocument.findOne({ _id: profile.idCardBackDocId, userId, deleted: false })
            .select('_id title originalFilename mimeType updatedAt')
            .lean()
        : Promise.resolve(null),
    ])

    return NextResponse.json({
      profile: serializeDoc(profile),
      user: user ? { name: user.name, email: user.email } : null,
      idCardFront: frontDoc ? serializeDoc(frontDoc) : null,
      idCardBack: backDoc ? serializeDoc(backDoc) : null,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    const admin = await requireAdmin()
    const { userId } = await params
    if (!isValidObjectId(userId)) {
      return NextResponse.json({ error: 'Invalid userId' }, { status: 400 })
    }

    const body = await req.json()
    const action = String(body?.action ?? '')
    if (!['approve_verification', 'reject_verification', 'request_changes'].includes(action)) {
      return NextResponse.json(
        { error: 'action must be approve_verification, reject_verification, or request_changes' },
        { status: 400 },
      )
    }

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId })
    if (!profile) return NextResponse.json({ error: 'Academic profile not found' }, { status: 404 })

    const prevStatus = profile.submissionStatus

    if (action === 'approve_verification') {
      profile.submissionStatus = 'verified'
      profile.institutionVerified = true
      profile.verificationNotes = ''
    } else if (action === 'reject_verification') {
      profile.submissionStatus = 'rejected'
      profile.institutionVerified = false
      profile.verificationNotes = body?.notes
        ? String(body.notes).trim().slice(0, 500)
        : 'Profile rejected by admin.'
    } else if (action === 'request_changes') {
      profile.submissionStatus = 'changes_requested'
      profile.verificationNotes = body?.notes
        ? String(body.notes).trim().slice(0, 500)
        : 'Please update your profile details.'
    }

    profile.serverRevision += 1
    await profile.save()

    await writeAuditLog({
      actor: admin,
      action: 'user_updated',
      target: { type: 'academic_profile', id: userId },
      metadata: {
        module: 'academic_verification',
        action,
        prevStatus,
        newStatus: profile.submissionStatus,
      },
      result: 'success',
    })

    return NextResponse.json({ profile: serializeDoc(profile) })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
