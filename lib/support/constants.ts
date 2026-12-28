export type SupportTicketModule = 'general' | 'entertainment' | 'playflow'

export const SUPPORT_CATEGORIES_BY_MODULE: Record<
  SupportTicketModule,
  readonly { value: string; label: string }[]
> = {
  general: [
    { value: 'account_and_login', label: 'Account & Login' },
    { value: 'notifications', label: 'Notifications' },
    { value: 'offline_sync', label: 'Offline Sync' },
    { value: 'notes_tasks_habits_projects', label: 'Notes, Tasks, Habits & Projects' },
    { value: 'expenses_and_subscriptions', label: 'Expenses & Subscriptions' },
    { value: 'payments_and_group_bills', label: 'Payments & Group Bills' },
    { value: 'bugs_and_technical', label: 'Bugs & Technical Problems' },
    { value: 'other', label: 'Other' },
  ],
  entertainment: [
    { value: 'playback_issues', label: 'Playback Problems' },
    { value: 'av_sync', label: 'Audio / Video Synchronization' },
    { value: 'watch_room_issues', label: 'Watch-Room Problems' },
    { value: 'inappropriate_content', label: 'Inappropriate Content' },
    { value: 'abusive_behavior', label: 'Abusive Behavior' },
    { value: 'account_issues', label: 'Account Problems' },
    { value: 'privacy_concerns', label: 'Privacy Concerns' },
    { value: 'other', label: 'Other' },
  ],
  playflow: [
    { value: 'cheating_report', label: 'Cheating Report' },
    { value: 'player_behavior', label: 'Player Behavior' },
    { value: 'inappropriate_room_name', label: 'Inappropriate Room Name' },
    { value: 'abusive_messages', label: 'Abusive Messages' },
    { value: 'match_issues', label: 'Match Problems' },
    { value: 'game_errors', label: 'Game Errors' },
    { value: 'leaderboard_dispute', label: 'Leaderboard Dispute' },
    { value: 'account_issues', label: 'Account Problems' },
    { value: 'other', label: 'Other' },
  ],
}

export const ALL_SUPPORT_CATEGORIES: readonly string[] = Array.from(
  new Set(
    Object.values(SUPPORT_CATEGORIES_BY_MODULE)
      .flat()
      .map((c) => c.value),
  ),
)

export const SUPPORT_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(SUPPORT_CATEGORIES_BY_MODULE)
    .flat()
    .map((c) => [c.value, c.label]),
)

export const TICKET_STATUS_LABELS: Record<string, string> = {
  open: 'New',
  under_review: 'Under Review',
  waiting_for_admin: 'Under Review',
  waiting_for_user: 'Waiting for User',
  escalated: 'Escalated',
  resolved: 'Resolved',
  rejected: 'Rejected',
  closed: 'Closed',
}

export const HIGH_PRIORITY_REPORT_CATEGORIES = new Set([
  'cheating_report',
  'inappropriate_content',
  'abusive_behavior',
  'abusive_messages',
  'privacy_concerns',
])

export const EVIDENCE_ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
])

export const EVIDENCE_MAX_SIZE_BYTES = 5 * 1024 * 1024 // 5 MB
export const EVIDENCE_MAX_FILES_PER_TICKET = 5

export function sanitizeEvidenceFileName(raw: string): string {
  const base = raw.replace(/[/\\]/g, '_').replace(/[^a-zA-Z0-9._-]/g, '_')
  return base.slice(0, 120) || 'evidence.bin'
}
