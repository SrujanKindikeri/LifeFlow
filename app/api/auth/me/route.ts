import { NextRequest, NextResponse } from 'next/server'
import { hashPassword, verifyPasswordHash } from '@/lib/auth/password'
import { z } from 'zod'
import {
  getSession,
  requireAuth,
  getIdleTimeoutMs,
  getAbsoluteTimeoutMs,
  isIdleExpired,
  isAbsolutelyExpired,
} from '@/lib/session'
import { connectDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import { profileUpdateSchema, changePasswordSchema, appearancePreferencesSchema } from '@/lib/validations'
import User from '@/models/User'
import type { IUser } from '@/models/User'
import type { AppearancePreferences } from '@/types'
import { dispatchSecurityAlert } from '@/lib/securityNotifications'
import { ALL_FEATURE_KEYS, normalizeEnabledFeatures } from '@/lib/features/catalog'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import logger from '@/lib/logger'

const hhmmRegex = /^([01]\d|2[0-3]):([0-5]\d)$/

const notificationPreferencesUpdateSchema = z.object({
  taskReminders:       z.boolean().optional(),
  habitReminders:      z.boolean().optional(),
  spendingAlerts:      z.boolean().optional(),
  dailySummary:        z.boolean().optional(),
  weeklySummary:       z.boolean().optional(),
  monthlySummary:      z.boolean().optional(),
  savingsAlerts:       z.boolean().optional(),
  inAppEnabled:        z.boolean().optional(),
  browserPushEnabled:  z.boolean().optional(),
  desktopPushEnabled:  z.boolean().optional(),
  androidPushEnabled:  z.boolean().optional(),
  pushAndInAppEnabled: z.boolean().optional(),
  quietHoursEnabled:   z.boolean().optional(),
  quietHoursStart:     z.string().regex(hhmmRegex, 'Invalid HH:MM quietHoursStart').optional(),
  quietHoursEnd:       z.string().regex(hhmmRegex, 'Invalid HH:MM quietHoursEnd').optional(),
  summaryDeliveryTime: z.string().regex(hhmmRegex, 'Invalid HH:MM summaryDeliveryTime').optional(),
  endOfDayTaskReminderEnabled: z.boolean().optional(),
  endOfDayTaskReminderTime:    z.string().regex(hhmmRegex, 'Invalid HH:MM endOfDayTaskReminderTime').optional(),
  calendarReminders:           z.boolean().optional(),
  projectUpdates:              z.boolean().optional(),
  academicAlerts:              z.boolean().optional(),
  academicClassReminders:       z.boolean().optional(),
  academicClassReminderMinutes: z.number().int().min(5).max(180).optional(),
  academicDailySummary:         z.boolean().optional(),
  academicTimetableChanges:    z.boolean().optional(),
  vaultAlerts:                 z.boolean().optional(),
  aiAlerts:                    z.boolean().optional(),
  securityAlerts:              z.boolean().optional(),
  systemUpdates:               z.boolean().optional(),
  lockScreenVisibility:        z.enum(['public', 'private']).optional(),
}).strict()

const emailNotificationsUpdateSchema = z.object({
  enabled:        z.boolean().optional(),
  taskReminders:  z.boolean().optional(),
  habitReminders: z.boolean().optional(),
  spendingAlerts: z.boolean().optional(),
  dailySummary:   z.boolean().optional(),
  weeklySummary:  z.boolean().optional(),
  monthlySummary: z.boolean().optional(),
}).strict()

// Force this route to always be dynamically rendered — never statically cached.
// Required for correctness: both GET (session cookie) and PATCH (writes) must
// always hit the origin server.  In Next.js 16 the default for Route Handlers
// is 'auto', which can statically prerender a GET in some deployment setups if
// no Request-time API is detected at build time.  cookies() is a runtime API
// and makes the route dynamic at request time, but adding the explicit export
// removes any ambiguity and prevents edge-caching surprises.
export const dynamic = 'force-dynamic'

// ── Serialise a user doc into the safe client shape ───────────────────────────

const DEFAULT_APPEARANCE: AppearancePreferences = {
  theme:             'light',
  nightShiftEnabled: false,
  nightShiftStart:   '22:00',
  nightShiftEnd:     '07:00',
  turnToneEnabled:   true,
  turnToneVolume:    0.5,
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString()
  const d = new Date(val as string | number)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function toIsoOrNow(val: unknown): string {
  return toIsoOrNull(val) ?? new Date().toISOString()
}

// Accept either a lean plain object or a full Mongoose Document — both satisfy
// Partial<IUser> which is all we need for serialisation.
function serializeUser(user: Partial<IUser> & { _id: { toString(): string } }) {
  return {
    _id:                          user._id.toString(),
    publicId:                     user.publicId,
    name:                         user.name,
    email:                        user.email,
    avatar:                       user.avatar,
    currency:                     user.currency,
    timezone:                     user.timezone,
    upiId:                        user.upiId ?? null,
    notificationPreferences:      user.notificationPreferences,
    emailNotifications:           user.emailNotifications,
    notificationsTested:          user.notificationsTested ?? false,
    notificationsTestedAt:        toIsoOrNull(user.notificationsTestedAt),
    appearancePreferences:        user.appearancePreferences ?? DEFAULT_APPEARANCE,
    accountStatus:                user.accountStatus ?? 'active',
    deletedAt:                    toIsoOrNull(user.deletedAt),
    scheduledPermanentDeletionAt: toIsoOrNull(user.scheduledPermanentDeletionAt),
    emailOtpEnabled:              user.emailOtpEnabled ?? false,
    twoFactorEnabledAt:           toIsoOrNull(user.twoFactorEnabledAt),
    dailyIntelligence:            user.dailyIntelligence ?? {
      enabled: false,
      morningTime: '07:00',
      eveningTime: '19:00',
      emailMorning: false,
      emailEvening: false,
      includeFinancial: true,
    },
    enabledFeatures:              user.enabledFeatures === undefined ? ALL_FEATURE_KEYS : normalizeEnabledFeatures(user.enabledFeatures),
    createdAt:                    toIsoOrNow(user.createdAt),
    updatedAt:                    toIsoOrNow(user.updatedAt),
  }
}

// Fields fetched for the profile page GET.
// Excludes security token fields (emailVerification*, passwordReset*,
// accountRestore*, twoFactor*) that ProfileClient never reads — omitting
// them reduces the response payload noticeably for typical user documents.
// The avatar (potentially a large base64 data URL) is intentionally kept so
// the profile photo renders without a second round-trip.
// emailOtpEnabled is included so the Security section can show correct 2FA status.
// upiId is included so the Account section can display and edit the UPI ID.
const PROFILE_GET_PROJECTION = [
  'publicId',
  'name',
  'email',
  'avatar',
  'currency',
  'timezone',
  'upiId',
  'notificationPreferences',
  'emailNotifications',
  'notificationsTested',
  'notificationsTestedAt',
  'appearancePreferences',
  'accountStatus',
  'deletedAt',
  'scheduledPermanentDeletionAt',
  'emailOtpEnabled',
  'twoFactorEnabledAt',
  'dailyIntelligence',
  'enabledFeatures',
  'createdAt',
  'updatedAt',
].join(' ')

// GET /api/auth/me — return the current user
export async function GET() {
  try {
    const session = await getSession()
    if (!session.isLoggedIn || !session.userId || session.emailVerified === false) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
    }

    const rememberMe = Boolean(session.rememberMe)
    if (
      isAbsolutelyExpired(session.loginAt, getAbsoluteTimeoutMs(rememberMe)) ||
      isIdleExpired(session.lastActiveAt, getIdleTimeoutMs(rememberMe))
    ) {
      return NextResponse.json({ error: 'Session expired' }, { status: 401 })
    }

    await connectDB()
    let userDoc = null
    try {
      userDoc = await User.findById(session.userId)
        .select(PROFILE_GET_PROJECTION)
        .maxTimeMS(8_000)
        .lean<IUser>()
    } catch (err) {
      if (!isDatabaseUnavailableError(err)) throw err
      // Retry once without multi-MB legacy avatar data URL if query timed out or socket dropped
      await connectDB({ verifySocket: true })
      userDoc = await User.findById(session.userId)
        .select(PROFILE_GET_PROJECTION.replace(/\bavatar\b\s*/g, ''))
        .maxTimeMS(8_000)
        .lean<IUser>()
    }
    if (!userDoc) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Soft-deleted accounts must not be served through this endpoint
    if ((userDoc.accountStatus ?? 'active') !== 'active') {
      return NextResponse.json({ error: 'Account is not active' }, { status: 403 })
    }

    const desktopIntelligenceEnabled = await isDesktopIntelligenceEnabled().catch(() => false)

    return NextResponse.json(
      { user: serializeUser(userDoc), desktopIntelligenceEnabled },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } },
    )
  } catch (error) {
    const dbUnavailable = isDatabaseUnavailableError(error)
    if (dbUnavailable) {
      await invalidateDBCache().catch(() => {})
    }
    logger.error('[me GET]', {
      errorMessage: error instanceof Error ? error.message : String(error),
      category: dbUnavailable ? 'database_unavailable' : 'internal_error',
    })
    if (dbUnavailable) {
      return NextResponse.json(
        {
          error: 'Database connection timed out or is unavailable. Please try again.',
          code: 'DATABASE_UNAVAILABLE',
          retryable: true,
        },
        { status: 503 },
      )
    }
    return NextResponse.json({ error: 'Failed to get user' }, { status: 500 })
  }
}

// PATCH /api/auth/me — update profile or change password
export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    await connectDB()

    // ── Change password action ──
    if (body.action === 'changePassword') {
      const parsed = changePasswordSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }

      const user = await User.findById(userId).select('passwordHash').maxTimeMS(6_000)
      if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })

      const isValid = await verifyPasswordHash(parsed.data.currentPassword, user.passwordHash)
      if (!isValid) {
        return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 })
      }

      const newHash = await hashPassword(parsed.data.newPassword)
      user.passwordHash = newHash
      await user.save()

      void dispatchSecurityAlert({
        userId,
        eventTitle: 'Password changed',
        eventDescription: 'Your LifeFlow account password was updated.',
      }).catch(() => undefined)

      return NextResponse.json({ message: 'Password changed successfully' })
    }

    // ── Update notification preferences ──
    if (body.action === 'updateNotifications') {
      // Build the $set payload using dot-notation after strict Zod validation
      // so a client cannot inject arbitrary fields or non-boolean values.
      const setPayload: Record<string, unknown> = {}
      if (body.notificationPreferences !== undefined) {
        const parsedPrefs = notificationPreferencesUpdateSchema.safeParse(body.notificationPreferences)
        if (!parsedPrefs.success) {
          return NextResponse.json({ error: 'Invalid notificationPreferences payload' }, { status: 400 })
        }
        for (const [k, v] of Object.entries(parsedPrefs.data)) {
          if (v !== undefined) setPayload[`notificationPreferences.${k}`] = v
        }
        // Master Push & In-app toggle controls all push + in-app sub-flags uniformly
        if (parsedPrefs.data.pushAndInAppEnabled !== undefined) {
          const masterPush = parsedPrefs.data.pushAndInAppEnabled
          setPayload['notificationPreferences.inAppEnabled'] = masterPush
          setPayload['notificationPreferences.browserPushEnabled'] = masterPush
          setPayload['notificationPreferences.desktopPushEnabled'] = masterPush
          setPayload['notificationPreferences.androidPushEnabled'] = masterPush
        }
      }
      if (typeof body.timezone === 'string' && body.timezone.trim().length > 0 && body.timezone.trim().length <= 64) {
        setPayload.timezone = body.timezone.trim()
      }
      if (body.emailNotifications !== undefined) {
        const parsedEmail = emailNotificationsUpdateSchema.safeParse(body.emailNotifications)
        if (!parsedEmail.success) {
          return NextResponse.json({ error: 'Invalid emailNotifications payload' }, { status: 400 })
        }
        for (const [k, v] of Object.entries(parsedEmail.data)) {
          if (v !== undefined) setPayload[`emailNotifications.${k}`] = v
        }
      }

      if (Object.keys(setPayload).length === 0) {
        return NextResponse.json({ error: 'No notification preference fields provided' }, { status: 400 })
      }

      const user = await User.findByIdAndUpdate(
        userId,
        { $set: setPayload },
        { returnDocument: 'after' }
      ).select('-passwordHash').lean<IUser>()
      if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })

      return NextResponse.json({ user: serializeUser(user) })
    }

    // ── Update appearance preferences ──
    if (body.action === 'updateAppearance') {
      const parsed = appearancePreferencesSchema.safeParse(body.appearancePreferences)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
      }

      const user = await User.findByIdAndUpdate(
        userId,
        { $set: { appearancePreferences: parsed.data } },
        { returnDocument: 'after', upsert: false }
      ).select('-passwordHash').lean<IUser>()
      if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })

      return NextResponse.json({ user: serializeUser(user) })
    }

    // ── Update Daily Intelligence preferences ──
    if (body.action === 'updateDailyIntelligence') {
      const di = body.dailyIntelligence as Partial<{
        enabled: boolean
        morningTime: string
        eveningTime: string
        emailMorning: boolean
        emailEvening: boolean
        includeFinancial: boolean
      }> | undefined

      if (!di) {
        return NextResponse.json({ error: 'Missing dailyIntelligence payload' }, { status: 400 })
      }

      // Validate times
      const timeRe = /^([01]\d|2[0-3]):([0-5]\d)$/
      if (di.morningTime !== undefined && !timeRe.test(di.morningTime)) {
        return NextResponse.json({ error: 'Invalid morningTime (expected HH:MM)' }, { status: 400 })
      }
      if (di.eveningTime !== undefined && !timeRe.test(di.eveningTime)) {
        return NextResponse.json({ error: 'Invalid eveningTime (expected HH:MM)' }, { status: 400 })
      }

      const setPayload: Record<string, unknown> = {}
      const allowed = ['enabled', 'morningTime', 'eveningTime', 'emailMorning', 'emailEvening', 'includeFinancial'] as const
      for (const k of allowed) {
        if (di[k] !== undefined) setPayload[`dailyIntelligence.${k}`] = di[k]
      }

      const updated = await User.findByIdAndUpdate(
        userId,
        { $set: setPayload },
        { returnDocument: 'after', runValidators: false }
      ).select('dailyIntelligence').lean<IUser>()

      if (!updated) return NextResponse.json({ error: 'User not found' }, { status: 404 })
      return NextResponse.json({ dailyIntelligence: updated.dailyIntelligence })
    }

    // ── Profile update (name, currency, timezone, upiId) ──
    const parsed = profileUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    // Build an explicit $set payload so undefined optional fields (e.g. upiId
    // when the client omits it) are not accidentally included.  When upiId IS
    // present in parsed.data (string or null), it is written to MongoDB.
    // When it is absent (undefined — Zod .optional() dropped it), it is
    // intentionally omitted from the update so the existing value is preserved.
    const profileSetPayload: Record<string, unknown> = {
      name:     parsed.data.name,
      currency: parsed.data.currency,
      timezone: parsed.data.timezone,
    }
    if (parsed.data.upiId !== undefined) {
      // null means "clear UPI"; a string means "set UPI"
      profileSetPayload['upiId'] = parsed.data.upiId
    }

    // Use .lean() so the returned object is a plain JS document — Mongoose
    // Document getters can silently return undefined for fields that exist in
    // the schema but were absent from the stored MongoDB document (e.g. legacy
    // users created before upiId was added).  A lean result is a raw BSON
    // object: after $set { upiId } the lean doc will contain the literal saved value.
    const user = await User.findByIdAndUpdate(
      userId,
      { $set: profileSetPayload },
      { returnDocument: 'after' }
    ).select('-passwordHash').lean<IUser>()

    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 })

    // Update session name if it changed
    const session = await getSession()
    if (parsed.data.name && session.name !== parsed.data.name) {
      session.name = parsed.data.name
      await session.save()
    }

    return NextResponse.json({ user: serializeUser(user) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    if (isDatabaseUnavailableError(error)) {
      logger.error('[me PATCH] DB unavailable:', { errorMessage: error instanceof Error ? error.message : String(error) })
      return NextResponse.json({ error: 'Database temporarily unavailable. Please retry.', retryable: true }, { status: 503 })
    }
    logger.error('[me PATCH]', { errorMessage: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 })
  }
}

// DELETE /api/auth/me — soft-delete account (30-day recovery window)
// This endpoint is kept for backward compatibility with any existing client
// code that calls DELETE /api/auth/me.  It delegates to the same logic as
// POST /api/auth/delete-account.
export async function DELETE(req: NextRequest) {
  // Forward to the delete-account handler by re-using its route module.
  // We import lazily so there is no circular dependency at module load time.
  const { POST: deleteAccountHandler } = await import('@/app/api/auth/delete-account/route')
  return deleteAccountHandler(req)
}
