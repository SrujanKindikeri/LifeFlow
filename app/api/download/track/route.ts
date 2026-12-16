import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/logger'

const trackSchema = z.object({
  platform: z.enum(['android', 'windows', 'website']),
  version: z.string().trim().max(32).optional(),
})

export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = await req.json().catch(() => ({}))
  const parsed = trackSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid platform' }, { status: 400 })
  }

  // Privacy-safe aggregate telemetry: no IP, no userId, no email stored.
  logger.info('[download] Universal download clicked', {
    platform: parsed.data.platform,
    version: parsed.data.version ?? 'unknown',
  })

  return NextResponse.json({ ok: true })
}
