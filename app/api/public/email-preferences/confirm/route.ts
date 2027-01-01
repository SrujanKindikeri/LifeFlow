import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import {
  PublicOptInTokenError,
  confirmPublicEmailOptIn,
} from '@/lib/notifications/emailPreferenceService'

export const dynamic = 'force-dynamic'

const confirmSchema = z.object({
  token: z.string().trim().min(16, 'Invalid confirmation token.').max(256),
})

function getClientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  )
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const ip = getClientIp(req)
    const ipLimit = checkRateLimit({
      key: `public-optin-confirm-ip:${ip}`,
      limit: 20,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many confirmation attempts. Please try again later.' },
        { status: 429 },
      )
    }

    const raw = await req.json()
    const parsed = confirmSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid confirmation token.' },
        { status: 400 },
      )
    }

    await connectDB()
    const result = await confirmPublicEmailOptIn({
      token: parsed.data.token,
      ipAddress: ip,
      userAgent: req.headers.get('user-agent') || null,
    })

    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof PublicOptInTokenError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json(
      { error: 'Unable to confirm email notifications right now.' },
      { status: 500 },
    )
  }
}
