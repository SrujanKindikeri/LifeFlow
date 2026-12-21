import { NextRequest, NextResponse } from 'next/server'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { paymentPreferencesSchema } from '@/lib/validations'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const PAYMENT_SELECT = 'upiId accountStatus'

async function fetchPaymentUser(userId: string) {
  await connectDB()
  return User.findById(userId).select(PAYMENT_SELECT).maxTimeMS(6000).lean()
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })

    let user: Awaited<ReturnType<typeof fetchPaymentUser>>
    try {
      user = await fetchPaymentUser(auth.userId)
    } catch (err) {
      if (!isDatabaseUnavailableError(err)) throw err
      invalidateDBCache()
      user = await fetchPaymentUser(auth.userId)
    }

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (user.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Account suspended' }, { status: 403 })
    }

    return NextResponse.json({
      upiId: user.upiId ?? null,
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      console.error('[GET /api/profile/payment-preferences] DB unavailable:', err)
      return NextResponse.json(
        { error: 'Unable to load payment preferences right now. Please retry.', retryable: true },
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
    const parsed = paymentPreferencesSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Invalid payment preferences' },
        { status: 400 },
      )
    }

    await connectDB()
    const nextUpi = parsed.data.upiId ?? null
    const updated = await User.findByIdAndUpdate(
      auth.userId,
      { $set: { upiId: nextUpi } },
      { returnDocument: 'after', runValidators: true },
    )
      .select(PAYMENT_SELECT)
      .maxTimeMS(6000)
      .lean()

    if (!updated) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }
    if (updated.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Account suspended' }, { status: 403 })
    }

    return NextResponse.json({
      upiId: updated.upiId ?? null,
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      console.error('[PATCH /api/profile/payment-preferences] DB unavailable:', err)
      return NextResponse.json(
        { error: 'Unable to save payment preferences right now. Please retry.', retryable: true },
        { status: 503 },
      )
    }

    return handleApiAuthError(err)
  }
}
