import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Direct password-only admin login is disabled.
 * All accounts — including administrators and super administrators — must sign in
 * through the unified /api/auth/login flow with mandatory Email OTP verification.
 */
export async function POST(): Promise<NextResponse> {
  return NextResponse.json(
    {
      error: {
        code: 'OTP_REQUIRED',
        message: 'Administrator sign-in requires Email OTP verification via /login.',
      },
    },
    { status: 403 }
  )
}
