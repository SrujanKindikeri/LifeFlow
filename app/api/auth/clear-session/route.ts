import { NextRequest, NextResponse } from 'next/server'
import { getSession, resolvePublicOrigin, shouldUseSecureCookie } from '@/lib/session'
import logger from '@/lib/logger'

export const dynamic = 'force-dynamic'

const SAFE_REASONS = [
  'session_expired',
  'inactivity_expired',
  'absolute_expired',
  'session_revoked',
] as const

export async function GET(req: NextRequest) {
  try {
    const session = await getSession()
    await session.destroy()
  } catch (err) {
    // Log but never block — the redirect to /login must always happen so the
    // user can re-authenticate. If destroy() failed the old cookie will be
    // rejected by iron-session on the next request anyway (wrong/missing data).
    logger.warn('[clear-session] session.destroy() failed, redirecting anyway', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }

  // Forward a safe reason param so the login page can show a contextual message.
  // Whitelist the allowed values — never reflect arbitrary user input.
  const rawReason = new URL(req.url).searchParams.get('reason')
  const reason = SAFE_REASONS.includes(rawReason as (typeof SAFE_REASONS)[number])
    ? rawReason
    : null

  const loginUrl = new URL('/login', resolvePublicOrigin(req))
  if (reason) loginUrl.searchParams.set('reason', reason)

  // Use a 302 (temporary) so browsers do not cache the clear-session URL as
  // a permanent redirect to /login.
  const response = NextResponse.redirect(loginUrl, { status: 302 })
  const secure = shouldUseSecureCookie(req.headers)
  const expiredCookieOpts = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    maxAge: 0,
    expires: new Date(0),
  }
  response.cookies.set('lifeflow_session', '', expiredCookieOpts)
  response.cookies.set('lifeflow_admin_session', '', expiredCookieOpts)
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate')
  return response
}
