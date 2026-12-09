import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { getSession } from '@/lib/session'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'

export async function POST() {
  try {
    const session = await getSession()
    if (session.challengeId) {
      await connectDB()
      await AuthOtpChallenge.updateOne(
        { challengeId: session.challengeId, used: false },
        { $set: { used: true } }
      )
    }
    session.twoFactorPending = false
    session.pendingUserId = undefined
    session.challengeId = undefined
    session.pendingAccountType = undefined
    session.twoFactorPendingAt = undefined
    await session.save()
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: true })
  }
}
