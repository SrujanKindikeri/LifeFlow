/**
 * lib/notifications/unsubscribe.ts
 *
 * Signed, stateless HMAC-SHA256 one-click unsubscribe tokens for notification emails.
 * Supports RFC 8058 List-Unsubscribe-Post and browser GET confirmation links.
 */

import crypto from 'node:crypto'

export type UnsubscribeCategory =
  | 'dailySummary'
  | 'weeklySummary'
  | 'monthlySummary'
  | 'taskReminders'
  | 'habitReminders'
  | 'spendingAlerts'
  | 'all'

const ALLOWED_CATEGORIES = new Set<UnsubscribeCategory>([
  'dailySummary',
  'weeklySummary',
  'monthlySummary',
  'taskReminders',
  'habitReminders',
  'spendingAlerts',
  'all',
])

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

function getSecret(): string {
  const s =
    process.env.UNSUBSCRIBE_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET
  if (s && s.length >= 16) return s
  if (process.env.NODE_ENV === 'production') {
    throw new Error('UNSUBSCRIBE_SECRET or SESSION_SECRET must be set in production')
  }
  return 'lifeflow-dev-unsubscribe-secret-32chars!'
}

function sign(payloadB64: string): string {
  return crypto
    .createHmac('sha256', getSecret())
    .update(payloadB64)
    .digest('base64url')
}

export function createUnsubscribeToken(
  userId: string,
  category: UnsubscribeCategory
): string {
  if (!userId || !ALLOWED_CATEGORIES.has(category)) {
    throw new Error('Invalid unsubscribe token arguments')
  }
  const payload = JSON.stringify({
    uid: userId,
    cat: category,
    exp: Date.now() + TOKEN_TTL_MS,
  })
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url')
  const sig = sign(payloadB64)
  return `${payloadB64}.${sig}`
}

export function verifyUnsubscribeToken(
  token: string
): { userId: string; category: UnsubscribeCategory } | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null

  const [payloadB64, providedSig] = parts
  if (!payloadB64 || !providedSig) return null

  const expectedSig = sign(payloadB64)
  const a = Buffer.from(providedSig, 'utf8')
  const b = Buffer.from(expectedSig, 'utf8')
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as { uid?: unknown; cat?: unknown; exp?: unknown }

    if (
      typeof decoded.uid !== 'string' ||
      !decoded.uid ||
      typeof decoded.cat !== 'string' ||
      !ALLOWED_CATEGORIES.has(decoded.cat as UnsubscribeCategory) ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp
    ) {
      return null
    }

    return {
      userId: decoded.uid,
      category: decoded.cat as UnsubscribeCategory,
    }
  } catch {
    return null
  }
}

export function buildUnsubscribeUrl(
  userId: string,
  category: UnsubscribeCategory,
  appUrl: string
): string {
  const token = createUnsubscribeToken(userId, category)
  const base = appUrl.replace(/\/+$/, '')
  return `${base}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`
}
