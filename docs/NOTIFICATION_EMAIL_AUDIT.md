# LifeFlow — Complete Notification & Email Summary Audit

**Audit Date:** 2026-12-03  
**Scope:** Web (`app/`, `components/`, `public/sw.js`), Windows Electron Desktop (`desktop/`), Android Native (`mobile/`), Backend Scheduler & Worker (`lib/notificationScheduler.ts`, `scripts/notification-worker.mjs`), Email & Push Delivery (`lib/notifications/`, `lib/pushSender.ts`), Offline Sync Outbox (`lib/db/offline.ts`, `desktop/src/sqliteStore.ts`, `mobile/src/db/sqlite.ts`), and Docker Compose Deployment (`docker-compose.yml`).

---

## 1. Existing Features Discovered

### 1.1 Models & Outbox Collections
- **`Notification`** (`models/Notification.ts`): Stores in-app notifications scoped to `userId` and `lifeFlowId` (`habit`, `task`, `expense`, `general`, `reminder`, `support`, `project`), with read/unread tracking (`read`).
- **`NotificationLog`** (`models/NotificationLog.ts`): Server-side deduplication and status log keyed by deterministic unique `key` (`<userId>:<type>:<forDate>[:<discriminator>]`), lifecycle `status` (`pending | processing | sent_to_smtp | failed | skipped`), `scheduledAt`, `sentAt`, `emailSubject`, plain-text `emailBodySnapshot`, `skipReason`, `errorMessage`, and 30-day TTL (`createdAt`).
- **`PushSubscription`** (`models/PushSubscription.ts`): Stores Web Push (`provider: 'web'`) endpoints + VAPID keys (`p256dh`, `auth`) AND Expo Android tokens (`provider: 'expo'`, `expoPushToken`, `endpoint: expo://<token>`).
- **`DailyBriefing`** (`models/DailyBriefing.ts`): Stores generated Daily Intelligence briefings (`morning | evening`) per `userId + forDate + type`.
- **Client Offline Outboxes**:
  - Web IndexedDB Dexie `notificationOutbox` (`lib/db/offline.ts`, flushed via `POST /api/sync/notifications`).
  - Desktop Electron SQLite `notification_outbox` (`desktop/src/sqliteStore.ts` + `desktop/src/syncWorker.ts`).
  - Android SQLite `notifications` cache + `pending_mutations` (`mobile/src/db/sqlite.ts`).

### 1.2 Scheduler, Worker & Email Services
- **Notification Scheduler** (`lib/notificationScheduler.ts`): Timezone-aware UTC scheduling with support for Morning Brief (07:00), Task Due-Soon (30 min before), Incomplete Tasks (19:00), Tomorrow Preview (22:00), Daily Summary (23:55), Weekly Summary (Sunday 22:00), Habit Reminder (09:30), Spending Alerts (80% & 100% budget thresholds), Group Bill Owner Reminder (10:00), Note Reminders, Project Deadlines (24h prior at 09:00), Subscription Renewals (3d prior at 10:00), Daily Intelligence Morning/Evening (`briefingEngine.ts`).
- **Docker Worker** (`scripts/notification-worker.mjs` + `docker-compose.yml`): Standalone Node 22 worker container waiting for `/api/health`, polling `POST /api/jobs/process-notifications-precise` every 5 seconds with Bearer `SCHEDULER_SECRET`/`CRON_SECRET`.
- **Email Service & Templates**: `lib/notifications/index.ts`, `smtp.provider.ts` (Nodemailer 7.0.6), `resend.provider.ts`, `sendgrid.provider.ts`, `lib/auth/email-templates.ts`, `lib/dailyIntelligence/emailTemplates.ts`, `lib/moneyNotifications.ts`, `lib/support/email.ts`.

---

## 2. Broken Implementations & Critical Bugs Found

1. **Android Expo Push Broken in `lib/pushSender.ts`**
   - `app/api/push-subscription/route.ts` persists Android Expo tokens with `provider: 'expo'`, `endpoint: 'expo://ExponentPushToken[...]'`, and placeholder `keys: { p256dh: 'expo', auth: 'expo' }`.
   - `lib/pushSender.ts` (`sendPushToUser`) queries `PushSubscription.find({ userId })` and passes **all** records—including `provider: 'expo'` rows—to `web-push.sendNotification(...)`, failing on Expo tokens and never calling Expo's Push API (`https://exp.push.io/api/v2/push/send`).
   - Mobile client `mobile/src/providers/AppProviders.tsx` lacks push token refresh listener (`addPushTokenListener`), notification tap deep-link navigation (`addNotificationResponseReceivedListener`), and token unregistration on `signOut`.

2. **Midnight Timezone Hour Bug (`hour12: false` -> `24`) in `localHour()` (`lib/notificationScheduler.ts` & `lib/dailyIntelligence/overdueDetector.ts`)**
   - `Intl.DateTimeFormat('en-US', { hour: 'numeric', hour12: false })` emits `"24"` at midnight (`00:00–00:59`) in Node V8/ICU instead of `"0"`.
   - `isQuietHour(24)` (`hr >= 0 && hr < 7`) evaluates to **`false`**, causing quiet hours (00:00–07:00) to fail specifically during the `00:00–00:59` midnight hour!

3. **Retry Hammering, Lost Failure History & Broken Admin Retry (`lib/notificationScheduler.ts` + `NotificationLog`)**
   - `checkAndRecord()` (lines 481–486) handles `existing.status === 'failed'` by calling `NotificationLog.deleteOne({ key })` immediately on every 5-second worker poll cycle with zero exponential backoff, zero `attempts` counter, and zero `dead_letter` limit.
   - `NotificationLog.updateOne({ userId, type: 'SPENDING_ALERT', forDate: month }, ...)` (line 1773), `DAILY_SUMMARY` (line 1362), and `WEEKLY_SUMMARY` (line 1505) query by `{ userId, type, forDate }` **without `{ key }`** — when a user crosses multiple category budgets (`food:80`, `transport:80`) in the same month, updates mutate the wrong record.
   - `app/api/admin/notifications/route.ts` `POST { action: 'retry' }` resets a failed log entry to `status: 'pending'`, yet `checkAndRecord()` skips any entry whose status is `'pending'`, so admin-retried jobs are never picked up unless a pending-outbox processor claims due/retried entries!
   - Crashed workers leave entries stuck in `status: 'processing'` forever (detected by `notifications-health`, never recovered automatically by the worker).

4. **Missing Monthly Email Summary & Incomplete Financial Overview**
   - No `monthlySummary` preference field exists on `User.emailNotifications` or `User.notificationPreferences`, and no `MONTHLY_SUMMARY` processor, key type, or HTML/plain-text email template exists.
   - `processDailySummary()` (`DAILY_SUMMARY`) and `processWeeklySummary()` (`WEEKLY_SUMMARY`) ignore upcoming payments (Money Tracking / Group Bills / Subscriptions due), monthly/daily transaction totals, and savings goals progress.
   - `processWeeklySummary()`, `processMorningBrief()`, and `processDailyIntelligence*()` do **not** call `sendPushToUser`.

5. **SMTP Provider Missing Timeouts & Email Validation (`lib/notifications/smtp.provider.ts`)**
   - `nodemailer.createTransport(...)` omits `connectionTimeout`, `greetingTimeout`, `socketTimeout`, email address validation, and structured error classification (`transient` vs `permanent`).
   - `app/api/admin/notifications-health/route.ts` duplicates `nodemailer.createTransport(...)` logic instead of reusing `lib/notifications/smtp.provider.ts`.

6. **Windows Electron Desktop Has No Native OS Push/Alert Delivery**
   - `PushRegistrar.tsx` explicitly unregisters `/sw.js` inside `LifeFlowDesktop`, which is intentional for Electron, but nothing in `desktop/src/` or the web bridge delivers Windows OS toast notifications (`new Notification(...)` / Electron `Notification`) when new unread notifications arrive via polling.
   - Offline `desktop/src/localBridge.ts` GET `/api/notifications` returns `{ notifications: [], unreadCount: 0 }` instead of cached offline notifications, and doesn't persist notification preferences seamlessly if offline settings change.

7. **Security, Unsubscribe & Preference Policy Gaps**
   - **No unauthenticated/signed one-click unsubscribe endpoint** (`/api/notifications/unsubscribe`); email footers only link to `/app/profile`.
   - **No user-configurable Quiet Hours, Monthly Summary, Summary Delivery Time, or Per-Channel Controls** (In-app, Browser Push, Desktop, Android Push, Email) in `User` schema, `/api/auth/me`, Profile UI, or Mobile Settings UI.
   - **No Security / Login / Password-Change Alerts**: `changePassword` (`app/api/auth/me/route.ts`) sends zero security notification/email; unusual login/2FA actions do not generate mandatory security alerts exempt from general notification opt-outs.
   - **No Savings Goal Milestone/Target Alerts** in scheduler or `app/api/savings-goals/`.

8. **Docker Worker Coverage**
   - `scripts/notification-worker.mjs` only invokes `/api/jobs/process-notifications-precise`; `/api/jobs/process-subscriptions` is not triggered periodically by the worker unless an external host cron is configured separately.
   - `notification-worker` lacks a Docker `healthcheck` directive in `docker-compose.yml` for `docker compose ps` health reporting.

9. **Honest Status Reporting & UI Filtering**
   - `NotificationHistorySection.tsx` labels `sent_to_smtp` as `"Email sent"` instead of clarifying `"Accepted by SMTP"` (SMTP acceptance != guaranteed recipient inbox open/read).
   - `NotificationsClient.tsx` tab filter excludes `reminder`, `project`, `support`, and `security` notifications from category tabs.
   - `useUnreadCount` relies solely on visible-tab 60s polling without listening to local `lifeflow:notifications-updated` events when users mark items read/deleted in `NotificationsClient`.

---

## 3. Feature Gap Matrix Across Platforms

| Capability | Web | Windows Desktop | Android Native | Target Fix |
|---|---|---|---|---|
| In-App Notification Feed & Unread Badge | Partial (missing tabs/instant sync) | Partial (no offline cache) | Implemented | Add missing tabs, instant event refresh, desktop SQLite cache |
| Browser Push (VAPID) | Working (`sw.js` + `/api/push-subscription`) | N/A (`sw.js` disabled) | N/A | Keep permission user-initiated, harden click URLs |
| Windows Desktop OS Notifications | N/A | Broken (no OS notification trigger) | N/A | Trigger native OS `Notification` / Electron toast on new arrivals |
| Android Push (Expo/FCM) | N/A | N/A | Incomplete (`pushSender.ts` fails on `expo://`, no tap/refresh/logout cleanup) | Add Expo Push HTTPS delivery in `pushSender.ts` + mobile listeners & sign-out unregister |
| Daily Summary Email | Partial (no financial totals/upcoming bills) | Shared backend | Shared backend | Enrich with spending total, upcoming bills/subscriptions, goals, unsubscribe |
| Weekly Summary Email | Partial (no push, key update bug) | Shared backend | Shared backend | Fix `{ key }` updates, add push, enrich financial summary |
| Monthly Summary Email | **Missing** | **Missing** | **Missing** | Add `MONTHLY_SUMMARY` scheduler, template, push & prefs |
| Upcoming Payments / Savings / Security Alerts | Partial (`GROUP_BILL` + `SUBSCRIPTION` only; missing Savings & Security) | Shared backend | Shared backend | Add Savings Goal + Security Policy notifications |
| Durable Retry / Backoff / Dead-Letter Outbox | Broken (deletes `failed` every 5s) | Local SQLite outbox OK | Local SQLite outbox OK | Add `attempts`, `nextRetryAt`, `dead_letter`, stuck `processing` recovery, worker lease |
