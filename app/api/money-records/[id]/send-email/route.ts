import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { getClientIpTrusted } from '@/lib/ip'
import {
  getMoneyRecordEmailPreviewAndHistory,
  sendSingleMoneyRecordEmail,
} from '@/lib/moneyEmailReport'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  confirmed: z.literal(true, {
    message: 'Explicit confirmation is required before sending the email.',
  }),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(4000).optional(),
  includeNotes: z.boolean().optional(),
  idempotencyKey: z.string().trim().max(128).optional(),
})

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { id } = await params
    await connectDB()

    const previewRes = await getMoneyRecordEmailPreviewAndHistory({
      userId: auth.userId,
      recordId: id,
    })

    if (!previewRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: previewRes.error,
          history: previewRes.history,
        },
        { status: previewRes.status },
      )
    }

    return NextResponse.json({
      ok: true,
      recipient: previewRes.recipient,
      preview: previewRes.preview,
      history: previewRes.history,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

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
        key: `money-email:user:${auth.userId}`,
        limit: 15,
        windowMs: 60 * 60_000,
      }).allowed ||
      (ip &&
        !checkRateLimit({
          key: `money-email:ip:${ip}`,
          limit: 30,
          windowMs: 60 * 60_000,
        }).allowed)
    ) {
      return NextResponse.json(
        { sent: false, error: 'Too many report emails requested. Please try again later.' },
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
    const res = await sendSingleMoneyRecordEmail({
      userId: auth.userId,
      recordId: id,
      subject: parsed.data.subject,
      message: parsed.data.message,
      includeNotes: parsed.data.includeNotes,
      idempotencyKey: parsed.data.idempotencyKey,
    })

    return NextResponse.json(
      {
        sent: res.sent,
        deduplicated: res.deduplicated ?? false,
        messageId: res.messageId ?? null,
        recipientMaskedEmail: res.recipientMaskedEmail ?? null,
        recipientName: res.recipientName ?? null,
        error: res.error,
        errorCategory: res.errorCategory,
      },
      { status: res.status },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
