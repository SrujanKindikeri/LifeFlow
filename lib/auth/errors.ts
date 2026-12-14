import { NextResponse } from 'next/server'
import logger from '@/lib/logger'

/**
 * Shared authentication/error responder for protected LifeFlow API route handlers.
 */
export function handleApiAuthError(err: unknown): NextResponse {
  if (err instanceof Error) {
    if (err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }
    if (err.message === 'SessionExpired') {
      return NextResponse.json(
        { error: 'Your session expired due to inactivity. Please log in again.', code: 'SESSION_EXPIRED' },
        { status: 401 },
      )
    }
    if (err.message === 'AccountSuspended') {
      return NextResponse.json(
        { error: 'Your account has been suspended.', code: 'ACCOUNT_SUSPENDED' },
        { status: 403 },
      )
    }
    if (err.message === 'AccountDeleted') {
      return NextResponse.json(
        { error: 'Your account is scheduled for deletion.', code: 'ACCOUNT_DELETED' },
        { status: 403 },
      )
    }
    if (err.message === 'ConsentRequired') {
      return NextResponse.json(
        {
          error: 'You must accept the current Terms & Conditions and Privacy Policy to continue.',
          code: 'LEGAL_CONSENT_REQUIRED',
        },
        { status: 403 },
      )
    }
    if (err.message === 'UserNotFound') {
      return NextResponse.json({ error: 'Session invalid' }, { status: 401 })
    }
  }

  logger.error('[api-route] Unhandled route error', {
    errorMessage: err instanceof Error ? err.message.slice(0, 200) : String(err),
  })
  return NextResponse.json({ error: 'Request failed' }, { status: 500 })
}
