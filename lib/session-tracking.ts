/**
 * lib/session-tracking.ts — Shared helpers for the session monitoring system.
 *
 * Centralizes the logic for:
 *   • Creating / updating UserSession records from heartbeats
 *   • Computing presence states (active / idle / expired)
 *   • Revoking sessions (secure server-side action)
 *   • Marking sessions as logged out
 *
 * All functions are non-fatal — telemetry failures never block normal
 * LifeFlow features.  They are called fire-and-forget from route handlers.
 */

import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { resolveClientIp, isValidIp } from '@/lib/ip'
import { parseUserAgent } from '@/lib/useragent'
import UserSession, { computePresenceStatus } from '@/models/UserSession'
import type { ModuleName } from '@/models/ModuleEvent'

/** Ensure DB is connected, skipping env validation if already connected. */
async function ensureConnected(): Promise<void> {
  if (mongoose.connection.readyState === 1) return
  await connectDB()
}

// ── Upsert a UserSession from a heartbeat ────────────────────────────────────

/**
 * Create or update a UserSession record from an incoming heartbeat.
 *
 * Called by the heartbeat route after the session is authenticated.
 * This captures the IP and device info from the request and upserts
 * the UserSession document alongside the ActivityHeartbeat.
 *
 * Non-fatal: errors are caught and logged, never propagated.
 *
 * @returns The updated UserSession document (or null on failure), and
 *          whether the session is currently revoked.
 */
export function computeSessionHash(sessionId: unknown): string | null {
  if (typeof sessionId !== 'string') return null
  const trimmed = sessionId.trim()
  if (!trimmed) return null
  return crypto.createHash('sha256').update(trimmed).digest('hex')
}

export async function upsertSessionFromHeartbeat(params: {
  userId:       string
  publicId:     string
  sessionId:    string
  module:       ModuleName | null
  req:          NextRequest
  platform?:    'web' | 'desktop' | 'android'
  appVersion?:  string | null
  currentRoute?: string | null
  syncStatus?: {
    lastSyncAt?:   Date | null
    pendingCount?: number
    failedCount?:  number
    lastError?:    string | null
  } | null
}): Promise<{ revoked: boolean }> {
  try {
    const sessionHash = computeSessionHash(params.sessionId)
    if (!sessionHash || !mongoose.Types.ObjectId.isValid(params.userId)) {
      const logger = (await import('@/lib/logger')).default
      logger.warn('[session-tracking] Skipping session upsert: missing or invalid session identifier', {
        hasValidUserId: mongoose.Types.ObjectId.isValid(params.userId),
      })
      return { revoked: false }
    }

    await ensureConnected()

    const now = new Date()
    const userObjectId = new mongoose.Types.ObjectId(params.userId)
    const cleanSessionId = params.sessionId.trim()

    // ── Resolve IP (trusted-proxy-aware) ────────────────────────────────────
    const ipResult = resolveClientIp(params.req)
    const ip = isValidIp(ipResult.ip) ? ipResult.ip : null
    const ipSource = ipResult.source

    // ── Parse User-Agent (safe, non-fatal) ──────────────────────────────────
    const rawUa = params.req.headers.get('user-agent')
    const parsed = parseUserAgent(rawUa)

    // ── Check if session is already revoked ─────────────────────────────────
    const existing = await UserSession.findOne(
      {
        userId: userObjectId,
        sessionId: cleanSessionId,
      },
      { status: 1, sessionHash: 1 },
    ).lean<{ status: string; sessionHash?: string | null } | null>()

    if (existing?.status === 'revoked') {
      // Session is revoked — don't update it, signal revocation
      return { revoked: true }
    }

    const updateSet: Record<string, unknown> = {
      ip,
      ipSource,
      browser:        parsed.browser,
      browserVersion: parsed.browserVersion,
      os:             parsed.os,
      osVersion:      parsed.osVersion,
      deviceCategory: parsed.deviceCategory,
      lastModule:     params.module,
      lastSeenAt:     now,
      ...(params.platform ? { platform: params.platform } : {}),
      ...(params.appVersion ? { appVersion: params.appVersion } : {}),
      ...(params.currentRoute ? { currentRoute: params.currentRoute } : {}),
      ...(params.syncStatus ? { syncStatus: params.syncStatus } : {}),
      status: 'active',
    }
    if (existing && !existing.sessionHash) {
      updateSet.sessionHash = sessionHash
    }

    // ── Upsert UserSession (with concurrent E11000 safety) ───────────────────
    try {
      await UserSession.findOneAndUpdate(
        { userId: userObjectId, sessionId: cleanSessionId },
        {
          $set: updateSet,
          $setOnInsert: {
            publicId:         params.publicId,
            sessionHash,
            sessionStartedAt: now,
          },
        },
        { upsert: true, returnDocument: 'after' },
      )
    } catch (upsertErr: unknown) {
      const code = (upsertErr as { code?: number })?.code
      if (code === 11000) {
        await UserSession.updateOne(
          { userId: userObjectId, sessionId: cleanSessionId },
          { $set: updateSet },
        ).catch(() => undefined)
      } else {
        throw upsertErr
      }
    }

    return { revoked: false }
  } catch (err) {
    // Non-fatal — telemetry failures must never surface to the user
    const logger = (await import('@/lib/logger')).default
    logger.warn('[session-tracking] Failed to upsert session', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return { revoked: false }
  }
}

// ── Revoke a session ─────────────────────────────────────────────────────────

/**
 * Revoke a specific user session by (userId, sessionId).
 *
 * This is a SECURE SERVER-SIDE ACTION — only called from admin API routes
 * after requireAdmin() has verified the caller is an authorized admin.
 *
 * What revocation does:
 *   1. Marks the UserSession as 'revoked' with the revoking admin's ID.
 *   2. Records a SecurityEvent for the audit trail.
 *   3. The heartbeat route will stop updating this session (it detects
 *      the 'revoked' status and returns 410 Gone).
 *   4. The actual cookie session expires naturally via the idle/absolute
 *      timeout mechanism — we do not weaken authentication to force it.
 *
 * @returns true if the session was found and revoked, false if not found.
 */
export async function revokeSession(params: {
  userId:       string
  sessionId:    string
  revokedBy:    string  // adminId
  revokeReason?: string
  adminName?:    string  // for SecurityEvent metadata
}): Promise<boolean> {
  await ensureConnected()

  const result = await UserSession.findOneAndUpdate(
    {
      userId: new mongoose.Types.ObjectId(params.userId),
      sessionId: params.sessionId,
    },
    {
      $set: {
        status:       'revoked',
        revokedAt:    new Date(),
        revokedBy:    params.revokedBy,
        revokeReason: (params.revokeReason ?? '').slice(0, 500) || null,
      },
    },
    { returnDocument: 'after' },
  ).lean<{ publicId: string | null } | null>()

  if (!result) return false

  // Record security event (non-fatal)
  const { recordSecurityEvent } = await import('@/models/SecurityEvent')
  void recordSecurityEvent({
    userId:    params.userId,
    publicId:  result.publicId ?? null,
    eventType:  'session_revoked',
    outcome:    'success',
    metadata: {
      sessionId:    params.sessionId,
      revokedBy:    params.revokedBy,
      adminName:     params.adminName ?? null,
      revokeReason: params.revokeReason ?? null,
    },
  })

  return true
}

// ── Revoke all sessions for a user ───────────────────────────────────────────

/**
 * Revoke ALL active/idle sessions for a user (force logout all devices).
 *
 * @returns number of sessions revoked.
 */
export async function revokeAllUserSessions(params: {
  userId:       string
  revokedBy:    string
  revokeReason?: string
  adminName?:    string
}): Promise<number> {
  await ensureConnected()

  const now = new Date()

  const result = await UserSession.updateMany(
    {
      userId: new mongoose.Types.ObjectId(params.userId),
      status: { $in: ['active', 'idle', 'expired'] },
    },
    {
      $set: {
        status:       'revoked',
        revokedAt:    now,
        revokedBy:    params.revokedBy,
        revokeReason: (params.revokeReason ?? '').slice(0, 500) || null,
      },
    },
  )

  if (result.modifiedCount > 0) {
    const { recordSecurityEvent } = await import('@/models/SecurityEvent')
    void recordSecurityEvent({
      userId:    params.userId,
      eventType:  'session_revoked',
      outcome:    'success',
      metadata: {
        allSessions:  true,
        count:        result.modifiedCount,
        revokedBy:    params.revokedBy,
        adminName:     params.adminName ?? null,
        revokeReason: params.revokeReason ?? null,
      },
    })
  }

  return result.modifiedCount
}

// ── Mark a session as logged out ─────────────────────────────────────────────

/**
 * Mark a specific session as 'logged_out' when the user explicitly logs out.
 * Called from the logout route (non-fatal).
 */
export async function markSessionLoggedOut(userId: string, sessionId?: string): Promise<void> {
  if (!sessionId) return
  try {
    await ensureConnected()
    await UserSession.updateOne(
      {
        userId: new mongoose.Types.ObjectId(userId),
        sessionId,
      },
      {
        $set: {
          status:     'logged_out',
          loggedOutAt: new Date(),
        },
      },
    )
  } catch {
    // Non-fatal
  }
}

// ── Resolve effective status for display ──────────────────────────────────────

export interface SessionDisplayStatus {
  status: 'active' | 'idle' | 'expired' | 'revoked' | 'logged_out'
  estimated: boolean
}

/**
 * Compute the display status of a session, accounting for both stored
 * terminal states (revoked, logged_out) and time-based estimation
 * (active, idle, expired).
 *
 * @param storedStatus  The status field stored in the document.
 * @param lastSeenAt     The lastSeenAt timestamp.
 * @param now            Current time (injectable for tests).
 */
export function resolveSessionStatus(
  storedStatus: string,
  lastSeenAt: Date | null,
  now: Date = new Date(),
): SessionDisplayStatus {
  // Terminal states take precedence — they are not time-based estimates
  if (storedStatus === 'revoked') return { status: 'revoked', estimated: false }
  if (storedStatus === 'logged_out') return { status: 'logged_out', estimated: false }

  // Time-based states are always estimates — the browser may have closed
  // without sending a logout signal.
  const computed = computePresenceStatus(lastSeenAt, now)
  return { status: computed, estimated: true }
}
