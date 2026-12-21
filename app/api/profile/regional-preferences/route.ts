import { NextRequest, NextResponse } from 'next/server'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { regionalPreferencesSchema } from '@/lib/validations'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const REGIONAL_SELECT = 'currency timezone accountStatus'

async function fetchRegionalUser(userId: string) {
  await connectDB()
  return User.findById(userId).select(REGIONAL_SELECT).maxTimeMS(6000).lean()
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })

    let user: Awaited<ReturnType<typeof fetchRegionalUser>>
    try {
      user = await fetchRegionalUser(auth.userId)
    } catch (err) {
      if (!isDatabaseUnavailableError(err)) throw err
      invalidateDBCache()
      user = await fetchRegionalUser(auth.userId)
    }

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (user.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Account suspended' }, { status: 403 })
    }

    return NextResponse.json({
      currency: user.currency || 'INR',
      timezone: user.timezone || 'Asia/Kolkata',
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      console.error('[GET /api/profile/regional-preferences] DB unavailable:', err)
      return NextResponse.json(
        { error: 'Unable to load regional preferences right now. Please retry.', retryable: true },
        { status: 503 },
      )
    }

    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = regionalPreferencesSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid regional preferences' },
        { status: 400 },
      )
    }

    await connectDB()
    const updated = await User.findByIdAndUpdate(
      auth.userId,
      {
        $set: {
          currency: parsed.data.currency,
          timezone: parsed.data.timezone,
        },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .select(REGIONAL_SELECT)
      .maxTimeMS(6000)
      .lean()

    if (!updated) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (updated.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Account suspended' }, { status: 403 })
    }

    return NextResponse.json({
      currency: updated.currency || 'INR',
      timezone: updated.timezone || 'Asia/Kolkata',
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      console.error('[PATCH /api/profile/regional-preferences] DB unavailable:', err)
      return NextResponse.json(
        { error: 'Unable to save regional preferences right now. Please retry.', retryable: true },
        { status: 503 },
      )
    }

    return handleApiAuthError(err)
  }
}
