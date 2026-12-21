import { NextResponse } from 'next/server'
import { handleApiAuthError } from '@/lib/auth/errors'
import logger from '@/lib/logger'

const AUTH_ERROR_MESSAGES = new Set([
  'Unauthorized',
  'SessionExpired',
  'AccountSuspended',
  'AccountDeleted',
  'ConsentRequired',
  'UserNotFound',
])

export function handleWorkApiError(operation: string, err: unknown): NextResponse {
  if (err instanceof Error && AUTH_ERROR_MESSAGES.has(err.message)) {
    return handleApiAuthError(err)
  }

  // MongoDB duplicate key error (E11000)
  if (
    err &&
    typeof err === 'object' &&
    'code' in err &&
    (err as { code?: unknown }).code === 11000
  ) {
    return NextResponse.json(
      { error: `${operation}: A duplicate record already exists.` },
      { status: 409 },
    )
  }

  // Mongoose ValidationError or CastError
  if (err instanceof Error && (err.name === 'ValidationError' || err.name === 'CastError')) {
    return NextResponse.json(
      { error: `${operation}: ${err.message}` },
      { status: 400 },
    )
  }

  const detail = err instanceof Error ? err.message : String(err)
  logger.error(`[work-api] ${operation} failed`, { error: detail.slice(0, 300) })
  return NextResponse.json(
    { error: `${operation} failed. Please try again.` },
    { status: 500 },
  )
}
