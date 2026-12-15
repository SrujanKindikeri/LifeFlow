export interface NotificationPreferencesShape {
  pushAndInAppEnabled?: boolean
  inAppEnabled?: boolean
  browserPushEnabled?: boolean
  desktopPushEnabled?: boolean
  androidPushEnabled?: boolean
  habitReminders?: boolean
  taskReminders?: boolean
  spendingAlerts?: boolean
  calendarReminders?: boolean
  projectUpdates?: boolean
  academicAlerts?: boolean
  vaultAlerts?: boolean
  aiAlerts?: boolean
  securityAlerts?: boolean
  systemUpdates?: boolean
  quietHoursEnabled?: boolean
  quietHoursStart?: string
  quietHoursEnd?: string
  lockScreenVisibility?: 'public' | 'private'
}

export function isNotificationCategoryEnabled(
  prefs: NotificationPreferencesShape | null | undefined,
  categoryOrModule?: string | null,
): boolean {
  const cat = (categoryOrModule ?? 'general').toLowerCase()
  if (cat === 'security' || cat === 'security_alert') {
    return prefs?.securityAlerts !== false
  }
  if (prefs?.pushAndInAppEnabled === false) {
    return false
  }
  switch (cat) {
    case 'task':
    case 'tasks':
      return prefs?.taskReminders !== false
    case 'habit':
    case 'habits':
      return prefs?.habitReminders !== false
    case 'calendar':
    case 'reminder':
    case 'planning':
      return prefs?.calendarReminders !== false
    case 'project':
    case 'projects':
    case 'invitations':
      return prefs?.projectUpdates !== false
    case 'expense':
    case 'expenses':
    case 'money':
    case 'budgets':
    case 'savings':
    case 'subscriptions':
    case 'people':
      return prefs?.spendingAlerts !== false
    case 'academic':
    case 'attendance':
    case 'assignments':
    case 'exams':
    case 'jobs':
    case 'drive_tracking':
    case 'academic_verification':
      return prefs?.academicAlerts !== false
    case 'vault':
      return prefs?.vaultAlerts !== false
    case 'ai':
    case 'assistant':
      return prefs?.aiAlerts !== false
    case 'system':
    case 'update':
      return prefs?.systemUpdates !== false
    default:
      return true
  }
}

function parseHmMinutes(hm?: string | null): number | null {
  if (!hm || !/^\d{2}:\d{2}$/.test(hm)) return null
  const [h, m] = hm.split(':').map(Number)
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return h * 60 + m
}

export function isWithinQuietHours(
  now: Date,
  timezone: string | null | undefined,
  prefs: NotificationPreferencesShape | null | undefined,
): boolean {
  if (!prefs?.quietHoursEnabled) return false
  const startMin = parseHmMinutes(prefs.quietHoursStart ?? '00:00')
  const endMin = parseHmMinutes(prefs.quietHoursEnd ?? '07:00')
  if (startMin === null || endMin === null || startMin === endMin) return false

  let localMinutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
    localMinutes = hh * 60 + mm
  } catch {
    // Fallback to UTC minutes if timezone is invalid
  }

  if (startMin < endMin) {
    return localMinutes >= startMin && localMinutes < endMin
  }
  // Overnight window (e.g. 22:00 -> 07:00)
  return localMinutes >= startMin || localMinutes < endMin
}
