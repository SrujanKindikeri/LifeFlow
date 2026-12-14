import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { getClientIpTrusted } from '@/lib/ip'
import { sendSingleExpenseTransactionEmail } from '@/lib/moneyEmailReport'

export const dynamic = 'force-dynamic'

const bodySchema = z
  .object({
    recipientEmail: z.string().trim().email().max(200).optional(),
    subject: z.string().trim().max(200).optional(),
    message: z.string().trim().max(4000).optional(),
    includeNotes: z.boolean().optional(),
    idempotencyKey: z.string().trim().max(128).optional(),
  })
  .optional()

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params

    const ip = getClientIpTrusted(req)
    if (
      !checkRateLimit({
        key: `expense-email:user:${auth.userId}`,
        limit: 15,
        windowMs: 60 * 60_000,
      }).allowed ||
      (ip &&
        !checkRateLimit({
          key: `expense-email:ip:${ip}`,
          limit: 30,
          windowMs: 60 * 60_000,
        }).allowed)
    ) {
      return NextResponse.json(
        { sent: false, error: 'Too many email requests. Please try again later.' },
        { status: 429 },
      )
    }

    const rawBody = await req.json().catch(() => ({}))
    const parsed = bodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { sent: false, error: parsed.error.issues[0]?.message || 'Invalid request.' },
        { status: 400 },
      )
    }

    await connectDB()
    const res = await sendSingleExpenseTransactionEmail({
      userId: auth.userId,
      expenseId: id,
      recipientEmail: parsed.data?.recipientEmail,
      subject: parsed.data?.subject,
      message: parsed.data?.message,
      includeNotes: parsed.data?.includeNotes,
      idempotencyKey: parsed.data?.idempotencyKey,
    })

    return NextResponse.json(
      {
        sent: res.sent,
        deduplicated: res.deduplicated ?? false,
        messageId: res.messageId ?? null,
        error: res.error,
        errorCategory: res.errorCategory,
      },
      { status: res.status },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
