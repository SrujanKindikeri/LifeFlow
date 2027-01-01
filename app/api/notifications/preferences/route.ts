import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import {
  ExplicitConsentRequiredError,
  PreferenceAccountInactiveError,
  PreferenceUserNotFoundError,
  getUserEmailPreferenceState,
  updateUserEmailPreference,
} from '@/lib/notifications/emailPreferenceService'

export const dynamic = 'force-dynamic'

const updatePreferenceSchema = z.object({
  enabled: z.boolean(),
  explicitConsent: z.boolean().optional(),
  consentText: z.string().max(500).optional(),
  source: z
    .enum(['email_preferences_page', 'profile_settings', 'api'])
    .optional(),
  categories: z
    .object({
      taskReminders: z.boolean().optional(),
      habitReminders: z.boolean().optional(),
      spendingAlerts: z.boolean().optional(),
      dailySummary: z.boolean().optional(),
      weeklySummary: z.boolean().optional(),
      monthlySummary: z.boolean().optional(),
    })
    .optional(),
})

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const state = await getUserEmailPreferenceState(auth.userId)
    return NextResponse.json(state)
  } catch (err) {
    if (err instanceof PreferenceUserNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 })
    }
    const msg = err instanceof Error ? err.message : 'Unauthorized'
    const status =
      msg === 'Unauthorized' || msg === 'SessionExpired' || msg === 'UserNotFound'
        ? 401
        : 500
    return NextResponse.json({ error: msg }, { status })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const raw = await req.json()
    const parsed = updatePreferenceSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid preference payload' },
        { status: 400 }
      )
    }

    const ipAddress =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      null
    const userAgent = req.headers.get('user-agent') || null

    const state = await updateUserEmailPreference({
      userId: auth.userId,
      enabled: parsed.data.enabled,
      explicitConsent: parsed.data.explicitConsent,
      consentText: parsed.data.consentText,
      categories: parsed.data.categories,
      source: parsed.data.source ?? 'email_preferences_page',
      actorUserId: auth.userId,
      ipAddress,
      userAgent,
    })

    return NextResponse.json(state)
  } catch (err) {
    if (err instanceof ExplicitConsentRequiredError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err instanceof PreferenceAccountInactiveError) {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    if (err instanceof PreferenceUserNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 })
    }
    const msg = err instanceof Error ? err.message : 'Failed to update email preferences'
    const status =
      msg === 'Unauthorized' || msg === 'SessionExpired' || msg === 'UserNotFound'
        ? 401
        : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
