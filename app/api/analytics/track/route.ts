/**
 * POST /api/analytics/track
 *
 * Server-side page-view event recorder.  Called by user-facing page components
 * via a fire-and-forget fetch to record which LifeFlow section a user visited.
 *
 * SECURITY
 * ────────
 * • Requires a valid USER session (requireAuth).  Admin sessions are NOT
 *   accepted here — admins navigating the control panel are not tracked.
 * • Only the section label is recorded — no URL path, query params, or content.
 * • Deduplication key prevents double-counting from React double-renders or
 *   multiple tab refreshes within the same hour bucket.
 * • Duplicate inserts (E11000) are silently ignored — not an error.
 * • Returns 204 No Content on success so callers need not parse the response.
 *
 * REQUEST BODY
 * ────────────
 * { "section": "notes" }     — must be a member of TRACKED_SECTIONS
 *
 * USAGE (in a user-facing page Server Component)
 * ──────────────────────────────────────────────
 * // Fire-and-forget — never await, never surface errors to the user
 * void fetch('/api/analytics/track', {
 *   method:  'POST',
 *   headers: { 'Content-Type': 'application/json' },
 *   body:    JSON.stringify({ section: 'notes' }),
 * }).catch(() => {})
 *
 * Or from a Client Component using useEffect with a ref guard to fire once:
 * useEffect(() => {
 *   if (tracked.current) return
 *   tracked.current = true
 *   void fetch('/api/analytics/track', { ... })
 * }, [])
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth }               from '@/lib/session'
import { connectDB }                 from '@/lib/db'
import AnalyticsEvent, { TRACKED_SECTIONS } from '@/models/AnalyticsEvent'
import type { TrackedSection }       from '@/models/AnalyticsEvent'
import {
  detectUsagePlatform,
  recordFeatureUsage,
  resolveTrackedFeatureKey,
} from '@/lib/analytics/feature-usage'
import type { FeatureUsageAction } from '@/models/FeatureUsageEvent'
import mongoose                      from 'mongoose'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ── Auth ─────────────────────────────────────────────────────────────────
  let user: { userId: string }
  try {
    user = await requireAuth()
  } catch {
    // Return 204 even on auth failure to avoid leaking auth state to
    // fire-and-forget callers that never check the response.
    return new NextResponse(null, { status: 204 })
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let section: string
  let action: FeatureUsageAction = 'open'
  try {
    const body = await req.json()
    section = typeof body?.section === 'string' ? body.section.trim() : ''
    if (
      typeof body?.action === 'string' &&
      ['open', 'create', 'update', 'complete', 'delete'].includes(body.action)
    ) {
      action = body.action as FeatureUsageAction
    }
  } catch {
    return new NextResponse(null, { status: 204 })
  }

  // ── Validate section or feature key ──────────────────────────────────────
  const featureEntry = resolveTrackedFeatureKey(section)
  const isLegacySection = TRACKED_SECTIONS.includes(section as TrackedSection)
  if (!isLegacySection && !featureEntry) {
    return new NextResponse(null, { status: 204 })
  }

  // ── Build deduplication key ───────────────────────────────────────────────
  const now        = new Date()
  const dateString = now.toISOString().slice(0, 10)   // "YYYY-MM-DD"
  const hour       = now.getUTCHours()
  const key        = `${user.userId}:${section}:${dateString}:${hour}`

  // ── Persist (duplicate silently ignored) ──────────────────────────────────
  try {
    await connectDB()
    if (isLegacySection && action === 'open') {
      await AnalyticsEvent.create({
        userId:     new mongoose.Types.ObjectId(user.userId),
        section:    section as TrackedSection,
        dateString,
        hour,
        key,
      }).catch((err: { code?: number }) => {
        if (err?.code !== 11000) throw err
      })
    }

    if (featureEntry) {
      await recordFeatureUsage({
        userId: user.userId,
        featureKey: featureEntry.featureKey,
        action,
        platform: detectUsagePlatform(req.headers),
        dedupKey: `${action}:${user.userId}:${featureEntry.featureKey}:${dateString}:${hour}`,
        timestamp: now,
      })
    }
  } catch (err) {
    // E11000 duplicate key — normal, ignore
    const mongoCode = (err as { code?: number }).code
    if (mongoCode !== 11000) {
      // Non-duplicate error — log but never surface to caller
      const { default: logger } = await import('@/lib/logger')
      logger.error('[analytics/track] Failed to record event', {
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return new NextResponse(null, { status: 204 })
}
