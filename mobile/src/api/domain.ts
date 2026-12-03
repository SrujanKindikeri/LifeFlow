import { apiRequest } from './client'
import type {
  ActivityRecord,
  BudgetSummary,
  DashboardPayload,
  ExpenseCategory,
  MobileUser,
  NoteRecord,
  NotificationItem,
  NotificationLogEntry,
  PaymentMethod,
  TransactionRecord,
} from '../types'

// ── Auth & Account Lifecycle ──────────────────────────────────────────────────

export interface LoginResponse {
  message?: string
  twoFactorRequired?: boolean
  twoFactorMethod?: 'totp' | 'email_otp'
  maskedEmail?: string
  sessionToken?: string
  user?: { name: string; email: string }
}

export const authApi = {
  login(email: string, password: string) {
    return apiRequest<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthVerificationOn401: true,
    })
  },
  signup(input: { name: string; email: string; password: string; confirmPassword: string }) {
    return apiRequest<{ message: string; email?: string }>('/api/auth/signup', {
      method: 'POST',
      body: input,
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
  resetPassword(input: { token: string; password: string; confirmPassword: string }) {
    return apiRequest<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: input,
      skipAuthVerificationOn401: true,
    })
  },
  verifyTotp2fa(code: string, isRecovery = false) {
    return apiRequest<{ message: string; user: { name: string; email: string }; sessionToken?: string }>(
      '/api/auth/verify-2fa',
      {
        method: 'POST',
        body: { code, isRecovery },
        usePendingToken: true,
        skipAuthVerificationOn401: true,
      },
    )
  },
  verifyEmailOtp2fa(otp: string) {
    return apiRequest<{ message: string; user: { name: string; email: string }; sessionToken?: string }>(
      '/api/auth/2fa/email/login-verify',
      {
        method: 'POST',
        body: { otp },
        usePendingToken: true,
        skipAuthVerificationOn401: true,
      },
    )
  },
  resendEmail2faOtp() {
    return apiRequest<{ message: string }>('/api/auth/2fa/email/resend', {
      method: 'POST',
      body: { purpose: '2fa_login' },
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
  logout() {
    return apiRequest<{ message?: string }>('/api/auth/logout', {
      method: 'POST',
      body: {},
      skipAuthVerificationOn401: true,
    })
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
  listBudgets(month: string) {
    return apiRequest<{ budgets: BudgetSummary[]; month: string }>(`/api/budgets?month=${month}`, {
      method: 'GET',
    })
  },
  saveBudget(input: { category: ExpenseCategory; amount: number; currency?: string; month?: string }) {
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
  list(params?: { archived?: boolean; all?: boolean }) {
    const qs = new URLSearchParams()
    if (params?.all) qs.set('all', 'true')
    else if (params?.archived) qs.set('archived', 'true')
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return apiRequest<{ notes: NoteRecord[] }>(`/api/notes${suffix}`, { method: 'GET' })
  },
  create(input: { title: string; content: string; tags?: string[]; pinned?: boolean }) {
    return apiRequest<{ note: NoteRecord }>('/api/notes', { method: 'POST', body: input })
  },
  update(
    id: string,
    patch: Partial<{ title: string; content: string; tags: string[]; pinned: boolean; archived: boolean }>,
  ) {
    return apiRequest<{ note: NoteRecord }>(`/api/notes/${id}`, { method: 'PATCH', body: patch })
  },
  remove(id: string) {
    return apiRequest<{ message?: string }>(`/api/notes/${id}`, { method: 'DELETE' })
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
  sendHeartbeat(module: 'notes' | 'tasks' | 'habits' | 'projects' | 'expenses' | 'subscriptions', sessionId: string) {
    return apiRequest<void>('/api/module-heartbeat', {
      method: 'POST',
      body: { module, sessionId, userActive: true },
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
  history(page = 1, limit = 25) {
    return apiRequest<{ history?: NotificationLogEntry[]; logs?: NotificationLogEntry[]; total: number }>(
      `/api/notifications/history?page=${page}&limit=${limit}`,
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
}

// ── Profile, Security & 2FA Settings ──────────────────────────────────────────

export const profileApi = {
  updateProfile(input: { name: string; currency: string; timezone: string; upiId?: string | null }) {
    return apiRequest<{ user: MobileUser }>('/api/auth/me', { method: 'PATCH', body: input })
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
