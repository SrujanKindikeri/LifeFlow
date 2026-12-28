/**
 * lib/admin-auth.ts — Server-side authentication guard for the admin control panel.
 *
 * DESIGN PRINCIPLES
 * ─────────────────
 * 1. Every /admin/* page and /api/admin/* route handler calls requireAdmin()
 *    or requireRole() — never only the proxy.  Defense in depth.
 * 2. The admin session cookie is SEPARATE from the user session cookie, so
 *    a regular user session can never elevate to admin.
 * 3. adminId is resolved from the database on every request — never trusted
 *    from cookie-cached values alone.  The DB lookup is cheap (single indexed find).
 * 4. AuditLog writes happen server-side only — never from client code.
 *
 * USAGE
 * ─────
 * In a page.tsx (Server Component):
 *   const admin = await requireAdmin({ skipActivityUpdate: true })
 *
 * In a route.ts (Route Handler):
 *   const admin = await requireAdmin()
 *
 * For super_admin only:
 *   const admin = await requireRole('super_admin')
 *
 * For support or above:
 *   const admin = await requireRole(['support', 'admin', 'super_admin'])
 */

import { getIronSession, IronSession, SessionOptions, sealData, unsealData } from 'iron-session'
import { cookies, headers }                          from 'next/headers'
import bcrypt                                        from 'bcryptjs'
import { connectDB }                                   from '@/lib/db'
import { shouldUseSecureCookie }                       from '@/lib/session'
import logger                                          from '@/lib/logger'
import type { AdminRole }                              from '@/models/AdminUser'
import type { AuditAction, AuditResult }               from '@/models/AuditLog'

// ── Admin session shape ───────────────────────────────────────────────────────

export interface AdminSessionData {
  adminId:     string
  adminName:   string
  adminEmail:  string
  adminRole:   AdminRole
  isAdminLoggedIn: boolean
  loginAt:     number   // ms timestamp — absolute expiry
  lastActiveAt: number  // ms timestamp — idle expiry
  sessionVersion?: number
  rememberMe?: boolean
}

// Resolved admin identity returned by requireAdmin()
export interface AdminUser {
  adminId:    string
  name:       string
  email:      string
  role:       AdminRole
  permissions?: string[]
}

// ── Session options ───────────────────────────────────────────────────────────

const ADMIN_COOKIE_NAME             = 'lifeflow_admin_session'
const ADMIN_ABSOLUTE_HOURS          = 8    // 8-hour hard deadline for normal admin sessions
const ADMIN_IDLE_MINUTES            = 30   // 30-minute inactivity timeout
const ADMIN_REMEMBER_ABSOLUTE_HOURS = 24 * 7 // 7-day hard deadline when Keep me signed in is checked
const ADMIN_REMEMBER_IDLE_MINUTES   = 24 * 60 // 24-hour idle window when Keep me signed in is checked

export function getAdminSessionOptions(
  requestHeaders?: Pick<Headers, 'get'>,
  options?: { rememberMe?: boolean },
): SessionOptions {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET
  if (!secret || secret.trim().length < 32) {
    throw new Error('[Admin] ADMIN_SESSION_SECRET (or SESSION_SECRET) must be at least 32 characters.')
  }
  const maxAge =
    options?.rememberMe === true
      ? ADMIN_REMEMBER_ABSOLUTE_HOURS * 60 * 60
      : options?.rememberMe === false
        ? undefined
        : ADMIN_REMEMBER_ABSOLUTE_HOURS * 60 * 60
  return {
    password:    secret,
    cookieName:  ADMIN_COOKIE_NAME,
    cookieOptions: {
      path:      '/',
      secure:    shouldUseSecureCookie(requestHeaders),
      httpOnly:  true,
      sameSite:  'lax',
      maxAge,
    },
  }
}

export async function saveAdminSessionWithPolicy(
  session: IronSession<AdminSessionData>,
  requestHeaders?: Pick<Headers, 'get'>,
): Promise<void> {
  const opts = getAdminSessionOptions(requestHeaders, { rememberMe: Boolean(session.rememberMe) })
  session.updateConfig(opts)
  await session.save()
}

export async function sealAdminSessionData(
  sessionData: Partial<AdminSessionData>,
): Promise<string> {
  const opts = getAdminSessionOptions()
  return sealData(
    {
      adminId: sessionData.adminId ?? '',
      adminName: sessionData.adminName ?? '',
      adminEmail: sessionData.adminEmail ?? '',
      adminRole: sessionData.adminRole ?? 'auditor',
      isAdminLoggedIn: Boolean(sessionData.isAdminLoggedIn),
      loginAt: sessionData.loginAt,
      lastActiveAt: sessionData.lastActiveAt,
      sessionVersion: sessionData.sessionVersion,
      rememberMe: Boolean(sessionData.rememberMe),
    },
    {
      password: opts.password,
      ttl: sessionData.rememberMe ? ADMIN_REMEMBER_ABSOLUTE_HOURS * 60 * 60 : ADMIN_ABSOLUTE_HOURS * 60 * 60,
    },
  )
}

export async function unsealAdminSessionToken(
  token: string,
): Promise<Partial<AdminSessionData> | null> {
  try {
    const trimmed = token.trim()
    if (!trimmed) return null
    const opts = getAdminSessionOptions()
    const data = await unsealData<Partial<AdminSessionData>>(trimmed, {
      password: opts.password,
      ttl: opts.cookieOptions?.maxAge,
    })
    if (!data || typeof data !== 'object' || !data.adminId || !data.isAdminLoggedIn) {
      return null
    }
    return data
  } catch {
    return null
  }
}

export async function getAdminSession(): Promise<IronSession<AdminSessionData>> {
  let requestHeaders: Headers | undefined
  try {
    requestHeaders = await headers()
  } catch {
    requestHeaders = undefined
  }
  const cookieStore = await cookies()
  const session = await getIronSession<AdminSessionData>(cookieStore, getAdminSessionOptions(requestHeaders))

  if (!session.isAdminLoggedIn) {
    const authHeader = requestHeaders?.get('authorization') ?? ''
    if (authHeader.startsWith('Bearer ')) {
      const unsealed = await unsealAdminSessionToken(authHeader.slice(7))
      if (unsealed?.isAdminLoggedIn && unsealed.adminId) {
        const bearerSession: Partial<AdminSessionData> & {
          save: () => Promise<void>
          destroy: () => void
          updateConfig: () => void
        } = {
          adminId: unsealed.adminId,
          adminName: unsealed.adminName ?? '',
          adminEmail: unsealed.adminEmail ?? '',
          adminRole: unsealed.adminRole ?? 'auditor',
          isAdminLoggedIn: true,
          loginAt: unsealed.loginAt,
          lastActiveAt: unsealed.lastActiveAt,
          sessionVersion: unsealed.sessionVersion,
          rememberMe: unsealed.rememberMe,
          save: async () => {},
          destroy: () => {
            bearerSession.isAdminLoggedIn = false
            bearerSession.adminId = ''
          },
          updateConfig: () => {},
        }
        return bearerSession as unknown as IronSession<AdminSessionData>
      }
    }
  }

  return session
}

// ── Activity throttle ─────────────────────────────────────────────────────────

const ACTIVITY_THRESHOLD_MS = 2 * 60 * 1000  // 2 minutes

async function refreshAdminActivity(session: IronSession<AdminSessionData>): Promise<void> {
  const now = Date.now()
  if (!session.lastActiveAt || now - session.lastActiveAt >= ACTIVITY_THRESHOLD_MS) {
    session.lastActiveAt = now
    await session.save()
  }
}

// ── Main auth guard ───────────────────────────────────────────────────────────

/**
 * Verify an active admin session and return the authenticated admin.
 *
 * Throws:
 *   Error('AdminUnauthorized')  — no valid session
 *   Error('AdminSessionExpired') — session timed out (idle or absolute)
 *   Error('AdminNotFound')       — session valid but admin account deleted/deactivated
 *   Error('AdminForbidden')      — role insufficient for the requested action
 *
 * @param options.skipActivityUpdate  Pass true for Server Component page renders.
 * @param options.requiredRole        If set, throws AdminForbidden when the role
 *                                   doesn't match.
 */
export async function requireAdmin(options?: {
  skipActivityUpdate?: boolean
  requiredRole?: AdminRole | AdminRole[]
  allowMissingConsent?: boolean
}): Promise<AdminUser> {
  const { isDesktopShellMode, requireDesktopBridgeAdminAuth } = await import('@/lib/desktopBridge')
  if (isDesktopShellMode()) {
    const deskAdmin = await requireDesktopBridgeAdminAuth({
      requiredRole: options?.requiredRole,
    })
    return {
      adminId: deskAdmin.adminId,
      name: deskAdmin.name,
      email: deskAdmin.email,
      role: deskAdmin.role as AdminRole,
    }
  }

  const session = await getAdminSession()

  if (!session.isAdminLoggedIn || !session.adminId) {
    throw new Error('AdminUnauthorized')
  }

  const now = Date.now()
  const idleMinutes = session.rememberMe ? ADMIN_REMEMBER_IDLE_MINUTES : ADMIN_IDLE_MINUTES
  const absHours = session.rememberMe ? ADMIN_REMEMBER_ABSOLUTE_HOURS : ADMIN_ABSOLUTE_HOURS

  // Idle timeout
  if (session.lastActiveAt) {
    const idleMs = now - session.lastActiveAt
    if (idleMs > idleMinutes * 60 * 1000) {
      logger.info('[admin-auth] session expired — idle timeout', {
        adminId: session.adminId,
        idleMinutes: Math.round(idleMs / 60_000),
      })
      throw new Error('AdminSessionExpired')
    }
  }

  // Absolute timeout
  if (session.loginAt) {
    const ageMs = now - session.loginAt
    if (ageMs > absHours * 60 * 60 * 1000) {
      logger.info('[admin-auth] session expired — absolute timeout', {
        adminId: session.adminId,
        ageHours: (ageMs / 3_600_000).toFixed(2),
      })
      throw new Error('AdminSessionExpired')
    }
  }

  // DB lookup — verify account still exists, is active, and sessionVersion matches
  const { default: AdminUserModel } = await import('@/models/AdminUser')
  const { default: RoleDefinition, ensureDefaultRolesSeeded } = await import('@/models/RoleDefinition')
  const { resolveEffectivePermissions } = await import('@/lib/admin/permissions')
  await connectDB()

  const admin = await AdminUserModel.findById(session.adminId)
    .select('name email role status isActive sessionVersion permissionOverrides acceptedTermsVersion acceptedPrivacyVersion')
    .lean<{
      name: string
      email: string
      role: AdminRole
      status?: string
      isActive: boolean
      sessionVersion?: number
      permissionOverrides?: { allow?: string[]; deny?: string[] }
      acceptedTermsVersion?: string | null
      acceptedPrivacyVersion?: string | null
    } | null>()

  if (!admin) {
    throw new Error('AdminNotFound')
  }

  if (!admin.isActive || (admin.status && admin.status !== 'active')) {
    throw new Error('AdminNotFound')   // treat deactivated/suspended/pending same as not found
  }

  if (
    typeof session.sessionVersion === 'number' &&
    typeof admin.sessionVersion === 'number' &&
    session.sessionVersion !== admin.sessionVersion
  ) {
    throw new Error('AdminSessionExpired')
  }

  if (!options?.allowMissingConsent) {
    const { computeNeedsReacceptance } = await import('@/lib/legal/consent')
    if (computeNeedsReacceptance(admin.acceptedTermsVersion ?? null, admin.acceptedPrivacyVersion ?? null)) {
      throw new Error('AdminConsentRequired')
    }
  }

  let rolePerms: string[] = []
  if (admin.role !== 'super_admin') {
    await ensureDefaultRolesSeeded()
    const roleDoc = await RoleDefinition.findOne({ slug: admin.role }).select('permissions').lean()
    rolePerms = roleDoc?.permissions ?? []
  }
  const effectiveSet = resolveEffectivePermissions({
    roleSlug: String(admin.role),
    rolePermissions: rolePerms,
    allowOverrides: admin.permissionOverrides?.allow,
    denyOverrides: admin.permissionOverrides?.deny,
  })

  // Role check
  if (options?.requiredRole) {
    const allowed = Array.isArray(options.requiredRole)
      ? options.requiredRole
      : [options.requiredRole]
    if (!allowed.includes(admin.role)) {
      throw new Error('AdminForbidden')
    }
  }

  // Activity update (Route Handlers only — not during RSC renders)
  if (!options?.skipActivityUpdate) {
    await refreshAdminActivity(session)
  }

  return {
    adminId: session.adminId,
    name:    admin.name,
    email:   admin.email,
    role:    admin.role,
    permissions: Array.from(effectiveSet),
  }
}

export async function requirePermission(
  module: import('@/lib/admin/permissions').AdminModuleId,
  action: import('@/lib/admin/permissions').PermissionAction,
  options?: { skipActivityUpdate?: boolean },
): Promise<AdminUser> {
  const admin = await requireAdmin(options)
  const { hasModulePermission } = await import('@/lib/admin/permissions')
  const effective = new Set<string>(admin.permissions ?? [])
  if (!hasModulePermission(effective, module, action)) {
    await writeAuditLog({
      actor: admin,
      action: 'permission_denied',
      module,
      result: 'denied',
      metadata: { requiredPermission: `${module}:${action}` },
    })
    throw new Error('AdminForbidden')
  }
  return admin
}

// ── Role hierarchy helpers ────────────────────────────────────────────────────

const ROLE_LEVEL: Record<string, number> = {
  auditor:             1,
  support:             2,
  academic_reviewer:   2,
  placement_admin:     2,
  entertainment_admin: 2,
  playflow_admin:      2,
  moderator:           2,
  admin:               3,
  super_admin:         4,
}

/**
 * Placement Management guard: uses RBAC permission `placement:view`.
 */
export async function requirePlacementAdmin(options?: { skipActivityUpdate?: boolean }): Promise<AdminUser> {
  return requirePermission('placement', 'view', options)
}

/**
 * Returns true if `role` meets or exceeds `minimum`.
 * super_admin > admin > support > auditor
 */
export function hasRole(role: AdminRole, minimum: AdminRole): boolean {
  return (ROLE_LEVEL[role] ?? 0) >= (ROLE_LEVEL[minimum] ?? 99)
}

/**
 * Require at least the given minimum role level.
 * Throws Error('AdminForbidden') if the admin's role is insufficient.
 */
export async function requireRole(minimum: AdminRole, options?: { skipActivityUpdate?: boolean }): Promise<AdminUser> {
  const admin = await requireAdmin({ ...options })
  if (!hasRole(admin.role, minimum)) {
    throw new Error('AdminForbidden')
  }
  return admin
}

/**
 * Re-verify the administrator's current password for sensitive Command Center
 * operations (e.g. toggling maintenance mode, revoking super/admin roles).
 */
export async function verifyAdminPassword(adminId: string, password: string): Promise<boolean> {
  if (!password || !adminId) return false
  const { default: AdminUserModel } = await import('@/models/AdminUser')
  await connectDB()
  const admin = await AdminUserModel.findById(adminId)
    .select('passwordHash isActive')
    .lean<{ passwordHash?: string; isActive?: boolean } | null>()
  if (!admin || !admin.isActive || !admin.passwordHash) return false
  return bcrypt.compare(password, admin.passwordHash)
}

// ── Audit log writer ─────────────────────────────────────────────────────────

/**
 * Write an audit log entry.  Server-side only — never called from client code.
 * Non-fatal: errors are logged but never propagate to the caller.
 */
export async function writeAuditLog(params: {
  actor:    AdminUser
  action:   AuditAction
  result:   AuditResult
  module?:  string
  ipAddress?: string | null
  correlationId?: string | null
  target?:  { type: string; id: string }
  metadata?: Record<string, unknown>
}): Promise<void> {
  try {
    const { default: AuditLog } = await import('@/models/AuditLog')
    await connectDB()
    await AuditLog.create({
      actorId:   params.actor.adminId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action:    params.action,
      module:    params.module,
      ipAddress: params.ipAddress ?? null,
      correlationId: params.correlationId ?? null,
      result:    params.result,
      target:    params.target ?? null,
      metadata:  params.metadata ?? {},
    })
  } catch (err) {
    // Audit log failure is non-fatal — never block the primary operation
    logger.error('[admin-auth] Failed to write audit log', {
      action: params.action,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }
}

// ── Standard admin error handler ─────────────────────────────────────────────

import { NextResponse } from 'next/server'
import { redirect }     from 'next/navigation'

/**
 * Convert admin auth errors to appropriate HTTP responses (for Route Handlers).
 */
export function handleAdminAuthError(err: unknown): NextResponse {
  const msg = err instanceof Error ? err.message : ''
  if (msg === 'AdminUnauthorized' || msg === 'AdminNotFound' || msg === 'AdminSessionExpired') {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Admin authentication required.' } },
      { status: 401 }
    )
  }
  if (msg === 'AdminForbidden') {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN', message: 'Insufficient permissions.' } },
      { status: 403 }
    )
  }
  if (msg === 'AdminConsentRequired') {
    return NextResponse.json(
      {
        error: {
          code: 'LEGAL_CONSENT_REQUIRED',
          message: 'You must accept the current Terms & Conditions and Privacy Policy to continue.',
        },
      },
      { status: 403 }
    )
  }
  logger.error('[admin] Unhandled error', {
    errorMessage: err instanceof Error ? err.message : String(err),
  })
  return NextResponse.json(
    { error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' } },
    { status: 500 }
  )
}

/**
 * Redirect admin page errors to /admin/login (for Server Components / pages).
 * Call inside a try/catch around requireAdmin() in page.tsx files.
 */
export function handleAdminPageAuthError(err: unknown): never {
  const msg = err instanceof Error ? err.message : ''
  if (
    msg === 'AdminUnauthorized' ||
    msg === 'AdminNotFound' ||
    msg === 'AdminSessionExpired'
  ) {
    redirect('/admin/login')
  }
  if (msg === 'AdminForbidden') {
    redirect('/admin/dashboard')
  }
  // Infrastructure error — re-throw so error.tsx handles it
  throw err
}
