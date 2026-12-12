/**
 * POST /api/admin/profile/delete-account
 *
 * Allows an authenticated admin to permanently delete their own account.
 *
 * SECURITY INVARIANTS
 * ───────────────────
 * • adminId is always taken from the authenticated session — never from the request body.
 * • Current password must be provided and verified with bcrypt before any state change.
 * • The user must type the exact confirmation phrase to prevent accidental deletion.
 * • Rate-limited: max 3 attempts per hour per IP+adminId.
 * • Session is destroyed immediately after account is marked revoked.
 * • The last active super_admin cannot be deleted.
 * • Action is audited.
 * • Push subscriptions for the admin are removed.
 *
 * REQUEST BODY
 * ────────────
 * {
 *   password:      string  // current account password
 *   confirmPhrase: string  // must equal "Delete my LifeFlow account"
 * }
 *
 * RESPONSES
 * ─────────
 * 200  { ok: true, message }
 * 400  { error }  — missing fields / wrong confirmation phrase
 * 401  { error }  — not authenticated
 * 403  { error }  — wrong password or account already inactive
 * 409  { code: 'LAST_SUPER_ADMIN', message }  — last active super_admin
 * 429  { error }  — rate limited
 * 500  { error }  — internal error
 */

import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { requireAdmin, getAdminSession, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import AdminUser from '@/models/AdminUser'
import PushSubscription from '@/models/PushSubscription'
import { checkAccountDeletionLimit, getClientIp } from '@/lib/auth/rate-limit'
import logger from '@/lib/logger'

const DELETE_CONFIRMATION_PHRASE = 'Delete my LifeFlow account'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ip = getClientIp(req)

  try {
    // ── Auth ─────────────────────────────────────────────────────────────────
    // adminId is from the authenticated session only — never from the request body.
    const actor = await requireAdmin()

    // ── Rate limit ────────────────────────────────────────────────────────────
    const rateResult = checkAccountDeletionLimit(ip, actor.adminId)
    if (!rateResult.allowed) {
      return NextResponse.json(
        { error: 'Too many attempts. Please try again later.' },
        { status: 429 }
      )
    }

    // ── Parse body ────────────────────────────────────────────────────────────
    let body: { password?: string; confirmPhrase?: string }
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
    }

    const { password, confirmPhrase } = body

    if (!password || typeof password !== 'string') {
      return NextResponse.json({ error: 'Current password is required.' }, { status: 400 })
    }

    if (!confirmPhrase || typeof confirmPhrase !== 'string') {
      return NextResponse.json({ error: 'Confirmation phrase is required.' }, { status: 400 })
    }

    // ── Confirmation phrase check ─────────────────────────────────────────────
    if (confirmPhrase.trim() !== DELETE_CONFIRMATION_PHRASE) {
      return NextResponse.json(
        { error: `Please type "${DELETE_CONFIRMATION_PHRASE}" exactly to confirm.` },
        { status: 400 }
      )
    }

    await connectDB()

    // ── Fetch admin with passwordHash ─────────────────────────────────────────
    const admin = await AdminUser.findById(actor.adminId).select(
      'name email role status isActive passwordHash sessionVersion'
    )

    if (!admin) {
      return NextResponse.json({ error: 'Admin account not found.' }, { status: 404 })
    }

    // ── Already inactive? ─────────────────────────────────────────────────────
    if (admin.status === 'revoked' || admin.status === 'suspended') {
      return NextResponse.json(
        { error: 'Account already inactive.' },
        { status: 403 }
      )
    }

    // ── Password verification ─────────────────────────────────────────────────
    // NEVER log the password value.
    const isValid = await bcrypt.compare(password, admin.passwordHash)
    if (!isValid) {
      return NextResponse.json(
        { error: 'Incorrect password. Please try again.' },
        { status: 403 }
      )
    }

    // ── Last super_admin guard ────────────────────────────────────────────────
    if (actor.role === 'super_admin') {
      const activeSuperAdminCount = await AdminUser.countDocuments({
        role: 'super_admin',
        isActive: true,
        status: { $ne: 'revoked' },
      })
      if (activeSuperAdminCount <= 1) {
        return NextResponse.json(
          {
            code: 'LAST_SUPER_ADMIN',
            message: 'You are the last active Super Admin. Transfer the role before deleting your account.',
          },
          { status: 409 }
        )
      }
    }

    // ── Mark account as revoked ───────────────────────────────────────────────
    admin.status = 'revoked'
    admin.isActive = false
    admin.sessionVersion = (admin.sessionVersion ?? 1) + 1
    await admin.save()

    // ── Invalidate session ────────────────────────────────────────────────────
    const session = await getAdminSession()
    await session.destroy()

    logger.info('[admin/delete-account] Admin session destroyed', { adminId: actor.adminId })

    // ── Audit log ─────────────────────────────────────────────────────────────
    await writeAuditLog({
      actor,
      action:  'staff_self_deleted',
      module:  'staff_management',
      result:  'success',
      target:  { type: 'admin', id: actor.adminId },
    })

    // ── Remove push subscriptions ─────────────────────────────────────────────
    // PushSubscription.userId is mongoose.Types.ObjectId — convert from string
    try {
      await PushSubscription.deleteMany({ userId: admin._id })
    } catch (pushErr) {
      // Push cleanup failure is non-fatal — account is already revoked
      logger.warn('[admin/delete-account] Push subscription cleanup failed (non-fatal)', {
        adminId: actor.adminId,
        errorMessage: pushErr instanceof Error ? pushErr.message : String(pushErr),
      })
    }

    return NextResponse.json({
      ok:      true,
      message: 'Account deleted.',
    })
  } catch (error) {
    if (error instanceof Error) {
      if (
        error.message === 'AdminUnauthorized' ||
        error.message === 'AdminNotFound' ||
        error.message === 'AdminSessionExpired'
      ) {
        return NextResponse.json({ error: 'Admin authentication required.' }, { status: 401 })
      }
      if (error.message === 'AdminForbidden') {
        return NextResponse.json({ error: 'Insufficient permissions.' }, { status: 403 })
      }
    }
    logger.error('[admin/delete-account] Unexpected error', {
      errorMessage: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
