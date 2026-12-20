export type AppTheme = 'light' | 'dark' | 'system'

export interface AppearancePreferences {
  theme: AppTheme
  nightShiftEnabled: boolean
  nightShiftStart: string
  nightShiftEnd: string
  turnToneEnabled: boolean
  turnToneVolume: number
}

export interface MobileUser {
  _id: string
  publicId: string
  name: string
  email: string
  avatar?: string
  currency: string
  timezone: string
  upiId: string | null
  emailOtpEnabled: boolean
  twoFactorEnabled?: boolean
  twoFactorEnabledAt: string | null
  enabledFeatures?: string[]
  notificationPreferences: {
    taskReminders: boolean
    habitReminders: boolean
    spendingAlerts: boolean
    dailySummary: boolean
    weeklySummary?: boolean
    monthlySummary?: boolean
    savingsAlerts?: boolean
    inAppEnabled?: boolean
    browserPushEnabled?: boolean
    desktopPushEnabled?: boolean
    androidPushEnabled?: boolean
    quietHoursEnabled?: boolean
    quietHoursStart?: string
    quietHoursEnd?: string
    summaryDeliveryTime?: string
    pushAndInAppEnabled?: boolean
    endOfDayTaskReminderEnabled?: boolean
    endOfDayTaskReminderTime?: string
  }
  emailNotifications: {
    enabled: boolean
    taskReminders: boolean
    habitReminders: boolean
    spendingAlerts: boolean
    dailySummary: boolean
    weeklySummary: boolean
    monthlySummary?: boolean
  }
  appearancePreferences: AppearancePreferences
}

export type ExpenseCategory =
  | 'food'
  | 'transport'
  | 'shopping'
  | 'bills'
  | 'entertainment'
  | 'education'
  | 'health'
  | 'subscriptions'
  | 'salary'
  | 'freelance'
  | 'investment'
  | 'gift'
  | 'other'

export type EntryType = 'expense' | 'income'
export type PaymentMethod = 'upi' | 'cash' | 'card' | 'net_banking' | 'wallet' | 'other'
export type SyncStatus = 'synced' | 'pending_sync' | 'sync_failed' | 'conflict'

export interface TransactionRecord {
  _id: string
  userId: string
  amount: number
  entryType: EntryType
  category: ExpenseCategory
  description?: string
  date: string
  paymentMethod?: PaymentMethod
  source: 'personal' | 'group_bill' | 'subscription'
  serverRevision?: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export interface BudgetSummary {
  _id: string
  name?: string
  category: ExpenseCategory | 'all'
  amount: number
  spent: number
  remaining: number
  pct: number
  rawPct?: number
  overBudget: boolean
  overAmount?: number
  currency: string
  month: string
  periodType?: 'monthly' | 'weekly' | 'custom'
  startDate?: string
  endDate?: string
  daysRemaining?: number
  statusIndicator?: 'normal' | 'approaching' | 'nearly_exhausted' | 'limit_reached' | 'exceeded'
  notifyInApp?: boolean
  notifyEmail?: boolean
  status?: 'active' | 'paused'
}

export type NoteColor = 'default' | 'amber' | 'sky' | 'mint' | 'rose' | 'lavender'
export type NoteType = 'plain' | 'checklist' | 'important' | 'study' | 'work' | 'ideas'

export interface NoteChecklistItem {
  id: string
  text: string
  checked: boolean
}

export interface NoteRecord {
  _id: string
  userId: string
  title: string
  content: string
  tags: string[]
  color?: NoteColor
  folder?: string
  noteType?: NoteType
  checklist?: NoteChecklistItem[]
  pinned: boolean
  archived: boolean
  deleted?: boolean
  deletedAt?: string | null
  boardOrder?: number
  projectId?: string | null
  reminderAt?: string | null
  reminderSent?: boolean
  serverRevision?: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export interface ActivityRecord {
  _id: string
  type: string
  referenceId?: string
  title: string
  metadata?: Record<string, unknown>
  createdAt: string
}

export interface NotificationItem {
  _id: string
  userId?: string
  title: string
  message: string
  type: 'habit' | 'task' | 'expense' | 'general' | 'reminder'
  category?: string
  deepLink?: string
  metadata?: Record<string, string | number | boolean>
  read: boolean
  createdAt: string
}

export interface NotificationLogEntry {
  _id: string
  type: string
  typeLabel?: string
  module?: string
  scheduledAt: string
  sentAt: string | null
  status: string
  channel?: 'push_in_app' | 'email'
  deliveryStatus?: 'sent' | 'delivered' | 'failed' | 'skipped' | 'pending' | 'retrying'
  deliveryStatusLabel?: string
  failureReason?: string | null
  skipReason?: string | null
  contentPreview: string
  emailSubject?: string | null
  forDate?: string
}

export interface DashboardPayload {
  user: { name: string; email: string }
  financeSummary: {
    month: string
    income: number
    expenses: number
    balance: number
  }
  spending: {
    today: number
    week: number
    month: number
    topCategory: { name: string; emoji: string; amount: number } | null
    weeklyChart: number[]
  }
  moneySummary?: {
    toCollectMinor: number
    toPayMinor: number
    netMinor: number
  }
  budgets: BudgetSummary[]
  recentTransactions: TransactionRecord[]
  recentNotes: Array<{ _id: string; title: string; content: string; updatedAt: string }>
  notifications: NotificationItem[]
  unreadNotifications: number
  insights: Array<{ text: string; icon: string }>
}

export type SyncEntityType =
  | 'expense'
  | 'note'
  | 'task'
  | 'calendarEvent'
  | 'habit'
  | 'habitLog'
  | 'routine'
  | 'routineLog'
  | 'attendanceRecord'
  | 'academicAssignment'
  | 'studySession'
  | 'flashcardDeck'
export type MutationOp = 'create' | 'update' | 'delete'

export type TaskPriority = 'low' | 'medium' | 'high'
export type TaskRecurring = 'none' | 'daily' | 'weekly' | 'monthly'

export interface TaskRecord {
  _id: string
  userId: string
  title: string
  description?: string
  completed: boolean
  priority: TaskPriority
  dueDate?: string
  dueTime?: string
  recurring: TaskRecurring
  projectId?: string | null
  serverRevision: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export type CalendarCategory =
  | 'personal'
  | 'class'
  | 'meeting'
  | 'appointment'
  | 'deadline'
  | 'work'
  | 'health'
  | 'other'

export type RecurrenceFrequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom'

export interface CalendarRecurrence {
  frequency: RecurrenceFrequency
  interval: number
  daysOfWeek: number[]
  endDate?: string | null
  count?: number | null
}

export interface CalendarAttendee {
  name: string
  email?: string
  personId?: string
  lifeFlowId?: string
}

export interface CalendarEventRecord {
  _id: string
  userId: string
  title: string
  description?: string
  category: CalendarCategory
  color?: string
  location?: string
  startAt: string
  endAt: string
  startDate: string
  endDate: string
  startTime?: string
  endTime?: string
  allDay: boolean
  timezone: string
  attendees?: CalendarAttendee[]
  recurrence: CalendarRecurrence
  excludedDates: string[]
  seriesMasterId?: string | null
  occurrenceDate?: string | null
  reminderMinutesBefore: number[]
  remindersSent?: string[]
  lastReminderStatus?: string | null
  lastReminderAt?: string | null
  serverRevision: number
  syncStatus?: SyncStatus
  createdAt: string
  updatedAt: string
}

export interface UnifiedMobileCalendarItem {
  occurrenceId: string
  id: string
  date: string
  endDate?: string
  type: 'calendar_event' | 'task' | 'habit' | 'money' | 'group_bill' | 'subscription' | 'goal' | 'project'
  category?: string
  title: string
  description?: string
  location?: string
  startTime?: string
  endTime?: string
  allDay?: boolean
  timezone?: string
  color?: string
  status?: string
  overdue?: boolean
  isRecurring?: boolean
  recurrence?: CalendarRecurrence
  occurrenceDate?: string
  seriesMasterId?: string | null
  reminderMinutesBefore?: number[]
  lastReminderStatus?: string | null
  attendees?: CalendarAttendee[]
  metadata?: Record<string, unknown>
}

export interface PendingMutation {
  id: number
  userId: string
  mutationId: string
  entityType: SyncEntityType
  entityId: string
  operation: MutationOp
  payload: Record<string, unknown>
  baseRevision: number
  attempts: number
  nextRetryAt: number
  lastError: string | null
  createdAt: string
}

export interface SyncState {
  isOnline: boolean
  phase: 'idle' | 'syncing' | 'error'
  pendingCount: number
  conflictCount: number
  lastSyncedAt: string | null
  lastError: string | null
}

// ── Secure Document Vault ─────────────────────────────────────────────────────

export interface VaultFolderItem {
  id: string
  name: string
  parentId: string | null
  color: string
  pinProtected: boolean
  pinVersion: number
  createdAt?: string
}

export interface VaultDocumentItem {
  id: string
  folderId: string | null
  title: string
  originalFilename: string
  extension: string
  mimeType: string
  sizeBytes: number
  checksumSha256: string
  tags: string[]
  description: string
  textPreview: string | null
  pinProtected: boolean
  folderPinProtected: boolean
  pinVersion: number
  isFavorite?: boolean
  deleted?: boolean
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface VaultUsageSummary {
  documentCount: number
  folderCount: number
  protectedCount: number
  protectedFolderCount?: number
  deletedCount?: number
  usedBytes: number
  encryptedUsedBytes: number
  quotaBytes: number
  maxFileBytes: number
  utilizationPct: number
  autoLockMinutes: number
  storageProvider: string
}

export interface VaultAccessLogItem {
  _id: string
  action: string
  outcome: 'success' | 'failure' | 'denied'
  platform: 'web' | 'desktop' | 'android'
  reason?: string | null
  sizeBytes?: number | null
  createdAt: string
}

// ── LifeFlow AI Assistant ─────────────────────────────────────────────────────

export type AssistantPeriod = 'daily' | 'weekly' | 'monthly'

export interface AiProviderStatus {
  configured: boolean
  providerKind: 'nvidia' | 'none'
  model: string | null
  configurationMessage: string
}

export interface PersonalAiContext {
  period: AssistantPeriod
  periodLabel: string
  startDate: string
  endDate: string
  currency: string
  userFirstName: string
  spending: {
    incomeTotal: number
    expenseTotal: number
    netSavings: number
    transactionCount: number
    previousPeriodExpenseTotal: number
    expenseChangePct: number | null
    topCategories: Array<{ category: string; amount: number; sharePct: number }>
  }
  budgets: {
    month: string
    totalBudgeted: number
    totalSpent: number
    overallUtilizationPct: number
    items: Array<{
      category: string
      budgeted: number
      spent: number
      utilizationPct: number
      overBudget: boolean
    }>
  }
  activities: {
    totalInPeriod: number
    byType: Record<string, number>
    recentTitles: string[]
  }
  tasksAndHabits: {
    pendingTasks: number
    completedInPeriod: number
    overdueTasks: number
    activeHabits: number
    habitCheckinsInPeriod: number
    upcomingTaskTitles: string[]
  }
  notes: {
    activeCount: number
    pinnedCount: number
    topTags: string[]
    recentNotes: Array<{ title: string; snippet: string; updatedAt: string }>
  }
  documents: {
    totalCount: number
    accessibleCount: number
    lockedExcludedCount: number
    byExtension: Record<string, number>
    items: Array<{
      title: string
      extension: string
      sizeBytes: number
      tags: string[]
      preview: string | null
    }>
  }
  trends: string[]
  dataTransparency: {
    userIdScoped: true
    readOnly: true
    sourcesUsed: Array<{ source: string; recordCount: number }>
    note: string
  }
}

export interface AiConversationSummary {
  _id: string
  title: string
  createdAt: string
  updatedAt: string
  expiresAt: string
}

export interface AiChatMessageItem {
  _id: string
  role: 'user' | 'assistant'
  content: string
  period: AssistantPeriod
  mode?: 'ai_provider' | 'summary' | 'unconfigured' | 'provider_error' | 'scoped_refusal'
  createdAt: string
}

export interface AiPendingActionItem {
  id: string
  toolName: string
  summary: string
  affectedPreview?: string
}

export interface VaultPermissionRequestItem {
  documents: Array<{ id: string; title: string; extension: string }>
  operation: string
  purpose: string
  scope: 'request' | 'conversation'
}

export interface AiQueryResponse {
  userId?: string
  conversationId?: string
  activeConversationId?: string | null
  conversations?: AiConversationSummary[]
  question: string
  context: PersonalAiContext
  providerStatus: AiProviderStatus
  answer: string | null
  providerConfigured: boolean
  providerError?: string
  configurationMessage: string
  mode: 'ai_provider' | 'summary' | 'unconfigured' | 'provider_error' | 'scoped_refusal'
  messages?: AiChatMessageItem[]
  pendingAction?: AiPendingActionItem
  vaultPermissionRequest?: VaultPermissionRequestItem | null
  confirmResult?: {
    ok: boolean
    status: string
    summary: string
    error?: string
  }
}

// ── Admin Command Center ──────────────────────────────────────────────────────

export type AdminRole = 'super_admin' | 'admin' | 'support' | 'auditor'

export interface MobileAdminUser {
  adminId: string
  name: string
  email: string
  role: AdminRole
}

export interface CommandCenterOverview {
  generatedAt: string
  overview: {
    users: {
      total: number
      active: number
      suspended: number
      deleted: number
      newLast24h: number
      activeNow: number
      activeSessions: number
    }
    health: {
      dbConnected: boolean
      maintenanceMode: boolean
      apiEvents24h: number
      apiFailures24h: number
      storageBackend: string
      storageHealthy: boolean
    }
    backgroundJobs: {
      pendingNotifications: number
      failedNotifications24h: number
      schedulerLocks: Array<{ key: string; lockedUntil: string | null }>
    }
    systemErrors: Array<{
      _id: string
      module: string
      event: string
      message?: string
      createdAt: string
    }>
  }
  monitoring: {
    platforms: Array<{
      platform: 'web' | 'desktop' | 'android'
      activeSessions15m: number
      sessions24h: number
      versions: string[]
      telemetryAvailable: boolean
    }>
  }
  security: {
    failedLogins24h: number
    revokedSessions24h: number
    suspiciousIps: Array<{ ip: string; failures24h: number }>
    recentEvents: Array<{
      _id: string
      type: string
      ip: string
      severity?: string
      createdAt: string
    }>
  }
  storage: {
    backend: string
    totalCombinedBytes: number
    vault: {
      documentCount: number
      plainBytes: number
      encryptedBytes: number
      pinProtectedCount: number
    }
    proofs: {
      count: number
      bytes: number
    }
    uploadFailures24h: number
    capacityWarning: boolean
    userQuotaBytes: number
    perUserUsage: Array<{
      userId: string
      publicId: string
      documentCount: number
      usedBytes: number
      quotaPct: number
    }>
  }
  operations: {
    maintenanceMode: boolean
    lastBackupVerifiedAt: string | null
    collectionCount: number
    announcements: Array<{
      id: string
      title: string
      type: string
      status: string
      createdAt: string
    }>
  }
  auditLogs: Array<{
    _id: string
    actorEmail?: string
    actorRole?: string
    action: string
    result: string
    createdAt: string
  }>
}

export interface AdminDirectoryUser {
  _id: string
  publicId: string
  name: string
  email: string
  accountStatus: 'active' | 'suspended' | 'deleted'
  suspendedReason?: string | null
  emailVerified?: boolean
  twoFactorEnabled?: boolean
  createdAt: string
}

export interface AdminOperatorItem {
  _id: string
  name: string
  email: string
  role: AdminRole
  isActive: boolean
  createdAt: string
}

export type HabitCategory =
  | 'health'
  | 'fitness'
  | 'learning'
  | 'mindfulness'
  | 'productivity'
  | 'sleep'
  | 'nutrition'
  | 'other'

export interface HabitRecord {
  _id: string
  userId: string
  name: string
  icon: string
  description?: string
  frequency: 'daily' | 'weekly'
  target: number
  category?: HabitCategory
  scheduleType?: 'daily' | 'weekdays' | 'custom'
  scheduledDays?: number[]
  intervalDays?: number
  startDate?: string
  paused?: boolean
  preferredTime?: string
  reminderEnabled?: boolean
  reminderTime?: string
  routineId?: string | null
  serverRevision: number
  syncStatus: SyncStatus
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

export interface HabitLogRecord {
  _id: string
  userId: string
  habitId: string
  date: string
  completed: boolean
  status?: 'completed' | 'skipped'
  value?: number
  note?: string
  serverRevision: number
  syncStatus: SyncStatus
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

export interface RoutineActivityRecord {
  id: string
  title: string
  icon?: string
  durationMinutes?: number
  preferredTime?: string
  order: number
  habitId?: string
}

export interface RoutineRecord {
  _id: string
  userId: string
  name: string
  type: 'morning' | 'evening' | 'custom'
  description?: string
  icon: string
  preferredTime?: string
  reminderEnabled: boolean
  reminderTime?: string
  scheduledDays: number[]
  paused: boolean
  activities: RoutineActivityRecord[]
  serverRevision: number
  syncStatus: SyncStatus
  deleted?: boolean
  createdAt: string
  updatedAt: string
}

export interface RoutineActivityLogEntry {
  activityId: string
  status: 'completed' | 'skipped' | 'missed'
  completedAt?: string
  note?: string
}

export interface RoutineLogRecord {
  _id: string
  userId: string
  routineId: string
  date: string
  entries: RoutineActivityLogEntry[]
  serverRevision: number
  syncStatus: SyncStatus
  deleted?: boolean
  createdAt: string
  updatedAt: string
}
