import { NextRequest, NextResponse } from 'next/server'
import { runFullCinemaSync } from '@/lib/entertainment/cinema-sync'

export const dynamic = 'force-dynamic'

function isAuthorizedJob(req: NextRequest): boolean {
  const secret = process.env.SCHEDULER_SECRET || process.env.CRON_SECRET || ''
  if (!secret) return false
  const auth = req.headers.get('authorization') || ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  return token === secret
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!isAuthorizedJob(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const summary = await runFullCinemaSync()
  return NextResponse.json({ ok: true, summary })
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return POST(req)
}
