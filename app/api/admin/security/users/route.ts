import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import SecurityEvent from '@/models/SecurityEvent'

export const dynamic = 'force-dynamic'

const decisionSchema = z.object({
  userId: z.string().trim().min(1),
  decision: z.enum(['restore', 'continue_restriction', 'permanently_suspend']),
  reason: z.string().trim().min(3).max(400),
})

export async function GET(): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const [restrictedUsers, securityEvents] = await Promise.all([
      User.find({ accountStatus: 'suspended' })
        .sort({ suspendedAt: -1 })
        .limit(50)
        .select('publicId name email accountStatus suspendedAt suspendedReason suspendedBy')
        .lean(),
      SecurityEvent.find({
        eventType: {
          $in: ['ai_abuse', 'session_revoked', 'login_failure', 'permission_denied', 'upload_violation'],
        },
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .select('userId publicId eventType outcome severity metadata createdAt')
        .lean(),
    ])

    return NextResponse.json({
      restrictedUsers: restrictedUsers.map((u) => ({
        ...u,
        _id: String(u._id),
      })),
      securityEvents: securityEvents.map((e) => ({
        ...e,
        _id: String(e._id),
        userId: e.userId ? String(e.userId) : null,
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    const body = await req.json().catch(() => null)
    const parsed = decisionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid security decision payload.' },
        { status: 400 },
      )
    }

    if (!mongoose.Types.ObjectId.isValid(parsed.data.userId)) {
      return NextResponse.json({ error: 'Invalid userId.' }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(parsed.data.userId)
    const user = await User.findById(userObjId)
    if (!user) {
      return NextResponse.json({ error: 'User not found.' }, { status: 404 })
    }

    const now = new Date()
    if (parsed.data.decision === 'restore') {
      user.accountStatus = 'active'
      user.suspendedAt = null
      user.suspendedReason = null
      user.suspendedBy = null
      await user.save()
    } else {
      user.accountStatus = 'suspended'
      user.suspendedAt = user.suspendedAt ?? now
      user.suspendedReason = parsed.data.reason
      user.suspendedBy = admin.adminId
      await user.save()
      await UserSession.updateMany({ userId: userObjId, revokedAt: null }, { $set: { revokedAt: now } })
    }

    await writeAuditLog({
      actor: admin,
      action:
        parsed.data.decision === 'restore' ? 'user_restored' : 'user_suspended',
      result: 'success',
      module: 'security',
      target: { type: 'user', id: String(user._id) },
      metadata: {
        decision: parsed.data.decision,
        reason: parsed.data.reason,
        publicId: user.publicId,
      },
    })

    return NextResponse.json({
      ok: true,
      user: {
        _id: String(user._id),
        publicId: user.publicId,
        accountStatus: user.accountStatus,
        suspendedReason: user.suspendedReason,
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
