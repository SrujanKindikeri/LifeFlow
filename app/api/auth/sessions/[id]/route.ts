import mongoose from 'mongoose'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { getSession, requireAuth } from '@/lib/session'
import { clearRefreshCookie, revokeAuthSessionById } from '@/lib/auth/refresh-sessions'
import logger from '@/lib/logger'

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth({ allowMissingConsent: true })
    const { id } = await context.params

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Invalid session ID' }, { status: 400 })
    }

    await connectDB()
    const revoked = await revokeAuthSessionById(id, auth.userId, 'user_revoked')
    if (!revoked) {
      return NextResponse.json({ error: 'Session not found' }, { status: 404 })
    }

    const session = await getSession()
    const revokedCurrent = Boolean(session.authFamilyId && revoked.familyId === session.authFamilyId)

    if (revokedCurrent) {
      await session.destroy()
    }

    const res = NextResponse.json({
      ok: true,
      revokedCurrent,
      message: revokedCurrent ? 'Current session revoked.' : 'Session revoked.',
    })

    if (revokedCurrent) {
      clearRefreshCookie(res, req.headers)
    }

    return res
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg === 'Unauthorized' || msg === 'SessionExpired' || msg === 'UserNotFound' || msg === 'AccountDeleted') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[auth/sessions/[id] DELETE]', { errorMessage: msg })
    return NextResponse.json({ error: 'Failed to revoke session' }, { status: 500 })
  }
}
