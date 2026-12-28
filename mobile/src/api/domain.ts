import { adminApiRequest, apiDownloadBase64, apiMultipartUpload, apiRequest } from './client'
import type {
  ActivityRecord,
  AdminDirectoryUser,
  AdminOperatorItem,
  AdminRole,
  AiChatMessageItem,
  AiConversationSummary,
  AiQueryResponse,
  AiProviderStatus,
  AssistantPeriod,
  BudgetSummary,
  CalendarEventRecord,
  CommandCenterOverview,
  DashboardPayload,
  ExpenseCategory,
  MobileAdminUser,
  MobileUser,
  NoteRecord,
  NotificationItem,
  NotificationLogEntry,
  PaymentMethod,
  PersonalAiContext,
  TaskRecord,
  TransactionRecord,
  UnifiedMobileCalendarItem,
  VaultAccessLogItem,
  VaultDocumentItem,
  VaultFolderItem,
  VaultUsageSummary,
} from '../types'

// ── Auth & Account Lifecycle ──────────────────────────────────────────────────

export interface LoginResponse {
  message?: string
  twoFactorRequired?: boolean
  twoFactorMethod?: 'totp' | 'email_otp'
  challengeId?: string
  maskedEmail?: string
  otpExpiresAt?: string
  resendCooldownSeconds?: number
  sessionToken?: string
  redirectTo?: string
  user?: { name: string; email: string }
  isAdminSession?: boolean
  adminSessionToken?: string
  admin?: MobileAdminUser
}

export const authApi = {
  login(email: string, password: string, rememberMe = false) {
    return apiRequest<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password, rememberMe },
      skipAuthVerificationOn401: true,
    })
  },
  signup(input: {
    name: string
    email: string
    password: string
    confirmPassword: string
    acceptLegal: boolean
    signupSource?: 'android'
  }) {
    return apiRequest<{ message: string; email?: string; consentRecordId?: string }>('/api/auth/signup', {
      method: 'POST',
      body: { ...input, signupSource: input.signupSource ?? 'android' },
      skipAuthVerificationOn401: true,
    })
  },
  resendVerification(email: string) {
    return apiRequest<{ message: string }>('/api/auth/resend-verification', {
      method: 'POST',
      body: { email },
      skipAuthVerificationOn401: true,
    })
  },
  forgotPassword(email: string) {
    return apiRequest<{ message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
      skipAuthVerificationOn401: true,
    })
  },
  verifyPasswordResetOtp(email: string, otp: string) {
    return apiRequest<{ verified: boolean; resetToken: string }>('/api/auth/forgot-password/verify-otp', {
      method: 'POST',
      body: { email, otp },
      skipAuthVerificationOn401: true,
    })
  },
  resetPassword(input: { resetToken?: string; token?: string; password: string; confirmPassword: string }) {
    return apiRequest<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: input,
      skipAuthVerificationOn401: true,
    })
  },
  verifyTotp2fa(code: string, isRecovery = false) {
    return apiRequest<LoginResponse>(
      '/api/auth/verify-2fa',
      {
        method: 'POST',
        body: { code, isRecovery },
        usePendingToken: true,
        skipAuthVerificationOn401: true,
      },
    )
  },
  verifyEmailOtp2fa(otp: string, challengeId?: string) {
    return apiRequest<LoginResponse>(
      '/api/auth/2fa/email/login-verify',
      {
        method: 'POST',
        body: { otp, ...(challengeId ? { challengeId } : {}) },
        usePendingToken: true,
        skipAuthVerificationOn401: true,
      },
    )
  },
  resendEmail2faOtp(challengeId?: string) {
    return apiRequest<{ message: string; otpExpiresAt?: string; resendCooldownSeconds?: number }>('/api/auth/2fa/email/resend', {
      method: 'POST',
      body: { purpose: '2fa_login', ...(challengeId ? { challengeId } : {}) },
      usePendingToken: true,
      skipAuthVerificationOn401: true,
    })
  },
  cancelLoginChallenge() {
    return apiRequest<{ ok: boolean }>('/api/auth/login/cancel', {
      method: 'POST',
      usePendingToken: true,
      skipAuthVerificationOn401: true,
    })
  },
  sessionStatusGet() {
    return apiRequest<{ active: boolean; reason?: string; idleTimeoutMs?: number }>(
      '/api/auth/session-status',
      { method: 'GET', skipAuthVerificationOn401: true },
    )
  },
  sessionKeepAlive() {
    return apiRequest<{ active: boolean; reason?: string; sessionToken?: string }>(
      '/api/auth/session-status',
      { method: 'POST', body: { userActive: true }, skipAuthVerificationOn401: true },
    )
  },
  logout(refreshToken?: string | null) {
    return apiRequest<{ message?: string }>('/api/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
      skipAuthVerificationOn401: true,
    })
  },
  logoutAll(keepCurrent = false) {
    return apiRequest<{ ok: boolean; revokedCount: number; message: string }>('/api/auth/logout-all', {
      method: 'POST',
      body: { keepCurrent },
    })
  },
  getSessions() {
    return apiRequest<{
      sessions: Array<{
        id: string
        deviceName: string
        platform: string
        browser: string
        os: string
        persistent: boolean
        lastActiveAt: string
        createdAt: string
        expiresAt: string
        isCurrent: boolean
      }>
    }>('/api/auth/sessions', { method: 'GET' })
  },
  revokeSession(id: string) {
    return apiRequest<{ ok: boolean; revokedCurrent?: boolean; message: string }>(
      `/api/auth/sessions/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    )
  },
  getMe() {
    return apiRequest<{ user: MobileUser }>('/api/auth/me', { method: 'GET' })
  },
}

// ── Dashboard & Analytics ─────────────────────────────────────────────────────

export const dashboardApi = {
  getOverview() {
    return apiRequest<DashboardPayload>('/api/dashboard', { method: 'GET' })
  },
  getAnalytics(year: number, month: number) {
    return apiRequest<{
      section: 'personal'
      stats: {
        totalThisMonth: number
        totalPrevMonth: number
        avgPerDay: number
        monthlyChange: number | null
      }
      categoryBreakdown: Array<{ category: string; label: string; emoji: string; color: string; amount: number }>
      insights: Array<{ text: string; icon: string }>
    }>(`/api/analytics?year=${year}&month=${month}&section=personal`, { method: 'GET' })
  },
}

// ── Transactions & Budgets ────────────────────────────────────────────────────

export const moneyApi = {
  listTransactions(params?: { month?: string; category?: string; entryType?: 'expense' | 'income' }) {
    const qs = new URLSearchParams()
    if (params?.month) qs.set('month', params.month)
    if (params?.category) qs.set('category', params.category)
    if (params?.entryType) qs.set('entryType', params.entryType)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{
      expenses: TransactionRecord[]
      total: number
      expenseTotal: number
      incomeTotal: number
      netBalance: number
    }>(`/api/expenses${suffix}`, { method: 'GET' })
  },
  createTransaction(input: {
    amount: number
    entryType: 'expense' | 'income'
    category: ExpenseCategory
    description?: string
    date: string
    paymentMethod?: PaymentMethod
  }) {
    return apiRequest<{ expense: TransactionRecord }>('/api/expenses', {
      method: 'POST',
      body: input,
    })
  },
  updateTransaction(
    id: string,
    patch: Partial<{
      amount: number
      entryType: 'expense' | 'income'
      category: ExpenseCategory
      description: string
      date: string
      paymentMethod: PaymentMethod
    }>,
  ) {
    return apiRequest<{ expense: TransactionRecord }>(`/api/expenses/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  deleteTransaction(id: string) {
    return apiRequest<{ message?: string }>(`/api/expenses/${id}`, { method: 'DELETE' })
  },
  sendTransactionEmail(
    id: string,
    payload: {
      recipientEmail?: string
      subject?: string
      message?: string
      includeNotes?: boolean
      idempotencyKey?: string
    },
  ) {
    return apiRequest<{ sent: boolean; deduplicated?: boolean; error?: string }>(`/api/expenses/${id}/send-email`, {
      method: 'POST',
      body: payload,
    })
  },
  listBudgets(month: string) {
    return apiRequest<{ budgets: BudgetSummary[]; month: string }>(`/api/budgets?month=${month}`, {
      method: 'GET',
    })
  },
  getBudgetDetail(id: string) {
    return apiRequest<{
      budget: BudgetSummary
      expenses: Array<{ _id: string; amount: number; eligibleAmount: number; category: string; description: string; date: string; refunded?: boolean }>
      trend: Array<{ date: string; amount: number }>
    }>(`/api/budgets/${id}`, {
      method: 'GET',
    })
  },
  saveBudget(input: {
    name?: string
    category: ExpenseCategory | 'all'
    amount: number
    currency?: string
    periodType?: 'monthly' | 'weekly' | 'custom'
    month?: string
    startDate?: string
    endDate?: string
    notifyInApp?: boolean
    notifyEmail?: boolean
  }) {
    return apiRequest<{ budget: BudgetSummary }>('/api/budgets', {
      method: 'POST',
      body: input,
    })
  },
  deleteBudget(id: string) {
    return apiRequest<{ message: string }>(`/api/budgets/${id}`, { method: 'DELETE' })
  },
}

// ── Notes ─────────────────────────────────────────────────────────────────────

export const notesApi = {
  list(params?: { archived?: boolean; all?: boolean; includeDeleted?: boolean; deleted?: boolean }) {
    const qs = new URLSearchParams()
    if (params?.all) qs.set('all', 'true')
    else if (params?.archived) qs.set('archived', 'true')
    if (params?.includeDeleted) qs.set('includeDeleted', 'true')
    if (params?.deleted) qs.set('deleted', 'true')
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{ notes: NoteRecord[] }>(`/api/notes${suffix}`, { method: 'GET' })
  },
  create(input: {
    title?: string
    content?: string
    tags?: string[]
    color?: NoteRecord['color']
    folder?: string
    noteType?: NoteRecord['noteType']
    checklist?: NoteRecord['checklist']
    pinned?: boolean
    reminderAt?: string | null
  }) {
    return apiRequest<{ note: NoteRecord }>('/api/notes', { method: 'POST', body: input })
  },
  update(
    id: string,
    patch: Partial<{
      title: string
      content: string
      tags: string[]
      color: NoteRecord['color']
      folder: string
      noteType: NoteRecord['noteType']
      checklist: NoteRecord['checklist']
      pinned: boolean
      archived: boolean
      boardOrder: number
      reminderAt: string | null
    }>,
  ) {
    return apiRequest<{ note: NoteRecord }>(`/api/notes/${id}`, { method: 'PATCH', body: patch })
  },
  remove(id: string, permanent = false) {
    const suffix = permanent ? '?permanent=true' : ''
    return apiRequest<{ message?: string }>(`/api/notes/${id}${suffix}`, { method: 'DELETE' })
  },
  restore(id: string) {
    return apiRequest<{ note: NoteRecord }>(`/api/notes/${id}/restore`, { method: 'POST' })
  },
}

// ── Activity & Notifications ──────────────────────────────────────────────────

export const activityApi = {
  list(limit = 50, type?: string) {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (type) qs.set('type', type)
    return apiRequest<{ activities: ActivityRecord[]; total: number }>(`/api/activity?${qs.toString()}`, {
      method: 'GET',
    })
  },
  listRecent(limit = 15) {
    return apiRequest<{ activities: Array<{ _id: string; type: string; entityTitle: string; action: string; timestamp: string }> }>(
      `/api/recent-activity?limit=${limit}`,
      { method: 'GET' },
    )
  },
  sendHeartbeat(
    module: 'notes' | 'tasks' | 'habits' | 'projects' | 'expenses' | 'subscriptions' | 'general',
    sessionId: string,
    syncStatus?: {
      lastSyncAt?: string | null
      pendingCount?: number
      failedCount?: number
      lastError?: string | null
    },
  ) {
    return apiRequest<void>('/api/module-heartbeat', {
      method: 'POST',
      body: {
        module,
        sessionId,
        userActive: true,
        platform: 'android',
        appVersion: '1.0.0',
        ...(syncStatus ? { syncStatus } : {}),
      },
    })
  },
}

export const notificationsApi = {
  list(unreadOnly = false) {
    return apiRequest<{ notifications: NotificationItem[]; unreadCount: number }>(
      `/api/notifications${unreadOnly ? '?unread=true' : ''}`,
      { method: 'GET' },
    )
  },
  markRead(id: string, read = true) {
    return apiRequest<{ notification: NotificationItem }>('/api/notifications', {
      method: 'PATCH',
      body: { id, read },
    })
  },
  markAllRead() {
    return apiRequest<{ message: string }>('/api/notifications', {
      method: 'PATCH',
      body: { action: 'markAllRead' },
    })
  },
  remove(id: string) {
    return apiRequest<{ message: string }>(`/api/notifications?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },
  history(page = 1, limit = 20, cursor?: string | null) {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (cursor) qs.set('cursor', cursor)
    else qs.set('page', String(page))
    return apiRequest<{
      history?: NotificationLogEntry[]
      logs?: NotificationLogEntry[]
      total: number
      hasMore?: boolean
      nextCursor?: string | null
    }>(
      `/api/notifications/history?${qs.toString()}`,
      { method: 'GET' },
    )
  },
  registerExpoPushToken(token: string) {
    return apiRequest<{ ok: boolean }>('/api/push-subscription', {
      method: 'POST',
      body: { provider: 'expo', token },
    })
  },
  unregisterExpoPushToken(token: string) {
    return apiRequest<{ ok: boolean }>('/api/push-subscription', {
      method: 'DELETE',
      body: { provider: 'expo', token },
    })
  },
  registerNativeDevice(deviceId: string, appVersion = '1.0.0') {
    return apiRequest<{ ok: boolean }>('/api/push-subscription', {
      method: 'POST',
      body: {
        provider: 'android-local',
        platform: 'android',
        deviceId,
        deviceName: 'LifeFlow Android',
        appVersion,
      },
    })
  },
  ackDelivery(
    notificationId: string,
    event: 'device_received' | 'displayed' | 'clicked',
    deviceKey: string,
  ) {
    return apiRequest<{ ok: boolean }>('/api/notifications/delivery', {
      method: 'POST',
      body: {
        notificationId,
        event,
        platform: 'android',
        provider: 'android-local',
        deviceKey,
      },
    })
  },
}

// ── Profile, Security & 2FA Settings ──────────────────────────────────────────

export const profileApi = {
  updateProfile(input: { name: string; currency: string; timezone: string; upiId?: string | null }) {
    return apiRequest<{ user: MobileUser }>('/api/auth/me', { method: 'PATCH', body: input })
  },
  getRegionalPreferences() {
    return apiRequest<{ currency: string; timezone: string }>('/api/profile/regional-preferences', { method: 'GET' })
  },
  updateRegionalPreferences(input: { currency: string; timezone: string }) {
    return apiRequest<{ currency: string; timezone: string }>('/api/profile/regional-preferences', {
      method: 'PATCH',
      body: input,
    })
  },
  getPaymentPreferences() {
    return apiRequest<{ upiId: string | null }>('/api/profile/payment-preferences', { method: 'GET' })
  },
  updatePaymentPreferences(input: { upiId: string | null }) {
    return apiRequest<{ upiId: string | null }>('/api/profile/payment-preferences', {
      method: 'PATCH',
      body: input,
    })
  },
  updateNotifications(input: {
    notificationPreferences?: Partial<MobileUser['notificationPreferences']>
    emailNotifications?: Partial<MobileUser['emailNotifications']>
  }) {
    return apiRequest<{ user: MobileUser }>('/api/auth/me', {
      method: 'PATCH',
      body: { action: 'updateNotifications', ...input },
    })
  },
  updateAppearance(appearancePreferences: Partial<MobileUser['appearancePreferences']>) {
    return apiRequest<{ user: MobileUser }>('/api/auth/me', {
      method: 'PATCH',
      body: { action: 'updateAppearance', appearancePreferences },
    })
  },
  changePassword(input: {
    currentPassword: string
    newPassword: string
    confirmNewPassword: string
  }) {
    return apiRequest<{ message: string }>('/api/auth/me', {
      method: 'PATCH',
      body: { action: 'changePassword', ...input },
    })
  },
  setupTotp2fa() {
    return apiRequest<{ qrCodeDataUrl: string; manualKey: string }>('/api/auth/2fa/setup', {
      method: 'GET',
    })
  },
  enableTotp2fa(code: string) {
    return apiRequest<{ message: string; recoveryCodes?: string[] }>('/api/auth/2fa/enable', {
      method: 'POST',
      body: { code },
    })
  },
  getFeatures() {
    return apiRequest<{
      enabledFeatures: string[]
      features: Array<{
        key: string
        label: string
        description: string
        category: string
        enabled: boolean
        aiAccessGranted: boolean
      }>
    }>('/api/profile/features', { method: 'GET' })
  },
  updateFeatures(input: { featureKey?: string; enabled?: boolean; restoreAll?: boolean }) {
    return apiRequest<{ enabledFeatures: string[] }>('/api/profile/features', {
      method: 'PATCH',
      body: input,
    })
  },
  updateAiPermission(input: { action: 'grant' | 'revoke'; featureKey: string; scope?: 'persistent' | 'conversation' | 'request' }) {
    return apiRequest<{ ok: boolean }>('/api/profile/ai-permissions', {
      method: 'POST',
      body: input,
    })
  },
  disableTotp2fa(password: string) {
    return apiRequest<{ message: string }>('/api/auth/2fa/disable', {
      method: 'POST',
      body: { password },
    })
  },
  requestEnableEmailOtp(password: string) {
    return apiRequest<{ message: string }>('/api/auth/2fa/email/enable-request', {
      method: 'POST',
      body: { password },
    })
  },
  verifyEnableEmailOtp(otp: string) {
    return apiRequest<{ message: string }>('/api/auth/2fa/email/enable-verify', {
      method: 'POST',
      body: { otp },
    })
  },
  requestDisableEmailOtp(password: string) {
    return apiRequest<{ message: string }>('/api/auth/2fa/email/disable-request', {
      method: 'POST',
      body: { password },
    })
  },
  verifyDisableEmailOtp(otp: string) {
    return apiRequest<{ message: string }>('/api/auth/2fa/email/disable-verify', {
      method: 'POST',
      body: { otp },
    })
  },
}

// ── Secure Document Vault ─────────────────────────────────────────────────────

export const vaultApi = {
  listDocuments(params?: {
    q?: string
    folderId?: string
    tag?: string
    extension?: string
    view?: 'all' | 'recents' | 'favorites' | 'trash'
    sort?: 'name' | 'date' | 'type' | 'size'
    order?: 'asc' | 'desc'
    page?: number
    limit?: number
  }) {
    const qs = new URLSearchParams()
    if (params?.q) qs.set('q', params.q)
    if (params?.folderId) qs.set('folderId', params.folderId)
    if (params?.tag) qs.set('tag', params.tag)
    if (params?.extension) qs.set('extension', params.extension)
    if (params?.view && params.view !== 'all') qs.set('view', params.view)
    if (params?.sort) qs.set('sort', params.sort)
    if (params?.order) qs.set('order', params.order)
    if (params?.page) qs.set('page', String(params.page))
    if (params?.limit) qs.set('limit', String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{
      documents: VaultDocumentItem[]
      folders: VaultFolderItem[]
      usage: VaultUsageSummary
    }>(`/api/vault/documents${suffix}`, { method: 'GET' })
  },
  uploadDocuments(input: {
    files: Array<{ uri: string; name: string; type?: string }>
    folderId?: string | null
    description?: string
    tags?: string
    pin?: string
    title?: string
  }) {
    const form = new FormData()
    for (const f of input.files) {
      form.append('files', {
        uri: f.uri,
        name: f.name || 'document',
        type: f.type || 'application/octet-stream',
      } as unknown as Blob)
    }
    if (input.folderId) form.append('folderId', input.folderId)
    if (input.description) form.append('description', input.description)
    if (input.tags) form.append('tags', input.tags)
    if (input.pin) form.append('pin', input.pin)
    if (input.title && input.files.length === 1) form.append('title', input.title)

    return apiMultipartUpload<{
      documents: VaultDocumentItem[]
      rejectedFiles: Array<{ filename: string; reason: string }>
      usage: VaultUsageSummary
    }>('/api/vault/documents', form)
  },
  updateDocument(
    id: string,
    patch: Partial<{ title: string; description: string; tags: string[]; folderId: string | null; isFavorite: boolean }>,
  ) {
    return apiRequest<{ document: VaultDocumentItem }>(`/api/vault/documents/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  deleteDocument(id: string, permanent = false) {
    return apiRequest<{ message?: string; usage?: VaultUsageSummary }>(
      `/api/vault/documents/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' },
    )
  },
  restoreDocument(id: string) {
    return apiRequest<{ document: VaultDocumentItem; usage?: VaultUsageSummary }>(
      `/api/vault/documents/${id}/restore`,
      { method: 'POST' },
    )
  },
  manageDocumentPin(
    id: string,
    input: { action: 'set' | 'change' | 'remove'; newPin?: string; currentPin?: string; accountPassword?: string },
  ) {
    return apiRequest<{ document: VaultDocumentItem }>(`/api/vault/documents/${id}/pin`, {
      method: 'POST',
      body: input,
    })
  },
  unlockDocument(id: string, pin: string) {
    return apiRequest<{ unlocked: boolean; ticket: string; expiresInSeconds: number; textPreview: string | null }>(
      `/api/vault/documents/${id}/unlock`,
      { method: 'POST', body: { pin } },
    )
  },
  downloadDocument(
    id: string,
    options?: { mode?: 'inline' | 'attachment'; docTicket?: string; folderTicket?: string },
  ) {
    const headers: Record<string, string> = {}
    if (options?.docTicket) headers['x-vault-ticket'] = options.docTicket
    if (options?.folderTicket) headers['x-vault-folder-ticket'] = options.folderTicket
    const mode = options?.mode === 'inline' ? 'inline' : 'attachment'
    return apiDownloadBase64(`/api/vault/documents/${id}/download?mode=${mode}`, headers)
  },
  createFolder(input: { name: string; parentId?: string | null; color?: string; pin?: string }) {
    return apiRequest<{ folder: VaultFolderItem }>('/api/vault/folders', {
      method: 'POST',
      body: input,
    })
  },
  deleteFolder(id: string) {
    return apiRequest<{ message?: string }>(`/api/vault/folders/${id}`, { method: 'DELETE' })
  },
  manageFolderPin(
    id: string,
    input: { action: 'set' | 'change' | 'remove'; newPin?: string; currentPin?: string; accountPassword?: string },
  ) {
    return apiRequest<{ folder: VaultFolderItem }>(`/api/vault/folders/${id}/pin`, {
      method: 'POST',
      body: input,
    })
  },
  unlockFolder(id: string, pin: string) {
    return apiRequest<{ unlocked: boolean; folderTicket: string; expiresInSeconds: number }>(
      `/api/vault/folders/${id}/unlock`,
      { method: 'POST', body: { pin } },
    )
  },
  getUsage() {
    return apiRequest<{ usage: VaultUsageSummary; recentLogs: VaultAccessLogItem[] }>('/api/vault/usage', {
      method: 'GET',
    })
  },
  updateAutoLock(autoLockMinutes: number) {
    return apiRequest<{ usage: VaultUsageSummary }>('/api/vault/usage', {
      method: 'PATCH',
      body: { autoLockMinutes },
    })
  },
  listAiPermissions() {
    return apiRequest<{
      vaultDocuments: Array<{ _id: string; title: string; extension?: string }>
      activePermissions: Array<{ _id: string; documentIds: string[]; scope: string; expiresAt?: string }>
    }>('/api/vault/ai-permission', { method: 'GET' })
  },
  grantAiPermission(input: { documentIds: string[]; scope?: 'request' | 'conversation'; purpose?: string }) {
    return apiRequest<{
      permission: { _id: string; documentIds: string[]; scope: string }
    }>('/api/vault/ai-permission', {
      method: 'POST',
      body: {
        documentIds: input.documentIds,
        scope: input.scope ?? 'conversation',
        purpose: input.purpose ?? 'LifeFlow AI Assistant request on mobile',
      },
    })
  },
  revokeAiPermission(permissionId?: string) {
    const qs = permissionId ? `?permissionId=${encodeURIComponent(permissionId)}` : ''
    return apiRequest<{ revoked: boolean }>(`/api/vault/ai-permission${qs}`, { method: 'DELETE' })
  },
}

// ── LifeFlow AI Assistant (Central Personal AI Agent) ─────────────────────────

export const aiAssistantApi = {
  getContext(
    input:
      | AssistantPeriod
      | { period?: AssistantPeriod; conversationId?: string | null; newChat?: boolean } = 'monthly',
  ) {
    const opts = typeof input === 'string' ? { period: input } : input
    const params = new URLSearchParams()
    params.set('period', opts.period ?? 'monthly')
    if (opts.conversationId) params.set('conversationId', opts.conversationId)
    if (opts.newChat) params.set('newChat', '1')
    return apiRequest<{
      userId?: string
      context: PersonalAiContext
      providerStatus: AiProviderStatus
      conversations?: AiConversationSummary[]
      activeConversationId?: string | null
      messages?: AiChatMessageItem[]
      pendingActions?: Array<{
        id: string
        toolName: string
        summary: string
        affectedPreview?: string
      }>
    }>(`/api/ai-assistant?${params.toString()}`, { method: 'GET' })
  },
  ask(input: {
    question?: string
    period: AssistantPeriod
    conversationId?: string | null
    regenerate?: boolean
    summaryOnly?: boolean
    docTickets?: Record<string, string>
    folderTickets?: Record<string, string>
  }) {
    return apiRequest<AiQueryResponse>('/api/ai-assistant', {
      method: 'POST',
      body: input,
      timeoutMs: 65_000,
    })
  },
  confirmPendingAction(input: {
    confirmPendingActionId: string
    decision: 'confirm' | 'cancel'
    period?: AssistantPeriod
    conversationId?: string | null
  }) {
    return apiRequest<AiQueryResponse>('/api/ai-assistant', {
      method: 'POST',
      timeoutMs: 65_000,
      body: {
        confirmPendingActionId: input.confirmPendingActionId,
        decision: input.decision,
        period: input.period ?? 'monthly',
        conversationId: input.conversationId ?? undefined,
      },
    })
  },
  respondVaultPermission(input: {
    decision: 'allow' | 'deny'
    documentIds: string[]
    operation: string
    purpose: string
    scope: 'request' | 'conversation'
    originalQuestion?: string
    period?: AssistantPeriod
    conversationId?: string | null
  }) {
    return apiRequest<AiQueryResponse>('/api/ai-assistant', {
      method: 'POST',
      timeoutMs: 65_000,
      body: {
        period: input.period ?? 'monthly',
        conversationId: input.conversationId ?? undefined,
        vaultPermissionDecision: {
          decision: input.decision,
          documentIds: input.documentIds,
          operation: input.operation,
          purpose: input.purpose,
          scope: input.scope,
          originalQuestion: input.originalQuestion,
        },
      },
    })
  },
  renameConversation(input: { conversationId: string; title: string }) {
    return apiRequest<{
      renamed: boolean
      conversationId: string
      title: string
      conversations: AiConversationSummary[]
    }>('/api/ai-assistant', {
      method: 'PATCH',
      body: input,
    })
  },
  clearHistory(conversationId?: string) {
    const qs = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''
    return apiRequest<{
      cleared: boolean
      deletedConversationId?: string
      conversations?: AiConversationSummary[]
      messages: AiChatMessageItem[]
    }>(`/api/ai-assistant${qs}`, {
      method: 'DELETE',
    })
  },
}

export type MobileLearningModeId =
  | 'learn_from_scratch'
  | 'study_notes'
  | 'explain_concepts'
  | 'study_timetable'
  | 'memory_techniques'
  | 'practice_questions'
  | 'exam_prep'
  | 'find_weak_areas'
  | 'active_recall'
  | 'quick_revision'

export type MobileWordLimitOption = 300 | 500 | 1000 | 2000 | 'unlimited'

export interface MobileLearningSession {
  _id: string
  title: string
  mode: MobileLearningModeId
  topic: string
  subject: string
  difficulty: 'beginner' | 'intermediate' | 'advanced'
  studyGoal: string
  availableHoursPerDay: number | null
  examDate: string | null
  wordLimit: MobileWordLimitOption
  sourceLabel: string | null
  hasUploadedMaterial: boolean
  messageCount?: number
  messages?: Array<{
    role: 'user' | 'assistant'
    content: string
    wordCount: number
    truncated: boolean
    groundedInUpload: boolean
    createdAt: string
  }>
  quizState: {
    activeQuestion: {
      id: string
      question: string
      topicTag: string
      difficulty: 'beginner' | 'intermediate' | 'advanced'
    } | null
    questionsAsked: number
    correctCount: number
    weakTopics: Array<{ topic: string; misses: number }>
    strongTopics: string[]
  }
  lastActiveAt: string
}

export const aiLearningApi = {
  getOverview(sessionId?: string) {
    const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''
    return apiRequest<{
      wordLimitPreference: MobileWordLimitOption
      subjects: Array<{ _id: string; name: string; code: string }>
      sessions: MobileLearningSession[]
      activeSession: MobileLearningSession | null
      progress: {
        totalSessions: number
        totalQuestions: number
        totalCorrect: number
        accuracyPct: number | null
        weakTopics: Array<{ topic: string; misses: number }>
      }
    }>(`/api/ai-assistant/learning${qs}`, { method: 'GET' })
  },
  postJson(body: Record<string, unknown>) {
    return apiRequest<{
      ok?: boolean
      wordLimitPreference?: MobileWordLimitOption
      session?: MobileLearningSession
      evaluation?: { isCorrect: boolean; topicTag: string }
    }>('/api/ai-assistant/learning', {
      method: 'POST',
      body,
      timeoutMs: 65_000,
    })
  },
  postForm(formData: FormData) {
    return apiMultipartUpload<{ session: MobileLearningSession }>(
      '/api/ai-assistant/learning',
      formData,
    )
  },
  deleteSession(sessionId: string) {
    return apiRequest<{ ok: boolean }>(
      `/api/ai-assistant/learning?sessionId=${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
    )
  },
  integrate(body: {
    action: 'save_note' | 'create_task' | 'create_habit' | 'schedule_revision' | 'create_reminder'
    confirmed: boolean
    title: string
    content: string
    topic?: string
    subject?: string
    dueDate?: string
  }) {
    return apiRequest<{ ok: boolean; action: string; recordId: string; message: string }>(
      '/api/ai-assistant/learning/integrate',
      { method: 'POST', body },
    )
  },
}

// ── Admin Command Center (Admin-only) ─────────────────────────────────────────

export const commandCenterApi = {
  getAdminMe() {
    return adminApiRequest<{ admin: MobileAdminUser }>('/api/admin/auth/me', { method: 'GET' })
  },
  logoutAdmin() {
    return adminApiRequest<{ ok?: boolean }>('/api/admin/auth/logout', { method: 'POST', body: {} })
  },
  getOverview(audit = true) {
    return adminApiRequest<CommandCenterOverview>(
      `/api/admin/command-center/overview${audit ? '' : '?audit=0'}`,
      { method: 'GET' },
    )
  },
  listUsers(params?: { q?: string; status?: 'all' | 'active' | 'suspended' | 'deleted'; page?: number; limit?: number }) {
    const qs = new URLSearchParams()
    if (params?.q) qs.set('q', params.q)
    if (params?.status) qs.set('status', params.status)
    if (params?.page) qs.set('page', String(params.page))
    if (params?.limit) qs.set('limit', String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return adminApiRequest<{ users: AdminDirectoryUser[]; total: number; hasMore: boolean }>(
      `/api/admin/users${suffix}`,
      { method: 'GET' },
    )
  },
  actOnUser(userId: string, action: 'suspend' | 'activate' | 'delete' | 'restore', reason?: string) {
    return adminApiRequest<{ ok: boolean; user?: AdminDirectoryUser }>(`/api/admin/users/${userId}`, {
      method: 'POST',
      body: { action, ...(reason ? { reason } : {}) },
    })
  },
  listAdmins() {
    return adminApiRequest<{ admins: AdminOperatorItem[] }>('/api/admin/admins', { method: 'GET' })
  },
  updateAdmin(id: string, patch: { role?: AdminRole; isActive?: boolean }) {
    return adminApiRequest<{ ok: boolean }>(`/api/admin/admins/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  runOperation(input: {
    operation:
      | 'toggle_maintenance'
      | 'create_announcement'
      | 'trigger_job'
      | 'record_backup_check'
      | 'revoke_user_sessions'
    confirm: true
    adminPassword?: string
    maintenanceEnabled?: boolean
    announcement?: { title: string; body: string; type: 'info' | 'warning' | 'feature' }
    job?: 'notifications' | 'subscriptions'
    targetUserId?: string
  }) {
    return adminApiRequest<{ ok: boolean; result?: unknown; message?: string }>(
      '/api/admin/command-center/operations',
      { method: 'POST', body: input },
    )
  },
  listAcademicVerifications(params?: { status?: string; q?: string; page?: number; limit?: number }) {
    const qs = new URLSearchParams()
    if (params?.status) qs.set('status', params.status)
    if (params?.q) qs.set('q', params.q)
    if (params?.page) qs.set('page', String(params.page))
    if (params?.limit) qs.set('limit', String(params.limit))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return adminApiRequest<Record<string, unknown>>(`/api/admin/academic-verification${suffix}`, {
      method: 'GET',
    })
  },
  getAcademicVerificationReview(id: string) {
    return adminApiRequest<Record<string, unknown>>(
      `/api/admin/academic-verification/review/${encodeURIComponent(id)}`,
      { method: 'GET' },
    )
  },
  patchAcademicVerification(payload: Record<string, unknown>) {
    return adminApiRequest<Record<string, unknown>>('/api/admin/academic-verification', {
      method: 'PATCH',
      body: payload,
    })
  },
  downloadAcademicSignedDocument(signedPath: string) {
    return apiDownloadBase64(signedPath, undefined, true)
  },
}

// ── Tasks & Calendar ──────────────────────────────────────────────────────────

export const tasksApi = {
  list(params?: { completed?: boolean; date?: string }) {
    const qs = new URLSearchParams()
    if (params?.completed !== undefined) qs.set('completed', String(params.completed))
    if (params?.date) qs.set('date', params.date)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{ tasks: TaskRecord[] }>(`/api/tasks${suffix}`, { method: 'GET' })
  },
  create(input: {
    title: string
    description?: string
    priority?: TaskRecord['priority']
    dueDate?: string
    dueTime?: string
    projectId?: string
  }) {
    return apiRequest<{ task: TaskRecord }>('/api/tasks', { method: 'POST', body: input })
  },
  update(
    id: string,
    patch: Partial<{
      title: string
      description: string
      completed: boolean
      priority: TaskRecord['priority']
      dueDate: string | null
      dueTime: string
      recurring: TaskRecord['recurring']
    }>,
  ) {
    return apiRequest<{ task: TaskRecord }>(`/api/tasks/${id}`, { method: 'PATCH', body: patch })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/tasks/${id}`, { method: 'DELETE' })
  },
}

import type {
  HabitRecord,
  HabitLogRecord,
  RoutineRecord,
  RoutineLogRecord,
} from '../types'

export const habitsApi = {
  list() {
    return apiRequest<{ habits: HabitRecord[] }>('/api/habits', { method: 'GET' })
  },
  create(input: Record<string, unknown>) {
    return apiRequest<{ habit: HabitRecord }>('/api/habits', { method: 'POST', body: input })
  },
  update(id: string, patch: Record<string, unknown>) {
    return apiRequest<{ habit: HabitRecord }>(`/api/habits/${id}`, { method: 'PATCH', body: patch })
  },
  remove(id: string) {
    return apiRequest<{ message: string }>(`/api/habits/${id}`, { method: 'DELETE' })
  },
  listLogs(range = 90, tz?: string) {
    const qs = new URLSearchParams({ range: String(range) })
    if (tz) qs.set('tz', tz)
    return apiRequest<{ logs: HabitLogRecord[]; today?: string }>(`/api/habits/log?${qs.toString()}`, { method: 'GET' })
  },
  log(input: {
    habitId: string
    date?: string
    completed?: boolean
    status?: 'completed' | 'skipped'
    value?: number
    note?: string
    timezone?: string
  }) {
    return apiRequest<{ log?: HabitLogRecord; message?: string }>('/api/habits/log', {
      method: 'POST',
      body: input,
    })
  },
}

export const routinesApi = {
  list() {
    return apiRequest<{ routines: RoutineRecord[] }>('/api/routines', { method: 'GET' })
  },
  create(input: Record<string, unknown>) {
    return apiRequest<{ routine: RoutineRecord }>('/api/routines', { method: 'POST', body: input })
  },
  update(id: string, patch: Record<string, unknown>) {
    return apiRequest<{ routine: RoutineRecord }>(`/api/routines/${id}`, { method: 'PATCH', body: patch })
  },
  remove(id: string) {
    return apiRequest<{ message: string }>(`/api/routines/${id}`, { method: 'DELETE' })
  },
  listLogs(range = 30, tz?: string) {
    const qs = new URLSearchParams({ range: String(range) })
    if (tz) qs.set('tz', tz)
    return apiRequest<{ logs: RoutineLogRecord[]; today?: string }>(`/api/routines/log?${qs.toString()}`, { method: 'GET' })
  },
  log(input: {
    routineId: string
    date?: string
    activityId?: string
    status?: 'completed' | 'skipped' | 'missed' | 'pending'
    note?: string
    entries?: Array<{ activityId: string; status: 'completed' | 'skipped' | 'missed'; note?: string }>
    timezone?: string
  }) {
    return apiRequest<{ log: RoutineLogRecord }>('/api/routines/log', {
      method: 'POST',
      body: input,
    })
  },
}

export const calendarApi = {
  getTimeline(params: { from: string; to: string; tz?: string; q?: string; category?: string }) {
    const qs = new URLSearchParams({ from: params.from, to: params.to })
    if (params.tz) qs.set('tz', params.tz)
    if (params.q) qs.set('q', params.q)
    if (params.category && params.category !== 'all') qs.set('category', params.category)
    return apiRequest<{
      events: UnifiedMobileCalendarItem[]
      byDate: Record<string, UnifiedMobileCalendarItem[]>
      from: string
      to: string
      today?: string
      timezone?: string
      upcoming?: UnifiedMobileCalendarItem[]
      overdueTasks?: TaskRecord[]
      unscheduledTasks?: TaskRecord[]
    }>(`/api/calendar?${qs.toString()}`, { method: 'GET' })
  },
  createEvent(input: Record<string, unknown>) {
    return apiRequest<{ event: CalendarEventRecord }>('/api/calendar/events', {
      method: 'POST',
      body: input,
    })
  },
  updateEvent(id: string, patch: Record<string, unknown>) {
    return apiRequest<{ event: CalendarEventRecord }>(`/api/calendar/events/${id}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  deleteEvent(id: string, params?: { scope?: 'series' | 'occurrence'; occurrenceDate?: string }) {
    const qs = new URLSearchParams()
    if (params?.scope) qs.set('scope', params.scope)
    if (params?.occurrenceDate) qs.set('occurrenceDate', params.occurrenceDate)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{ message: string; deletedMode?: string }>(`/api/calendar/events/${id}${suffix}`, {
      method: 'DELETE',
    })
  },
}

export const academicApi = {
  getProfile() {
    return apiRequest<Record<string, unknown>>('/api/academic/profile', { method: 'GET' })
  },
  saveProfile(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/profile', { method: 'PUT', body: data })
  },
  patchProfile(action: string, data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/profile', {
      method: 'PATCH',
      body: { action, ...data },
    })
  },
  searchInstitutions(params?: { q?: string; state?: string; type?: string }) {
    const sp = new URLSearchParams()
    if (params?.q) sp.set('q', params.q)
    if (params?.state) sp.set('state', params.state)
    if (params?.type) sp.set('type', params.type)
    const qs = sp.toString() ? `?${sp.toString()}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/institutions${qs}`, { method: 'GET' })
  },
  createManualInstitution(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/institutions', { method: 'POST', body: data })
  },
  listImportBatches() {
    return apiRequest<Record<string, unknown>>('/api/academic/document-intelligence', { method: 'GET' })
  },
  approveImportBatch(batchId: string, idempotencyKey: string, confirmOverwrite = false) {
    return apiRequest<Record<string, unknown>>(`/api/academic/document-intelligence/${batchId}/approve`, {
      method: 'POST',
      body: { idempotencyKey, confirmOverwrite },
    })
  },
  understandAcademicSource(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/ai/understand', { method: 'POST', body: data })
  },
  proposeStudyPlan(horizon: 'daily' | 'weekly' | 'exam_prep') {
    return apiRequest<Record<string, unknown>>('/api/academic/ai/study-plan', {
      method: 'POST',
      body: { action: 'propose', horizon },
    })
  },
  getCareerGuidance(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/ai/career', { method: 'POST', body: data })
  },
  getOverview(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/overview${qs}`, { method: 'GET' })
  },
  createFoundation(entity: 'institution' | 'semester' | 'subject', data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/foundation', {
      method: 'POST',
      body: { entity, data },
    })
  },
  listAttendance(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/attendance${qs}`, { method: 'GET' })
  },
  listSubjectAttendance(subjectId: string, semesterId?: string) {
    const params = new URLSearchParams({ subjectId })
    if (semesterId) params.set('semesterId', semesterId)
    return apiRequest<{
      records: Array<Record<string, unknown>>
      summaries: Array<Record<string, unknown>>
      policy: { targetPercentage: number; countExcusedAsPresent: boolean }
    }>(`/api/academic/attendance?${params.toString()}`, { method: 'GET' })
  },
  recordAttendance(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/attendance', { method: 'POST', body: data })
  },
  updateAttendance(id: string, data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/attendance', {
      method: 'PATCH',
      body: { id, data },
    })
  },
  listAssignments(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/assignments${qs}`, { method: 'GET' })
  },
  createAssignment(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/assignments', { method: 'POST', body: data })
  },
  listExams(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/exams${qs}`, { method: 'GET' })
  },
  createExam(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/exams', { method: 'POST', body: data })
  },
  getGpa() {
    return apiRequest<Record<string, unknown>>('/api/academic/gpa', { method: 'GET' })
  },
  createGrade(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/gpa', { method: 'POST', body: data })
  },
  listStudy(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/academic/study${qs}`, { method: 'GET' })
  },
  logStudy(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/study', { method: 'POST', body: data })
  },
  listCareer() {
    return apiRequest<Record<string, unknown>>('/api/academic/career', { method: 'GET' })
  },
  createCareer(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/career', { method: 'POST', body: data })
  },
  listFlashcards() {
    return apiRequest<Record<string, unknown>>('/api/academic/flashcards', { method: 'GET' })
  },
  createDeck(data: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/academic/flashcards', { method: 'POST', body: data })
  },
  reviewCard(deckId: string, cardId: string, quality: number) {
    return apiRequest<Record<string, unknown>>('/api/academic/flashcards', {
      method: 'PATCH',
      body: { id: deckId, action: 'review', cardId, quality },
    })
  },
  listTimetable(semesterId?: string) {
    const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
    return apiRequest<{ entries: Array<Record<string, unknown>> }>(`/api/academic/timetable${qs}`, {
      method: 'GET',
    })
  },
  listAttendancePrompts() {
    return apiRequest<{
      date: string
      pendingPrompts: Array<Record<string, unknown>>
      todaysClasses: Array<Record<string, unknown>>
    }>('/api/academic/attendance/prompts', { method: 'GET' })
  },
  respondAttendancePrompt(
    promptId: string,
    action: 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave' | 'remind_later',
  ) {
    return apiRequest<Record<string, unknown>>('/api/academic/attendance/prompts', {
      method: 'POST',
      body: { promptId, action },
    })
  },
  listPlacementOpportunities() {
    return apiRequest<{ opportunities: Array<Record<string, unknown>> }>('/api/academic/placement', {
      method: 'GET',
    })
  },
  placementAction(opportunityId: string, action: 'save' | 'unsave' | 'apply' | 'withdraw' | 'track') {
    return apiRequest<Record<string, unknown>>('/api/academic/placement', {
      method: 'POST',
      body: { opportunityId, action },
    })
  },
  getVerificationHistory() {
    return apiRequest<{
      overview: Record<string, unknown>
      currentDocuments: Array<Record<string, unknown>>
      submissions: Array<Record<string, unknown>>
    }>('/api/academic/verification/history', { method: 'GET' })
  },
  uploadProfilePhoto(file: { uri: string; name: string; type: string }) {
    const form = new FormData()
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob)
    return apiMultipartUpload<Record<string, unknown>>('/api/academic/profile/photo', form)
  },
  uploadVerificationDocument(input: {
    file: { uri: string; name: string; type: string }
    docType: string
    label: string
    replaceDocId?: string
  }) {
    const form = new FormData()
    form.append('file', {
      uri: input.file.uri,
      name: input.file.name,
      type: input.file.type,
    } as unknown as Blob)
    form.append('docType', input.docType)
    form.append('label', input.label)
    if (input.replaceDocId) form.append('replaceDocId', input.replaceDocId)
    return apiMultipartUpload<Record<string, unknown>>('/api/academic/profile/documents', form)
  },
  submitVerification() {
    return apiRequest<Record<string, unknown>>('/api/academic/profile', {
      method: 'PATCH',
      body: { action: 'submit_verification' },
    })
  },
  downloadSignedDocument(signedPath: string) {
    return apiDownloadBase64(signedPath, undefined, false)
  },
}

export interface MobileLegalDoc {
  key: 'terms' | 'privacy' | 'cookies' | 'retention'
  title: string
  shortTitle: string
  version: string
  effectiveDate: string
  draftNotice: string
  summary: string
  sections: Array<{
    id: string
    heading: string
    paragraphs: string[]
    bullets?: string[]
  }>
}

export const legalApi = {
  getDocuments(key?: 'terms' | 'privacy' | 'cookies' | 'retention') {
    const qs = key ? `?key=${encodeURIComponent(key)}` : ''
    return apiRequest<{
      versions?: Record<string, string>
      documents?: MobileLegalDoc[]
      document?: MobileLegalDoc
      versionHistory?: Array<{
        docKey: string
        version: string
        effectiveDate: string
        requiresReacceptance: boolean
        changeSummary: string
      }>
    }>(`/api/legal/documents${qs}`, {
      method: 'GET',
      skipAuthVerificationOn401: true,
    })
  },
  getConsent() {
    return apiRequest<{
      currentTermsVersion: string
      currentPrivacyVersion: string
      acceptedTermsVersion: string | null
      acceptedPrivacyVersion: string | null
      latestConsentAt: string | null
      latestConsentId: string | null
      needsReacceptance: boolean
      consentHistory: Array<{
        consentRecordId: string
        termsVersion: string
        privacyVersion: string
        acceptedAt: string
        consentStatus: string
        signupSource: string
        eventType: string
      }>
    }>('/api/legal/consent', { method: 'GET' })
  },
  acceptConsent() {
    return apiRequest<{ ok: boolean; consentRecordId: string; needsReacceptance: boolean }>(
      '/api/legal/consent',
      {
        method: 'POST',
        body: { acceptLegal: true, signupSource: 'android' },
      },
    )
  },
  getAdminConsent() {
    return adminApiRequest<{
      currentTermsVersion: string
      currentPrivacyVersion: string
      acceptedTermsVersion: string | null
      acceptedPrivacyVersion: string | null
      latestConsentAt: string | null
      latestConsentId: string | null
      needsReacceptance: boolean
    }>('/api/admin/legal/consent', { method: 'GET' })
  },
  acceptAdminConsent() {
    return adminApiRequest<{ ok: boolean; consentRecordId: string; needsReacceptance: boolean }>(
      '/api/admin/legal/consent',
      {
        method: 'POST',
        body: { acceptLegal: true, signupSource: 'android' },
      },
    )
  },
}

// ── Projects, Invitations & Drafts ────────────────────────────────────────────

export interface ProjectRecord {
  _id: string
  title: string
  description?: string
  status: 'active' | 'completed' | 'archived'
  color?: string
  deadline?: string | null
  taskCount?: number
  completedTaskCount?: number
  createdAt?: string
  updatedAt?: string
}

export const projectsApi = {
  list(params?: { status?: string }) {
    const qs = params?.status ? `?status=${encodeURIComponent(params.status)}` : ''
    return apiRequest<{ projects: ProjectRecord[] }>(`/api/projects${qs}`, { method: 'GET' })
  },
  get(id: string) {
    return apiRequest<{ project: ProjectRecord; tasks?: unknown[]; members?: unknown[] }>(
      `/api/projects/${encodeURIComponent(id)}`,
      { method: 'GET' },
    )
  },
  create(input: { title: string; description?: string; color?: string; deadline?: string }) {
    return apiRequest<{ project: ProjectRecord }>('/api/projects', { method: 'POST', body: input })
  },
  update(id: string, patch: Partial<ProjectRecord>) {
    return apiRequest<{ project: ProjectRecord }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  listMessages(id: string) {
    return apiRequest<{ messages: Array<{ _id: string; senderName?: string; content: string; createdAt: string }> }>(
      `/api/projects/${encodeURIComponent(id)}/messages`,
      { method: 'GET' },
    )
  },
  sendMessage(id: string, content: string) {
    return apiRequest<{ message: { _id: string; content: string; createdAt: string } }>(
      `/api/projects/${encodeURIComponent(id)}/messages`,
      { method: 'POST', body: { content } },
    )
  },
  inviteMember(id: string, identifier: string, role: 'editor' | 'viewer' = 'editor') {
    return apiRequest<{ invitation?: unknown; message?: string }>(
      `/api/projects/${encodeURIComponent(id)}/invitations`,
      { method: 'POST', body: { identifier, role } },
    )
  },
}

export interface InvitationRecord {
  _id: string
  projectId: string
  projectTitle?: string
  inviterName?: string
  inviterPublicId?: string
  role?: string
  status: 'pending' | 'accepted' | 'declined' | 'expired'
  createdAt?: string
  expiresAt?: string
}

export const invitationsApi = {
  list() {
    return apiRequest<{ invitations: InvitationRecord[] }>('/api/invitations', { method: 'GET' })
  },
  respond(invitationId: string, action: 'accept' | 'decline') {
    return apiRequest<{ message?: string; status?: string }>('/api/invitations/respond', {
      method: 'POST',
      body: { invitationId, action },
    })
  },
}

export interface DraftRecord {
  _id: string
  type: 'note' | 'task' | 'expense' | 'money' | string
  title?: string
  data: Record<string, unknown>
  updatedAt?: string
  createdAt?: string
}

export const draftsApi = {
  list(type?: string) {
    const qs = type ? `?type=${encodeURIComponent(type)}` : ''
    return apiRequest<{ drafts: DraftRecord[]; total?: number }>(`/api/drafts${qs}`, { method: 'GET' })
  },
  create(input: { type: string; title?: string; data: Record<string, unknown> }) {
    return apiRequest<{ draft: DraftRecord }>('/api/drafts', { method: 'POST', body: input })
  },
  finalize(id: string) {
    return apiRequest<{ ok?: boolean; createdId?: string }>(`/api/drafts/${encodeURIComponent(id)}/finalize`, {
      method: 'POST',
      body: {},
    })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}

export const weeklyPlanningApi = {
  get() {
    return apiRequest<Record<string, unknown>>('/api/weekly-planning', { method: 'GET' })
  },
  save(payload: Record<string, unknown>) {
    return apiRequest<Record<string, unknown>>('/api/weekly-planning', { method: 'POST', body: payload })
  },
}

export const dailyIntelligenceApi = {
  get(type: 'morning' | 'evening' = 'morning') {
    return apiRequest<Record<string, unknown>>(`/api/daily-intelligence?type=${type}`, { method: 'GET' })
  },
  regenerate(type: 'morning' | 'evening' = 'morning') {
    return apiRequest<Record<string, unknown>>('/api/daily-intelligence', {
      method: 'POST',
      body: { type },
    })
  },
}

// ── Subscriptions, Savings, People, Financial Review & Goals ──────────────────

export interface SubscriptionRecord {
  _id: string
  name: string
  amount: number
  currency?: string
  billingCycle: 'monthly' | 'yearly' | 'weekly' | 'quarterly' | string
  nextBillingDate: string
  category?: string
  status: 'active' | 'paused' | 'cancelled'
  autoRenew?: boolean
}

export const subscriptionsApi = {
  list() {
    return apiRequest<{ subscriptions: SubscriptionRecord[]; monthlyTotal?: number; yearlyTotal?: number }>(
      '/api/subscriptions',
      { method: 'GET' },
    )
  },
  create(input: {
    name: string
    amount: number
    billingCycle: string
    nextBillingDate: string
    category?: string
  }) {
    return apiRequest<{ subscription: SubscriptionRecord }>('/api/subscriptions', { method: 'POST', body: input })
  },
  update(id: string, patch: Partial<SubscriptionRecord>) {
    return apiRequest<{ subscription: SubscriptionRecord }>(`/api/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}

export interface SavingsGoalRecord {
  _id: string
  title: string
  targetAmount: number
  currentAmount: number
  deadline?: string | null
  category?: string
  color?: string
}

export const savingsApi = {
  list() {
    return apiRequest<{ goals: SavingsGoalRecord[]; totalSavedMinor?: number }>('/api/savings-goals', {
      method: 'GET',
    })
  },
  create(input: { title: string; targetAmount: number; deadline?: string; category?: string }) {
    return apiRequest<{ goal: SavingsGoalRecord }>('/api/savings-goals', { method: 'POST', body: input })
  },
  contribute(id: string, input: { amount: number; note?: string; date?: string }) {
    return apiRequest<{ goal?: SavingsGoalRecord; contribution?: unknown }>(
      `/api/savings-goals/${encodeURIComponent(id)}/contributions`,
      { method: 'POST', body: input },
    )
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/savings-goals/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}

export interface PersonRecord {
  _id: string
  name: string
  email?: string
  phone?: string
  publicId?: string
  balance?: number
  notes?: string
}

export const peopleApi = {
  list() {
    return apiRequest<{ people: PersonRecord[]; summary?: Record<string, unknown> }>('/api/people', {
      method: 'GET',
    })
  },
  create(input: { name: string; email?: string; phone?: string; notes?: string }) {
    return apiRequest<{ person: PersonRecord }>('/api/people', { method: 'POST', body: input })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/people/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
  listMoneyRecords() {
    return apiRequest<{ records: Array<Record<string, unknown>>; summary?: Record<string, unknown> }>(
      '/api/money-records',
      { method: 'GET' },
    )
  },
  createMoneyRecord(input: {
    title: string
    personName: string
    personEmail?: string
    direction: 'lent' | 'borrowed'
    amount: number
    dueDate?: string
    notes?: string
  }) {
    return apiRequest<{ record: Record<string, unknown> }>('/api/money-records', {
      method: 'POST',
      body: input,
    })
  },
  sendMoneyRecordEmail(id: string, recipientEmail: string) {
    return apiRequest<{ sent: boolean; message?: string }>(
      `/api/money-records/${encodeURIComponent(id)}/send-email`,
      { method: 'POST', body: { recipientEmail } },
    )
  },
  listGroupBills() {
    return apiRequest<{ bills: Array<Record<string, unknown>> }>('/api/group-bills', { method: 'GET' })
  },
}

export const financialReviewApi = {
  get(month?: string) {
    const qs = month ? `?month=${encodeURIComponent(month)}` : ''
    return apiRequest<Record<string, unknown>>(`/api/financial-review${qs}`, { method: 'GET' })
  },
}

export const goalsApi = {
  list() {
    return apiRequest<{ goals: Array<Record<string, unknown>> }>('/api/goals', { method: 'GET' })
  },
  create(input: { title: string; description?: string; targetDate?: string; category?: string }) {
    return apiRequest<{ goal: Record<string, unknown> }>('/api/goals', { method: 'POST', body: input })
  },
  update(id: string, patch: Record<string, unknown>) {
    return apiRequest<{ goal: Record<string, unknown> }>(`/api/goals/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/goals/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },
}

export interface MobileAppUpdateCheckResponse {
  platform: 'windows' | 'android'
  deviceId: string
  installedVersion: string
  buildNumber: number
  lastCheckedAt: string
  updateAvailable: boolean
  shouldShowPopup: boolean
  mandatory: boolean
  mandatoryReason: string | null
  latestRelease: {
    version: string
    buildNumber: number
    title: string
    releaseNotes: string[]
    releaseDate: string
    downloadUrl: string
    minimumSupportedVersion: string
    mandatory: boolean
  } | null
}

export const appUpdatesApi = {
  check(input: {
    platform: 'android' | 'windows'
    installedVersion: string
    buildNumber: number
    deviceId: string
    manual?: boolean
  }) {
    return apiRequest<MobileAppUpdateCheckResponse>('/api/app-updates/check', {
      method: 'POST',
      body: input,
    })
  },
  action(input: {
    platform: 'android' | 'windows'
    deviceId: string
    action:
      | 'dismiss'
      | 'notification_delivered'
      | 'notification_opened'
      | 'download_started'
      | 'download_succeeded'
      | 'download_failed'
      | 'install_started'
      | 'install_succeeded'
      | 'install_failed'
    version: string
    error?: string
  }) {
    return apiRequest<{ ok: boolean }>('/api/app-updates/action', {
      method: 'POST',
      body: input,
    })
  },
}

// ── Part-Time Work & Earnings ────────────────────────────────────────────────

export type MobileWorkPaymentType = 'hourly' | 'daily'

export interface MobileWorkJobProfile {
  _id: string
  companyName: string
  jobTitle: string
  paymentType: MobileWorkPaymentType
  rateMinor: number
  rate: number
  currency: string
  isActive: boolean
}

export interface MobileWorkDailyLog {
  _id: string
  jobProfileId: string
  workDate: string
  paymentType: MobileWorkPaymentType
  quantity: number
  appliedRateMinor: number
  finalEarningsMinor: number
  currency: string
  notes?: string
}

export interface MobileWorkPaymentAllocation {
  shiftId: string
  workDate: string
  allocatedMinor: number
}

export interface MobileWorkPayment {
  _id: string
  jobProfileId: string
  employerName: string
  receivedAmountMinor: number
  paymentDate: string
  paymentMethod?: string
  nextPaymentDate?: string | null
  currency: string
  notes?: string
  allocations?: MobileWorkPaymentAllocation[]
}

export interface MobileDailyLedgerRow {
  shiftId: string
  workDate: string
  jobProfileId: string
  jobTitle: string
  companyName: string
  paymentType: MobileWorkPaymentType
  quantity: number
  rateMinor: number
  earnedMinor: number
  paidMinor: number
  remainingMinor: number
  status: 'paid' | 'partially_paid' | 'unpaid'
}

export interface MobileWorkJobBalance {
  jobProfileId: string
  jobTitle: string
  companyName: string
  paymentType: MobileWorkPaymentType
  rateMinor: number
  currency: string
  earnedMinor: number
  receivedMinor: number
  pendingMinor: number
}

export interface MobileWorkDashboardResponse {
  timezone: string
  todayYmd: string
  currency: string
  jobs: MobileWorkJobProfile[]
  logs: MobileWorkDailyLog[]
  payments: MobileWorkPayment[]
  dashboard: {
    monthPrefix?: string
    weekEarningsMinor?: number
    monthEarningsMinor: number
    monthReceivedMinor: number
    monthPendingMinor: number
    monthWorkDays: number
    completedShiftsCount?: number
    totalEarningsMinor: number
    receivedMinor: number
    pendingMinor: number
    jobBalances: MobileWorkJobBalance[]
  }
  ledger?: MobileDailyLedgerRow[]
  paymentOverview?: {
    totalEarnedMinor: number
    totalPaidMinor: number
    remainingMinor: number
    nextPaymentDate: string | null
  }
}

export const workApi = {
  getDashboard() {
    return apiRequest<MobileWorkDashboardResponse>('/api/work/shifts')
  },
  createJob(input: {
    jobTitle: string
    companyName: string
    paymentType: MobileWorkPaymentType
    rate: number
    currency?: string
  }) {
    return apiRequest<{ job: MobileWorkJobProfile }>('/api/work/jobs', {
      method: 'POST',
      body: input,
    })
  },
  updateJob(input: {
    id: string
    jobTitle?: string
    companyName?: string
    paymentType?: MobileWorkPaymentType
    rate?: number
  }) {
    return apiRequest<{ job: MobileWorkJobProfile }>('/api/work/jobs', {
      method: 'PATCH',
      body: input,
    })
  },
  deleteJob(id: string) {
    return apiRequest<{ ok: boolean }>(`/api/work/jobs?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },
  createLog(input: {
    jobProfileId: string
    workDate: string
    quantity?: number
    startTime?: string
    endTime?: string
    breakMinutes?: number
    notes?: string
  }) {
    return apiRequest<{ log: MobileWorkDailyLog }>('/api/work/shifts', {
      method: 'POST',
      body: input,
    })
  },
  deleteLog(id: string) {
    return apiRequest<{ ok: boolean }>(`/api/work/shifts?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },
  createPayment(input: {
    jobProfileId: string
    shiftIds?: string[]
    paymentDate: string
    receivedAmount?: number
    markAllPaid?: boolean
    paymentMethod?: string
    nextPaymentDate?: string | null
    notes?: string
  }) {
    return apiRequest<{ payment: MobileWorkPayment }>('/api/work/payments', {
      method: 'POST',
      body: input,
    })
  },
  deletePayment(id: string) {
    return apiRequest<{ ok: boolean }>(`/api/work/payments?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
  },
}

export const entertainmentApi = {
  getExperience() {
    return apiRequest<{ lastExperience: 'personal' | 'entertainment' | 'playflow' }>('/api/experience')
  },
  setExperience(experience: 'personal' | 'entertainment' | 'playflow') {
    return apiRequest<{ ok: boolean; experience: 'personal' | 'entertainment' | 'playflow'; redirectTo?: string }>('/api/experience', {
      method: 'PATCH',
      body: { experience },
    })
  },
  getCatalog(q?: string, genre?: string) {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (genre && genre !== 'All') params.set('genre', genre)
    const qs = params.toString()
    return apiRequest<{
      items: Array<{
        id: string
        title: string
        tagline: string
        overview: string
        genres: string[]
        releaseYear: number
        durationMinutes: number
        rating: number
        streamUrl: string
      }>
      genres: string[]
    }>(`/api/entertainment/catalog${qs ? `?${qs}` : ''}`)
  },
  getWatchlist() {
    return apiRequest<{
      items: Array<{
        _id: string
        movieId: string
        title: string
        status: 'want_to_watch' | 'watching' | 'watched'
        rating: number
      }>
    }>('/api/entertainment/watchlist')
  },
  addToWatchlist(movieId: string) {
    return apiRequest<{ item: unknown }>('/api/entertainment/watchlist', {
      method: 'POST',
      body: { movieId },
    })
  },
  removeFromWatchlist(movieId: string) {
    return apiRequest<{ ok: boolean }>(`/api/entertainment/watchlist/${encodeURIComponent(movieId)}`, {
      method: 'DELETE',
    })
  },
  getRooms() {
    return apiRequest<{
      rooms: Array<{
        _id: string
        roomCode: string
        name: string
        movieTitle: string
        privacy: string
        participants: Array<{ userId: string; name: string }>
      }>
    }>('/api/entertainment/rooms')
  },
  createRoom(input: { name: string; movieId: string; privacy?: 'friends' | 'invite_only' | 'public' }) {
    return apiRequest<{ room: { _id: string; roomCode: string; name: string } }>('/api/entertainment/rooms', {
      method: 'POST',
      body: input,
    })
  },
  joinRoom(roomCode: string) {
    return apiRequest<{ room: { _id: string; roomCode: string; name: string } }>('/api/entertainment/rooms/join', {
      method: 'POST',
      body: { roomCode },
    })
  },
  getFriends() {
    return apiRequest<{
      friends: Array<{ friendshipId: string; userId: string; name: string; publicId: string }>
      incoming: Array<{ friendshipId: string; userId: string; name: string; publicId: string }>
    }>('/api/entertainment/friends')
  },
  getInvitations() {
    return apiRequest<{
      invitations: Array<{ _id: string; roomId: string; roomCode: string; roomName: string; inviterName: string }>
    }>('/api/entertainment/invitations')
  },
}
