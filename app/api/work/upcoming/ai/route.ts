import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleWorkApiError } from '@/lib/work/api-error'
import { parseUpcomingNaturalLanguage } from '@/lib/work/upcoming-ai'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const aiParseSchema = z.object({
  message: z.string().trim().min(2).max(600),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = await req.json().catch(() => null)
    const parsed = aiParseSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? 'Please enter a message for LifeFlow AI.' },
        { status: 400 },
      )
    }

    await connectDB()
    const user = await User.findById(auth.userId)
      .select('timezone currency')
      .lean<{ timezone?: string; currency?: string } | null>()

    const result = await parseUpcomingNaturalLanguage({
      message: parsed.data.message,
      timezone: user?.timezone || 'UTC',
      currency: user?.currency || 'INR',
    })

    return NextResponse.json({
      ok: true,
      ...result,
      // Never auto-saved; explicit user confirmation is required via POST /api/work/upcoming
      requiresConfirmation: true,
    })
  } catch (err) {
    return handleWorkApiError('Parsing upcoming AI prompt', err)
  }
}
