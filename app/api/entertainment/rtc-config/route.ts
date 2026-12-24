import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { resolveServerRtcConfig } from '@/lib/entertainment/rtcConfig'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const config = await resolveServerRtcConfig(auth.userId)
    return NextResponse.json(config)
  } catch (err) {
    return handleApiAuthError(err)
  }
}
