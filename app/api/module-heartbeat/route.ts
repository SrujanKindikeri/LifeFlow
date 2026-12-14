/**
 * POST /api/module-heartbeat
 *
 * Receives a heartbeat from an authenticated user who is actively viewing
 * a LifeFlow module page. Upserts an ActivityHeartbeat document so that
 * admins can see who is active now, recently active, or inactive.
 *
 * SECURITY
 * ────────
 * • Requires a valid USER session (requireAuth). Admin sessions are rejected.
 * • userId and publicId are derived from the server-verified session —
 *   never from client-supplied values.
 * • Only the module label is accepted from the client; no content or PII.
 *
 * THROTTLING
 * ──────────
 * The client should send heartbeats at a configurable interval
 * (default 60 s, controlled by HEARTBEAT_INTERVAL_SECONDS on the client).
 * The server upsert is idempotent — multiple rapid heartbeats for the same
 * (userId, sessionId) simply update lastSeenAt.
 *
 * MULTI-TAB HANDLING
 * ──────────────────
 * Each browser tab generates its own sessionId (UUID). The unique index on
 * (userId, sessionId) means multiple tabs produce multiple documents, which
 * are distinguishable in the admin dashboard as separate sessions.
 *
 * REQUEST BODY
 * ────────────
 * {
 *   "module":    "notes" | "tasks" | "habits" | "projects" | "expenses" | "subscriptions",
 *   "sessionId": "<uuid>"          // client-generated per tab
 * }
 *
 * RESPONSE
 * ─────────
 * 204 No Content on success — fire-and-forget friendly.
 * 204 on auth failure too — avoids leaking auth state to fire-and-forget callers.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth }               from '@/lib/session'
import { connectDB }                 from '@/lib/db'
import ActivityHeartbeat             from '@/models/ActivityHeartbeat'
import type { ModuleName }           from '@/models/ModuleEvent'
import { MODULE_NAMES }              from '@/models/ModuleEvent'
import { upsertSessionFromHeartbeat } from '@/lib/session-tracking'
import mongoose                      from 'mongoose'

export const dynamic = 'force-dynamic'

// ── UUID validation (RFC 4122 v4 format, relaxed) ─────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ── Parse body first so passive heartbeats don't falsely extend idle expiry ─
  let moduleRecord: string
  let sessionId: string
  let userActive = false
  let bodyPlatform: string | null = null
  let bodyVersion: string | null = null
  let currentRoute: string | null = null
  let syncStatus: {
    lastSyncAt?: Date | null
    pendingCount?: number
    failedCount?: number
    lastError?: string | null
  } | null = null
  try {
    const body = await req.json()
    moduleRecord = typeof body?.module === 'string' ? body.module.trim() : ''
    sessionId    = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
    userActive   = body?.userActive === true
    bodyPlatform = typeof body?.platform === 'string' ? body.platform.trim().toLowerCase() : null
    bodyVersion  = typeof body?.appVersion === 'string' ? body.appVersion.trim().slice(0, 40) : null
    currentRoute = typeof body?.currentRoute === 'string' ? body.currentRoute.trim().slice(0, 120) : null
    if (body?.syncStatus && typeof body.syncStatus === 'object') {
      const s = body.syncStatus as Record<string, unknown>
      const parsedDate = typeof s.lastSyncAt === 'string' && !isNaN(Date.parse(s.lastSyncAt))
        ? new Date(s.lastSyncAt)
        : null
      syncStatus = {
        lastSyncAt: parsedDate,
        pendingCount: typeof s.pendingCount === 'number' && s.pendingCount >= 0 ? Math.min(10000, Math.floor(s.pendingCount)) : 0,
        failedCount: typeof s.failedCount === 'number' && s.failedCount >= 0 ? Math.min(10000, Math.floor(s.failedCount)) : 0,
        lastError: typeof s.lastError === 'string' && s.lastError.trim() ? s.lastError.trim().slice(0, 300) : null,
      }
    }
  } catch {
    return new NextResponse(null, { status: 204 })
  }

  const clientHeader = req.headers.get('x-lifeflow-client')?.trim().toLowerCase()
  const ua = req.headers.get('user-agent') ?? ''
  const platform: 'web' | 'desktop' | 'android' =
    clientHeader === 'mobile' || bodyPlatform === 'android'
      ? 'android'
      : ua.includes('LifeFlowDesktop') || bodyPlatform === 'desktop'
        ? 'desktop'
        : 'web'

  // ── Auth ─────────────────────────────────────────────────────────────────
  let user: { userId: string; lifeFlowId: string }
  try {
    user = await requireAuth({ skipActivityUpdate: !userActive })
  } catch {
    // Return 204 even on auth failure to avoid leaking auth state
    return new NextResponse(null, { status: 204 })
  }

  // ── Validate ──────────────────────────────────────────────────────────────
  if (!UUID_RE.test(sessionId)) {
    return new NextResponse(null, { status: 204 })
  }
  const validModule = MODULE_NAMES.includes(moduleRecord as ModuleName)
    ? (moduleRecord as ModuleName)
    : null

  // ── Upsert heartbeat & session telemetry ──────────────────────────────────
  try {
    await connectDB()

    const now = new Date()

    if (validModule) {
      await ActivityHeartbeat.findOneAndUpdate(
        { userId: new mongoose.Types.ObjectId(user.userId), sessionId },
        {
          $set: {
            module: validModule,
            lastSeenAt: now,
            platform,
            ...(bodyVersion ? { appVersion: bodyVersion } : {}),
          },
          $setOnInsert: {
            publicId:       user.lifeFlowId,
            sessionStartedAt: now,
          },
        },
        { upsert: true, returnDocument: 'after' },
      )
    }

    const sessionResult = await upsertSessionFromHeartbeat({
      userId:   user.userId,
      publicId: user.lifeFlowId,
      sessionId,
      module:   validModule,
      req,
      platform,
      appVersion: bodyVersion,
      currentRoute,
      syncStatus,
    })

    if (sessionResult.revoked) {
      return new NextResponse(null, { status: 410 })
    }
  } catch (err) {
    // Non-fatal — heartbeat failures must never surface to the user
    const { default: logger } = await import('@/lib/logger')
    logger.warn('[module-heartbeat] Failed to upsert heartbeat', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }

  return new NextResponse(null, { status: 204 })
}
