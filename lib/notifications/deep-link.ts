export type NotificationModule =
  | 'tasks'
  | 'habits'
  | 'notes'
  | 'projects'
  | 'invitations'
  | 'calendar'
  | 'planning'
  | 'expenses'
  | 'money'
  | 'subscriptions'
  | 'savings'
  | 'budgets'
  | 'people'
  | 'vault'
  | 'assistant'
  | 'academic'
  | 'attendance'
  | 'assignments'
  | 'exams'
  | 'jobs'
  | 'drive_tracking'
  | 'academic_verification'
  | 'security'
  | 'profile'
  | 'notifications'
  | 'app_update'
  | 'updates'

export interface NotificationTarget {
  module: NotificationModule
  entityType?: string
  entityId?: string
  action?: 'view' | 'open' | 'review' | 'pay' | 'complete'
}

export interface StandardNotificationPayload {
  notificationId?: string
  type?: string
  title?: string
  body?: string
  target?: NotificationTarget
  deepLink?: string
  url?: string
  relatedEntityId?: string
  relatedPersonId?: string
  metadata?: Record<string, string | number | boolean>
}

const SAFE_INTERNAL_PREFIXES = [
  '/app/',
  '/login',
  '/verify/',
]

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/

function encodeSafeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return SAFE_ID_RE.test(trimmed) ? encodeURIComponent(trimmed) : null
}

/**
 * Validate that a deep link or URL resolves strictly to an internal LifeFlow path.
 * Rejects javascript:, data:, vbscript:, protocol-relative //, and external origins.
 */
export function sanitizeInternalDeepLink(raw: unknown, allowedOrigin?: string): string | null {
  if (typeof raw !== 'string') return null
  let candidate = raw.trim()
  if (!candidate) return null

  // Convert lifeflow://app/tasks -> /app/tasks
  if (candidate.toLowerCase().startsWith('lifeflow://')) {
    candidate = '/' + candidate.slice('lifeflow://'.length).replace(/^\/+/, '')
  }

  // Reject protocol-relative or dangerous schemes
  if (candidate.startsWith('//')) return null
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    try {
      const parsed = new URL(candidate)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
      if (allowedOrigin && parsed.origin !== allowedOrigin) return null
      if (!allowedOrigin) return null
      candidate = parsed.pathname + parsed.search + parsed.hash
    } catch {
      return null
    }
  }

  if (!candidate.startsWith('/')) {
    candidate = '/' + candidate
  }

  const pathname = candidate.split('?')[0].split('#')[0]
  if (!SAFE_INTERNAL_PREFIXES.some((prefix) => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix))) {
    return null
  }

  return candidate
}

/**
 * Resolve any StandardNotificationPayload into a validated internal Web route.
 */
export function resolveNotificationWebPath(
  payload: StandardNotificationPayload | null | undefined,
  allowedOrigin?: string,
): string {
  if (!payload) return '/app/notifications'

  // 1. Explicit validated deepLink / url
  const explicit =
    sanitizeInternalDeepLink(payload.deepLink, allowedOrigin) ??
    sanitizeInternalDeepLink(payload.url, allowedOrigin)
  if (explicit) return explicit

  // 2. Structured target.module + entityId
  const target = payload.target
  const entityId = encodeSafeId(target?.entityId ?? payload.relatedEntityId)
  if (target?.module) {
    switch (target.module) {
      case 'tasks':
        return entityId ? `/app/tasks?taskId=${entityId}` : '/app/tasks'
      case 'habits':
        return entityId ? `/app/habits?habitId=${entityId}` : '/app/habits'
      case 'notes':
        return entityId ? `/app/notes?noteId=${entityId}` : '/app/notes'
      case 'projects':
        return entityId ? `/app/projects/${entityId}` : '/app/projects'
      case 'invitations':
        return '/app/invitations'
      case 'calendar':
        return entityId ? `/app/calendar?eventId=${entityId}` : '/app/calendar'
      case 'planning':
        return '/app/weekly-planning'
      case 'expenses':
        return entityId ? `/app/expenses?expenseId=${entityId}` : '/app/expenses'
      case 'money':
        return '/app/money'
      case 'subscriptions':
        return '/app/subscriptions'
      case 'savings':
        return '/app/savings'
      case 'budgets':
        return entityId ? `/app/budgets?budgetId=${entityId}` : '/app/budgets'
      case 'people':
        return '/app/people'
      case 'vault':
        return '/app/vault'
      case 'assistant':
        return '/app/assistant'
      case 'academic':
        return '/app/academic'
      case 'attendance':
        return '/app/academic?tab=attendance'
      case 'assignments':
        return '/app/academic?tab=assignments'
      case 'exams':
        return '/app/academic?tab=exams'
      case 'jobs':
        return '/app/academic/jobs'
      case 'drive_tracking':
        return '/app/academic/drive-tracking'
      case 'academic_verification':
        return '/app/academic/verification'
      case 'security':
        return '/app/settings/security'
      case 'profile':
        return '/app/profile'
      case 'notifications':
        return '/app/notifications'
      case 'app_update':
      case 'updates':
        return '/app/updates'
    }
  }

  // 3. Fallback by legacy notification type
  const notifType = (payload.type ?? '').toLowerCase()
  switch (notifType) {
    case 'task':
      return entityId ? `/app/tasks?taskId=${entityId}` : '/app/tasks'
    case 'habit':
      return entityId ? `/app/habits?habitId=${entityId}` : '/app/habits'
    case 'expense':
      return entityId ? `/app/expenses?expenseId=${entityId}` : '/app/expenses'
    case 'reminder':
      return entityId ? `/app/calendar?eventId=${entityId}` : '/app/calendar'
    case 'project':
      return entityId ? `/app/projects/${entityId}` : '/app/projects'
    case 'security':
      return '/app/settings/security'
    case 'support':
      return '/app/notifications'
    default:
      return '/app/notifications'
  }
}

/**
 * Append notificationId query param cleanly so the destination can mark it read
 * or highlight the target record without altering path validation.
 */
export function attachNotificationIdParam(path: string, notificationId?: string): string {
  const safeId = encodeSafeId(notificationId)
  if (!safeId) return path
  const sep = path.includes('?') ? '&' : '?'
  return `${path}${sep}notifId=${safeId}`
}
