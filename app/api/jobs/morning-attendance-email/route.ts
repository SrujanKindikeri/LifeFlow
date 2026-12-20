import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import { sendMorningTimetableEmailForUser } from '@/lib/academic/morning-email'

export const dynamic = 'force-dynamic'

function isAuthorizedJobRequest(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  return header === secret
}

export async function POST(req: NextRequest) {
  if (!isAuthorizedJobRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  await connectDB()
  const userIds = await AcademicTimetableEntry.distinct('userId')
  let sentCount = 0
  let skippedCount = 0
  let failedCount = 0

  for (const uid of userIds) {
    const res = await sendMorningTimetableEmailForUser({ userId: uid.toString() })
    if (res.sent) sentCount++
    else if (res.reason === 'send_failed') failedCount++
    else skippedCount++
  }

  return NextResponse.json({
    ok: true,
    usersChecked: userIds.length,
    sentCount,
    skippedCount,
    failedCount,
  })
}
