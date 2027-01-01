/**
 * GET / POST /api/notifications/unsubscribe
 *
 * Verifies a signed HMAC-SHA256 unsubscribe token and disables the corresponding
 * email notification category (or master switch for `all`).
 * Note: Mandatory security alerts are never suppressed by unsubscribe actions.
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import EmailPreferenceLog from '@/models/EmailPreferenceLog'
import {
  verifyUnsubscribeToken,
  type UnsubscribeCategory,
} from '@/lib/notifications/unsubscribe'
import { getAppUrl } from '@/lib/env'

export const dynamic = 'force-dynamic'

const CATEGORY_LABELS: Record<UnsubscribeCategory, string> = {
  dailySummary:   'Daily Summary emails',
  weeklySummary:  'Weekly Summary emails',
  monthlySummary: 'Monthly Summary emails',
  taskReminders:  'Task Reminder emails',
  habitReminders: 'Habit Reminder emails',
  spendingAlerts: 'Spending Alert emails',
  all:            'all scheduled notification emails',
}

async function applyUnsubscribe(userId: string, category: UnsubscribeCategory): Promise<boolean> {
  await connectDB()
  const existing = await User.findById(userId)
    .select('_id email emailNotifications.enabled')
    .lean<{ _id: unknown; email?: string; emailNotifications?: { enabled?: boolean } } | null>()
  if (!existing) return false

  const now = new Date()
  const updateFields: Record<string, unknown> =
    category === 'all'
      ? {
          'emailNotifications.enabled': false,
          emailConsentStatus: 'revoked',
          emailConsentAt: now,
          emailConsentSource: 'unsubscribe_link',
          emailPreferenceUpdatedAt: now,
        }
      : {
          [`emailNotifications.${category}`]: false,
          emailPreferenceUpdatedAt: now,
        }

  const updated = await User.findByIdAndUpdate(
    userId,
    { $set: updateFields },
    { new: true }
  ).select('_id').lean()

  if (updated && category === 'all') {
    await EmailPreferenceLog.create({
      userId,
      userEmail: (existing.email ?? '').trim().toLowerCase(),
      previousEnabled: existing.emailNotifications?.enabled === true,
      newEnabled: false,
      consentStatus: 'revoked',
      explicitConsent: false,
      consentVersion: 'v1',
      consentText: null,
      source: 'unsubscribe_link',
      actorUserId: userId,
    })
  }

  return Boolean(updated)
}

function renderHtml(title: string, message: string, ok: boolean, appUrl: string): string {
  const accent = ok ? '#10b981' : '#ef4444'
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} — LifeFlow</title>
  <style>
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:48px 16px;}
    .card{max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;box-shadow:0 4px 16px rgba(15,23,42,.06);}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;color:#fff;background:${accent};margin-bottom:14px;}
    h1{font-size:20px;margin:0 0 10px;}
    p{font-size:14px;line-height:1.6;color:#475569;margin:0 0 20px;}
    a.btn{display:inline-block;padding:10px 18px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;font-size:13px;font-weight:600;}
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${ok ? 'Preferences Updated' : 'Invalid Link'}</span>
    <h1>${title}</h1>
    <p>${message}</p>
    <a class="btn" href="${appUrl.replace(/\/+$/, '')}/app/profile">Manage Preferences in LifeFlow</a>
  </div>
</body>
</html>`
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const appUrl = getAppUrl()
  const token = req.nextUrl.searchParams.get('token') ?? ''
  const verified = verifyUnsubscribeToken(token)

  if (!verified) {
    return new NextResponse(
      renderHtml(
        'Unsubscribe link expired or invalid',
        'This unsubscribe link is invalid or has expired. Please update your email preferences from your LifeFlow Profile page.',
        false,
        appUrl
      ),
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    )
  }

  const found = await applyUnsubscribe(verified.userId, verified.category)
  if (!found) {
    return new NextResponse(
      renderHtml(
        'Account not found',
        'We could not locate an active LifeFlow account for this unsubscribe link.',
        false,
        appUrl
      ),
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    )
  }

  const label = CATEGORY_LABELS[verified.category]
  return new NextResponse(
    renderHtml(
      'You have been unsubscribed',
      `We turned off ${label} for your LifeFlow account. Mandatory account security alerts remain active to protect your account.`,
      true,
      appUrl
    ),
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  )
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let token = req.nextUrl.searchParams.get('token') ?? ''
  if (!token) {
    const contentType = req.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      const body = (await req.json().catch(() => ({}))) as { token?: string }
      token = typeof body.token === 'string' ? body.token : ''
    } else {
      const text = await req.text().catch(() => '')
      const params = new URLSearchParams(text)
      token = params.get('token') ?? ''
    }
  }

  const verified = verifyUnsubscribeToken(token)
  if (!verified) {
    return NextResponse.json(
      { error: 'Invalid or expired unsubscribe token.' },
      { status: 400 }
    )
  }

  const found = await applyUnsubscribe(verified.userId, verified.category)
  if (!found) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 })
  }

  return NextResponse.json({
    ok: true,
    category: verified.category,
  })
}
