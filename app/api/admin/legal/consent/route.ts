import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requireAdmin } from '@/lib/admin-auth'
import { detectSignupSource, getUserConsentState, recordUserConsent } from '@/lib/legal/consent'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const admin = await requireAdmin({ skipActivityUpdate: true, allowMissingConsent: true })
    await connectDB()
    const state = await getUserConsentState(admin.adminId, 'admin')
    return NextResponse.json(state)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin({ allowMissingConsent: true })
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
      userId: admin.adminId,
      accountType: 'admin',
      signupSource: source,
      eventType: 'reacceptance',
    })
    const state = await getUserConsentState(admin.adminId, 'admin')
    return NextResponse.json({
      ok: true,
      consentRecordId: record.consentRecordId,
      ...state,
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
