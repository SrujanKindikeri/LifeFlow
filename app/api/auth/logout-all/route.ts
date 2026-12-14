import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { getSession, requireAuth } from '@/lib/session'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import {
  clearRefreshCookie,
  revokeAllUserAuthSessions,
} from '@/lib/auth/refresh-sessions'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { parseUserAgent } from '@/lib/useragent'
import { recordSecurityEvent } from '@/models/SecurityEvent'
import logger from '@/lib/logger'

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth({ allowMissingConsent: true })
    const body = await req.json().catch(() => null)
    const keepCurrent = Boolean(body?.keepCurrent === true)

    await connectDB()
    const session = await getSession()
    const currentFamilyId = session.authFamilyId

    const revokedCount = await revokeAllUserAuthSessions(
      auth.userId,
      keepCurrent ? 'logout_other_devices' : 'logout_all',
      keepCurrent && currentFamilyId ? currentFamilyId : undefined,
    )

    if (!keepCurrent) {
      await User.updateOne(
        { _id: auth.userId },
        { $set: { sessionsInvalidBefore: new Date() } },
      ).catch(() => undefined)

      await UserSession.updateMany(
        { userId: auth.userId, status: 'active' },
        { $set: { status: 'logged_out', revokedAt: new Date() } },
      ).catch(() => undefined)

      await session.destroy()
    }

    const ipResult = resolveClientIp(req)
    const securityIp = isValidIp(ipResult.ip) ? ipResult.ip : null
    const parsedUa = parseUserAgent(req.headers.get('user-agent'))

    void recordSecurityEvent({
      userId: auth.userId,
      publicId: auth.lifeFlowId,
      eventType: 'logout',
      outcome: 'success',
      ip: securityIp,
      ipSource: ipResult.source,
      deviceCategory: parsedUa.deviceCategory,
      browser: parsedUa.browser,
      metadata: {
        scope: keepCurrent ? 'other_devices' : 'all_devices',
        revokedCount,
      },
    })

    const res = NextResponse.json({
      ok: true,
      revokedCount,
      signedOutCurrent: !keepCurrent,
      message: keepCurrent
        ? `Signed out of ${revokedCount} other session(s).`
        : 'Signed out of all devices.',
    })

    if (!keepCurrent) {
      clearRefreshCookie(res, req.headers)
    }

    return res
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg === 'Unauthorized' || msg === 'SessionExpired' || msg === 'UserNotFound' || msg === 'AccountDeleted') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[auth/logout-all]', { errorMessage: msg })
    return NextResponse.json({ error: 'Failed to sign out devices' }, { status: 500 })
  }
}
