import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { getSession, requireAuth } from '@/lib/session'
import AuthSession from '@/models/AuthSession'
import logger from '@/lib/logger'

export async function GET() {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: true })
    await connectDB()

    const session = await getSession()
    const currentFamilyId = session.authFamilyId ?? null
    const now = new Date()

    const records = await AuthSession.find({
      userId: auth.userId,
      revokedAt: null,
      expiresAt: { $gt: now },
      absoluteExpiresAt: { $gt: now },
    })
      .select('familyId deviceName platform browser os persistent lastActiveAt createdAt expiresAt')
      .sort({ lastActiveAt: -1 })
      .limit(50)
      .lean<
        Array<{
          _id: unknown
          familyId: string
          deviceName: string
          platform: string
          browser: string
          os: string
          persistent: boolean
          lastActiveAt: Date
          createdAt: Date
          expiresAt: Date
        }>
      >()

    const sessions = records.map((s) => ({
      id: String(s._id),
      deviceName: s.deviceName || 'Unknown device',
      platform: s.platform || 'web',
      browser: s.browser || 'Unknown',
      os: s.os || 'Unknown',
      persistent: Boolean(s.persistent),
      lastActiveAt: s.lastActiveAt instanceof Date ? s.lastActiveAt.toISOString() : new Date(s.lastActiveAt).toISOString(),
      createdAt: s.createdAt instanceof Date ? s.createdAt.toISOString() : new Date(s.createdAt).toISOString(),
      expiresAt: s.expiresAt instanceof Date ? s.expiresAt.toISOString() : new Date(s.expiresAt).toISOString(),
      isCurrent: Boolean(currentFamilyId && s.familyId === currentFamilyId),
    }))

    return NextResponse.json({ sessions })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg === 'Unauthorized' || msg === 'SessionExpired' || msg === 'UserNotFound' || msg === 'AccountDeleted') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[auth/sessions GET]', { errorMessage: msg })
    return NextResponse.json({ error: 'Failed to load active sessions' }, { status: 500 })
  }
}
