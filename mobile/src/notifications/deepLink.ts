export function resolveAndroidNotificationRoute(rawPayload: unknown): string {
  if (typeof rawPayload === 'string') {
    return resolveFromUrlOrType(rawPayload)
  }
  if (!rawPayload || typeof rawPayload !== 'object') {
    return '/notifications'
  }

  const data = rawPayload as Record<string, unknown>
  const explicitLink =
    (typeof data.deepLink === 'string' && data.deepLink.trim()) ||
    (typeof data.url === 'string' && data.url.trim()) ||
    null

  if (explicitLink) {
    return resolveFromUrlOrType(explicitLink)
  }

  const target =
    data.target && typeof data.target === 'object'
      ? (data.target as Record<string, unknown>)
      : null
  const moduleName = typeof target?.module === 'string' ? target.module.toLowerCase() : ''
  const entityId =
    typeof target?.entityId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(target.entityId)
      ? target.entityId
      : typeof data.relatedEntityId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(data.relatedEntityId)
        ? data.relatedEntityId
        : null

  if (moduleName) {
    switch (moduleName) {
      case 'tasks':
        return '/app/tasks'
      case 'habits':
        return '/app/habits'
      case 'notes':
        return '/app/notes'
      case 'projects':
        return entityId ? `/app/projects/${entityId}` : '/app/projects'
      case 'invitations':
        return '/app/invitations'
      case 'calendar':
        return '/app/calendar'
      case 'planning':
        return '/app/weekly-planning'
      case 'expenses':
      case 'money':
        return '/app/expenses'
      case 'subscriptions':
        return '/app/subscriptions'
      case 'savings':
        return '/app/savings'
      case 'budgets':
        return '/app/budgets'
      case 'people':
        return '/app/people'
      case 'vault':
        return '/app/vault'
      case 'assistant':
        return '/app/assistant'
      case 'academic':
      case 'attendance':
      case 'assignments':
      case 'exams':
        return '/app/academic'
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
        return '/notifications'
    }
  }

  const notifType = typeof data.type === 'string' ? data.type.toLowerCase() : ''
  switch (notifType) {
    case 'task':
      return '/app/tasks'
    case 'habit':
      return '/app/habits'
    case 'expense':
      return '/app/expenses'
    case 'reminder':
      return '/app/calendar'
    case 'project':
      return entityId ? `/app/projects/${entityId}` : '/app/projects'
    case 'security':
      return '/app/settings/security'
    default:
      return '/notifications'
  }
}

function resolveFromUrlOrType(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) return '/notifications'

  if (/^(javascript|data|vbscript|file):/i.test(trimmed) || trimmed.startsWith('//')) {
    return '/notifications'
  }
  let path = trimmed
  if (path.toLowerCase().startsWith('lifeflow://')) {
    path = '/' + path.slice('lifeflow://'.length).replace(/^\/+/, '')
  } else if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname
    } catch {
      return '/notifications'
    }
  }

  const clean = path.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  if (clean.startsWith('/app/projects/') && clean.length > '/app/projects/'.length) return clean
  if (clean.includes('/academic/jobs')) return '/app/academic/jobs'
  if (clean.includes('/academic/drive-tracking')) return '/app/academic/drive-tracking'
  if (clean.includes('/academic/verification')) return '/app/academic/verification'
  if (clean.includes('/academic')) return '/app/academic'
  if (clean.includes('/tasks')) return '/app/tasks'
  if (clean.includes('/habits')) return '/app/habits'
  if (clean.includes('/notes')) return '/app/notes'
  if (clean.includes('/projects')) return '/app/projects'
  if (clean.includes('/invitations')) return '/app/invitations'
  if (clean.includes('/calendar')) return '/app/calendar'
  if (clean.includes('/weekly-planning')) return '/app/weekly-planning'
  if (clean.includes('/goals')) return '/app/goals'
  if (clean.includes('/daily-intelligence')) return '/app/daily-intelligence'
  if (clean.includes('/subscriptions')) return '/app/subscriptions'
  if (clean.includes('/savings')) return '/app/savings'
  if (clean.includes('/budgets')) return '/app/budgets'
  if (clean.includes('/people') || clean.includes('/money-records')) return '/app/people'
  if (clean.includes('/financial-review')) return '/app/financial-review'
  if (clean.includes('/analytics')) return '/app/analytics'
  if (clean.includes('/expenses') || clean.includes('/money')) return '/app/expenses'
  if (clean.includes('/vault')) return '/app/vault'
  if (clean.includes('/assistant')) return '/app/assistant'
  if (clean.includes('/settings/security') || clean.includes('/security')) return '/app/settings/security'
  if (clean.includes('/profile')) return '/app/profile'
  return '/notifications'
}
