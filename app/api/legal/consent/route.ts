import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { detectSignupSource, getUserConsentState, recordUserConsent } from '@/lib/legal/consent'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true, allowMissingConsent: true })
    await connectDB()
    const state = await getUserConsentState(auth.userId, 'user')
    return NextResponse.json(state)
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ allowMissingConsent: true })
    const body = (await req.json().catch(() => ({}))) as {
      acceptLegal?: boolean
      signupSource?: string
    }
    if (body?.acceptLegal !== true) {
      return NextResponse.json(
        { error: 'You must read and agree to the Terms & Conditions and Privacy Policy.' },
        { status: 400 },
      )
    }

    await connectDB()
    const source = detectSignupSource(req.headers, body.signupSource)
    const record = await recordUserConsent({
      userId: auth.userId,
      signupSource: source,
      eventType: 'reacceptance',
    })
    const state = await getUserConsentState(auth.userId)
    return NextResponse.json({
      ok: true,
      consentRecordId: record.consentRecordId,
      ...state,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
