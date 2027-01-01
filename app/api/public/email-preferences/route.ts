import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { requestPublicEmailOptIn } from '@/lib/notifications/emailPreferenceService'

export const dynamic = 'force-dynamic'

const publicOptInRequestSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  explicitConsent: z.literal(true, {
    message: 'Explicit consent is required to request email notifications.',
  }),
  consentText: z.string().max(500).optional(),
  // Optional honeypot field — bots filling this are silently ignored
  website: z.string().max(200).optional(),
})

const GENERIC_RESPONSE_MESSAGE =
  'If this email address is registered with LifeFlow, we have sent a confirmation link. Please check your inbox and open the link to enable email notifications.'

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
      key: `public-optin-ip:${ip}`,
      limit: 10,
      windowMs: 15 * 60_000,
    })
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many requests from this IP. Please try again later.' },
        { status: 429 },
      )
    }

    const raw = await req.json()
    const parsed = publicOptInRequestSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid request payload.' },
        { status: 400 },
      )
    }

    // Honeypot abuse check: return generic success without sending
    if (parsed.data.website && parsed.data.website.trim().length > 0) {
      return NextResponse.json({ ok: true, message: GENERIC_RESPONSE_MESSAGE })
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase()
    const emailLimit = checkRateLimit({
      key: `public-optin-email:${normalizedEmail}`,
      limit: 3,
      windowMs: 15 * 60_000,
    })
    if (!emailLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many confirmation requests for this email. Please check your inbox or wait a few minutes.' },
        { status: 429 },
      )
    }

    await connectDB()
    await requestPublicEmailOptIn({
      email: normalizedEmail,
      consentText: parsed.data.consentText,
      requestedIp: ip,
    })

    // Anti-enumeration: always return the same generic 200 response
    return NextResponse.json({
      ok: true,
      message: GENERIC_RESPONSE_MESSAGE,
    })
  } catch {
    return NextResponse.json(
      { error: 'Unable to process your request right now. Please try again later.' },
      { status: 500 },
    )
  }
}
