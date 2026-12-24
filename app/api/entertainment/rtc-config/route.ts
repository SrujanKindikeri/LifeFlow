import { NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { getServerRtcConfig } from '@/lib/entertainment/rtcConfig'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    return NextResponse.json(getServerRtcConfig(auth.userId))
  } catch (err) {
    return handleApiAuthError(err)
  }
}
