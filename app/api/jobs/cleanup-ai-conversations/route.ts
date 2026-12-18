/**
 * POST /api/jobs/cleanup-ai-conversations
 * GET  /api/jobs/cleanup-ai-conversations
 *
 * Scheduled daily cleanup job that permanently deletes expired LifeFlow AI
 * conversations (expiresAt <= now) and their associated messages.
 *
 * Protected by SCHEDULER_SECRET / CRON_SECRET. Fully idempotent.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { runExpiredAiConversationCleanup } from '@/lib/ai/conversationRetention'
import logger from '@/lib/logger'

export const dynamic = 'force-dynamic'

function getConfiguredSecret(): string | null {
  return process.env.SCHEDULER_SECRET || process.env.CRON_SECRET || null
}

function isAuthorized(req: NextRequest): boolean {
  const secret = getConfiguredSecret()
  if (!secret) return false

  const authHeader = req.headers.get('authorization') ?? ''
  if (authHeader === `Bearer ${secret}`) return true

  const querySecret = req.nextUrl.searchParams.get('secret') ?? ''
  if (querySecret === secret) return true

  return false
}

async function handleRequest(req: NextRequest): Promise<NextResponse> {
  if (!getConfiguredSecret()) {
    logger.error('[jobs/cleanup-ai-conversations] No scheduler secret configured')
    return NextResponse.json(
      { error: 'Scheduler secret is not configured.' },
      { status: 503 },
    )
  }

  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  await connectDB()
  const report = await runExpiredAiConversationCleanup(new Date())
  return NextResponse.json(report, { status: report.ok ? 200 : 500 })
}

export async function GET(req: NextRequest) {
  return handleRequest(req)
}

export async function POST(req: NextRequest) {
  return handleRequest(req)
}
