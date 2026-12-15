import crypto from 'node:crypto'
import os from 'node:os'

export function getDesktopDeviceId(userId: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${os.hostname()}:${userId}`)
    .digest('hex')
    .slice(0, 24)
  return `win-${hash}`
}

export function isDesktopCategoryEnabled(
  prefs: Record<string, unknown> | null | undefined,
  categoryOrModule?: string | null,
): boolean {
  const cat = (categoryOrModule ?? 'general').toLowerCase()
  if (cat === 'security' || cat === 'security_alert') {
    return prefs?.securityAlerts !== false
  }
  if (prefs?.pushAndInAppEnabled === false || prefs?.desktopPushEnabled === false) {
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

export function isDesktopWithinQuietHours(
  now: Date,
  timezone: string | null | undefined,
  prefs: Record<string, unknown> | null | undefined,
): boolean {
  if (prefs?.quietHoursEnabled === false) return false
  if (prefs?.quietHoursEnabled !== true) return false
  const startMin = parseHmMinutes(typeof prefs?.quietHoursStart === 'string' ? prefs.quietHoursStart : '00:00')
  const endMin = parseHmMinutes(typeof prefs?.quietHoursEnd === 'string' ? prefs.quietHoursEnd : '07:00')
  if (startMin === null || endMin === null || startMin === endMin) return false

  let localMinutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      localMinutes = hh * 60 + mm
    }
  } catch {
    // Fallback to UTC minutes
  }

  if (startMin < endMin) {
    return localMinutes >= startMin && localMinutes < endMin
  }
  return localMinutes >= startMin || localMinutes < endMin
}

export async function postDesktopDeliveryAck(
  remoteOrigin: string,
  cookieHeader: string,
  notificationId: string,
  event: 'device_received' | 'displayed' | 'clicked',
  deviceKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!remoteOrigin || !cookieHeader || !notificationId) return
  try {
    await fetchImpl(`${remoteOrigin}/api/notifications/delivery`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'User-Agent': 'LifeFlowDesktop',
      },
      body: JSON.stringify({
        notificationId,
        event,
        platform: 'windows',
        provider: 'electron-native',
        deviceKey,
      }),
      signal: AbortSignal.timeout(5_000),
    })
  } catch {
    // Non-fatal telemetry
  }
}
