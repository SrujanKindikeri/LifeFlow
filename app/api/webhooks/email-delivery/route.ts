/**
 * POST /api/webhooks/email-delivery
 *
 * Delivery confirmation / bounce webhook for AcademicEmailDelivery,
 * EmailDeliveryEvent, and AcademicVerificationMessage.
 *
 * Protected by HMAC-SHA256 signature verification against
 * EMAIL_DELIVERY_WEBHOOK_SECRET (or ACADEMIC_INBOUND_WEBHOOK_SECRET).
 */

import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import AcademicEmailDelivery from '@/models/AcademicEmailDelivery'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import EmailDeliveryEvent from '@/models/EmailDeliveryEvent'

export const dynamic = 'force-dynamic'

function verifySignature(rawBody: string, sig: string | null, secret: string): boolean {
  if (!sig || !secret) return false
  const clean = sig.replace(/^sha256=/i, '').trim()
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const a = Buffer.from(clean, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.EMAIL_DELIVERY_WEBHOOK_SECRET || process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET || ''
  if (!secret) {
    return NextResponse.json({ error: 'Delivery webhook secret is not configured.' }, { status: 401 })
  }

  const rawBody = await req.text()
  const sig = req.headers.get('x-lifeflow-signature') || req.headers.get('x-webhook-signature')
  if (!verifySignature(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Invalid webhook signature.' }, { status: 403 })
  }

  let body: Record<string, unknown>
  try {
    body = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  const providerMessageId = String(body.providerMessageId ?? body.messageId ?? '').trim()
  const eventType = String(body.eventType ?? body.status ?? '').toLowerCase().trim()
  if (!providerMessageId || !['delivered', 'bounced', 'failed', 'sent'].includes(eventType)) {
    return NextResponse.json({ error: 'providerMessageId and valid eventType required.' }, { status: 400 })
  }

  await connectDB()
  const now = new Date()

  await Promise.all([
    AcademicEmailDelivery.updateMany(
      { providerMessageId },
      {
        $set: {
          status: eventType,
          ...(eventType === 'delivered' ? { deliveredAt: now } : {}),
          ...(eventType === 'bounced' ? { bouncedAt: now } : {}),
        },
      },
    ),
    AcademicVerificationMessage.updateMany(
      { providerMessageId },
      { $set: { deliveryStatus: eventType } },
    ),
    EmailDeliveryEvent.updateMany(
      { providerMessageId },
      { $set: { eventType, timestamp: now } },
    ),
  ])

  return NextResponse.json({ ok: true, providerMessageId, status: eventType })
}
