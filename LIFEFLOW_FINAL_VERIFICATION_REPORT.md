# LIFEFLOW — FINAL END-TO-END VERIFICATION, BUG HUNT & PRODUCTION READINESS AUDIT REPORT

**Date:** 2026-12-02  
**Target Workspace:** `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main`  
**Stack Verified:** Next.js `16.3.4` (App Router, Webpack build / Turbopack dev), React `19.2.8`, TypeScript, Tailwind CSS v4, MongoDB / Mongoose, Dexie (IndexedDB), `iron-session`, `bcryptjs`, Vitest `3.2.7`.

---

## 1. Executive Summary

An independent, evidence-based audit and remediation pass was performed on **LifeFlow**, covering baseline static analysis, verification of the 10 previously reported fixes, module-by-module functional and data-integrity checks, loop/leak detection, offline-first synchronization behavior, security hardening, UI/performance inspection, regression-test authoring, and full post-edit verification.

### Overall Verdict: **NOT YET PRODUCTION-READY FOR TRUE OFFLINE-FIRST OR UNHARDENED PUBLIC DEPLOYMENT** *(Backend APIs & Core Auth/Test Suite Solid After Fixes; Critical Offline UI Integration & Residual Security/Hardening Gaps Remain)*

**What passed after final edits:**
- `npx next typegen` + `npm run typecheck` (`tsc --noEmit`): **PASSED** (`0` errors).
- `npm run lint` (`eslint .`): **PASSED** (`0` errors, `1` pre-existing warning in `app/(auth)/verify-email/page.tsx:46`).
- `npm test` (`vitest --run`): **PASSED** — **17 / 17 test files passed**, **826 passed**, **10 skipped** (the 10 skipped stubs in `tests/offline-sync.test.ts` are implemented and passing in `tests/offline-idb.test.ts` F1–F10 + new F11).
- `npm run build` (`next build --webpack`): **PASSED** — compiled in 53s, TypeScript finished in 37.1s, `128/128` static worker pass complete across all App Router pages and API routes.

**Critical & High-Severity discoveries during this audit:**
1. **Offline-First Engine Crash Fixed (`Critical`)**: `lib/sync/engine.ts` `replaceLocalId()` called `db.outbox.where('entityId').equals(localId).modify(...)`, even though `outbox` in `lib/db/offline.ts` does **not** index `entityId`. Existing tests missed it by echoing `serverId: m.entityId` (`F6`). Any real server-assigned ObjectId on offline record creation threw `Dexie.SchemaError` and stalled sync; this surfaced immediately in new regression test **F11** and was **fixed**.
2. **Offline Hooks Disconnected from Production UI (`Critical` / Remaining Architectural Gap)**: All 6 `hooks/useOffline*.ts` hooks (`useOfflineNotes`, `useOfflineTasks`, `useOfflineHabits`, `useOfflineExpenses`, `useOfflineSubscriptions`, `useOfflineProjects`) have **zero imports** in `app/` or `components/`. Production client components (`NotesClient.tsx`, `TasksClient.tsx`, etc.) still call `fetch('/api/...')` directly, and `public/sw.js` returns a static `/offline` fallback page instead of offline-capable module views.
3. **Prior Fixes #4, #5, and #6 Were Only Partially Implemented**:
   - **#4 Heartbeat & 410 Revocation**: Backend `app/api/module-heartbeat/route.ts` existed, but zero client components invoked it or handled HTTP `410`. **Fixed** via new `components/providers/SessionHeartbeat.tsx` wired into `app/app/layout.tsx` and cleared in `app/(auth)/login/page.tsx`, plus `GET /api/auth/me` session expiry/verification enforcement.
   - **#5 & #6 Note Reminders & Project Association**: Backend schemas/APIs had fields, but UI modals (`NotesClient.tsx`, `TasksClient.tsx`), offline hooks, and sync routes had gaps (`GET /api/notes?projectId=...`, `/api/tasks` project ownership checks, `/api/sync` & `/api/sync/pull` note reminder + task `projectId` serialization). **Backend/sync fixed**, **UI inputs still missing**.
4. **Security & Validation Fixes Applied**: Blocked `auditor` role from mutating support tickets (`PATCH /api/admin/support/tickets/[id]`), enforced strict Zod schemas on `PATCH /api/auth/me` (`updateNotifications`) and `PATCH /api/tasks/[id]`, pushed admin session status filters down to MongoDB before `.skip()/.limit()`, escaped regex filters on `/api/drafts` and `/api/expenses`, and added `ObjectId.isValid` guards on edited routes.
5. **Remaining Deployment Gaps**: No headless browser E2E suite (Playwright/Cypress) exists to verify React runtime hydration/UI clicks against a live browser + MongoDB; hard deletes omit sync tombstones for `sync/pull`; 22 ObjectId-parameterized dynamic API routes still lack `ObjectId.isValid`; `auth/login` exposes account status codes (account enumeration); and `auth/logout` does not mark `UserSession` as `logged_out`.

---

## 2. Repository and Architecture Findings

| Metric / Component | Observed Reality | Evidence |
|---|---|---|
| **Framework & Tooling** | Next.js `16.3.4` (`next build --webpack`, `next dev --turbopack`), React `19.2.8`, TypeScript, Tailwind CSS v4 | `package.json`, `next.config.ts` |
| **App Pages (`page.tsx`)** | User app modules under `app/app/*` (`dashboard`, `notes`, `tasks`, `habits`, `goals`, `calendar`, `weekly-planning`, `expenses`, `budgets`, `financial-review`, `money`, `savings`, `subscriptions`, `people`, `projects`, `projects/[id]`, `invitations`, `drafts`, `activity`, `analytics`, `daily-intelligence`, `notifications`, `profile`, `settings/security`, `focus/[id]`); Auth pages under `app/(auth)/*`; Admin pages under `app/admin/*` and `app/(admin-auth)/admin/login`; Public bill view `app/group-bill/view/[token]` and `app/offline`, `app/maintenance` | Directory scan of `app/**/page.tsx` |
| **API Surface** | **150** Route Handlers (`app/api/**/route.ts`), including **38** dynamic `[...]` route files | Inventory scan of `app/api/` |
| **Database Layer** | **41** Mongoose model files (`models/*.ts`); connection helper `lib/db.ts` | Inventory scan of `models/*.ts`, `lib/db.ts` |
| **Offline Layer** | Dexie schema (`lib/db/offline.ts`), sync engine (`lib/sync/engine.ts`), outbox (`lib/sync/outbox.ts`), conflict resolver (`lib/sync/conflict.ts`), account guard (`lib/sync/account-guard.ts`), `components/sync/SyncProvider.tsx`, Service Worker (`public/sw.js`), 6 unused `hooks/useOffline*.ts` hooks | `lib/db/offline.ts`, `lib/sync/*`, `hooks/useOffline*.ts` |
| **Request Interception** | `proxy.ts` (Next.js 16 convention, verified against `node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md`) enforces auth redirects, email verification redirects, and maintenance mode on configured matcher paths | `proxy.ts`, Next.js 16 docs |
| **Test Infrastructure** | Vitest `3.2.7` with two projects (`vitest.workspace.ts` — `node` using `mongodb-memory-server` on `singleFork`, and `browser-idb` using `fake-indexeddb`) | `vitest.config.ts`, `vitest.workspace.ts`, `tests/helpers/db.ts` |
| **Missing Test Coverage** | No Playwright / Cypress browser E2E suite in `package.json`; UI interactions and real multi-browser SW/IndexedDB behavior are verified only by code inspection and unit/integration mocks | `package.json` |

---

## 3. Previous-Fix Verification Results

Each of the 10 fixes reported by the prior audit was independently inspected and tested where feasible:

| # | Reported Fix | Verdict | Evidence & Independent Verification |
|---|---|---|---|
| 1 | **React script-tag warning & theme initialization** | **VERIFIED** *(with stale comment & FOUC trade-off)* | `app/layout.tsx` renders `<Script id="theme-init" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />` via `next/script` (not raw `<script>`). Per `node_modules/next/dist/client/script.js` and rendered HTML, inline `beforeInteractive` queues into `self.__next_s` so React 19 emits no script-tag warning. *Defect noted:* comment at `app/layout.tsx` L31–37 inaccurately describes using a plain HTML `<script>` tag. |
| 2 | **Invalid element type & stale Turbopack cache** | **PARTIALLY VERIFIED** | Search across codebase found `0` `React.lazy` / `next/dynamic` calls. Prior `npm run typecheck` failed on corrupted `.next/dev/types/*`; deleting `.next` and running `npx next typegen` + `npm run build` succeeded cleanly (`0` errors). Real-time `next dev --turbopack` live reload was **NOT TESTED** in a running dev browser. |
| 3 | **Hydration errors involving `parentNode`** | **PARTIALLY VERIFIED** | Switching back to `next/script` avoids raw inline `<script>` DOM positioning mismatches vs React tree reconciliation; verified clean compilation/build, though browser-live SSR→CSR hydration across routes was **NOT TESTED** without headless browser E2E. |
| 4 | **Session heartbeat & revoked-session handling** | **FAILED** *(initially)* → **VERIFIED (Code + Unit/Integration) / PARTIALLY VERIFIED (Browser)** *(after our fix)* | Prior audit only implemented server `POST /api/module-heartbeat` (`app/api/module-heartbeat/route.ts` returning `410` on `revoked`); **zero client files called `/api/module-heartbeat` or handled `410`**, and `GET /api/auth/me` did not enforce session timeouts or `emailVerified !== false`. **Fixed** by adding `components/providers/SessionHeartbeat.tsx` (wired in `app/app/layout.tsx`, session key cleared in `app/(auth)/login/page.tsx`), updating `GET /api/auth/me`, and verifying `410` and `401` responses in `tests/audit-regressions.test.ts` (Regressions 1 & 7). |
| 5 | **Note reminders & project association** | **FAILED** *(initially)* → **PARTIALLY VERIFIED** *(after backend/sync fixes)* | Schema (`models/Note.ts`) and Zod (`lib/validations.ts`) supported `reminderAt` and `projectId`, but `GET /api/notes` lacked `?projectId=` filtering, `POST`/`PATCH /api/notes` lacked `projectId` ownership checks, `/api/sync` & `/api/sync/pull` omitted `projectId`/`reminderAt`/`reminderSent` on notes, and **`components/notes/NotesClient.tsx` + `hooks/useOfflineNotes.ts` still expose no UI controls for `reminderAt` or `projectId`**. API & sync serialization fixed and tested (`Regression 3`, `Regression 6`); UI controls remain missing. |
| 6 | **Task-project association & filtering** | **FAILED** *(initially)* → **PARTIALLY VERIFIED** *(after backend/sync fixes)* | `app/api/tasks/route.ts` and `app/api/tasks/[id]/route.ts` skipped `projectId` ObjectId & ownership verification, `PATCH /api/tasks/[id]` bypassed Zod (`taskPatchSchema`), `/api/sync` & `/api/sync/pull` omitted `projectId` on tasks, and **`components/tasks/TasksClient.tsx` + `hooks/useOfflineTasks.ts` still have no `projectId` selector/input** (even though `ProjectDetailClient.tsx` instructs users to select a project when creating tasks). API & sync fixed and tested (`Regression 3`, `Regression 6`); UI selector remains missing. |
| 7 | **Notification test initialization race conditions** | **VERIFIED** | `tests/notification-modules.test.ts` calls `await NotificationLog.init()` in `beforeAll()`; suite passes consistently (`51/51` passed). |
| 8 | **SMTP test environment configuration** | **VERIFIED** | `tests/notification-email.test.ts` configures mock SMTP env vars cleanly with `vi.stubEnv`; suite passes (`78/78` passed, verified ENOTFOUND handling without hitting live SMTP). |
| 9 | **Sidebar identity-fetch repetition** | **VERIFIED** *(for `/api/auth/me`)* | `components/layout/Sidebar.tsx` executes `/api/auth/me` with `[]` dependencies (once per mount), eliminating per-navigation identity refetches. Note: `Sidebar` still fetches `/api/drafts/count` on `[pathname]` changes, and `SyncProvider.tsx` separately calls `/api/auth/me` once on mount. |
| 10 | **Mongoose 9 TypeScript compatibility** | **VERIFIED** | Workspace search found `0` active `{ new: true }` option usages in `findOneAndUpdate` calls (only 1 explanatory comment in `app/api/auth/2fa/email/enable-request/route.ts:146`); all updated calls use `{ returnDocument: 'after' }`. `tsc --noEmit` exits `0`. |

---

## 4. Module-by-Module Functional Test Results

Because no live headless browser E2E runner (Playwright/Cypress) exists in the repository, backend model/API modules with Vitest coverage are rated based on automated execution, while UI components without browser execution are marked **PARTIALLY VERIFIED** or **NOT TESTED** at the browser DOM level.

| Module | Data / API Layer Status | UI / E2E Browser Status | Notes & Evidence |
|---|---|---|---|
| **Authentication, Registration, Login, Logout, Password Reset** | **VERIFIED** *(Core flows + Regression 1)* / **PARTIALLY VERIFIED** *(some routes by inspection)* | **NOT TESTED** *(no live browser login click-through)* | `tests/session-expiry.test.ts` (42), `tests/audit-regressions.test.ts` (Regression 1). Fixed `auth/verify-email` session timestamps (`loginAt`, `lastActiveAt`) and `GET /api/auth/me` expiry/verification check. Remaining gaps: `auth/login` status code enumeration; `auth/logout` does not update `UserSession.status`. |
| **Email Verification, OTP & TOTP 2FA** | **VERIFIED** | **NOT TESTED** | `tests/email-verification.test.ts` (98 passed), `tests/2fa-recovery.test.ts` (45 passed), `lib/accountRestoration.test.ts` (28 passed). |
| **Dashboard & Daily Overview** | **PARTIALLY VERIFIED** | **NOT TESTED** | `tests/intelligence.test.ts` (78 passed) covers intelligence scoring/briefing logic; `app/app/dashboard/DashboardClient.tsx` inspected; no full API route test for `/api/briefing` or `/api/dashboard/preferences`. |
| **Tasks, Subtasks, Recurrence & Focus Timer** | **VERIFIED** *(Tasks API + project linking via Regression 3 & 6)* / **PARTIALLY VERIFIED** *(subtasks/recurrence/focus)* | **PARTIALLY VERIFIED** *(inspection)* | Fixed `/api/tasks` & `/api/tasks/[id]` ownership + Zod + ObjectId checks; tested in `audit-regressions.test.ts`. UI (`TasksClient.tsx`, `FocusModeClient.tsx`) lacks `projectId` creation selector. |
| **Notes, Reminders & Pinned Notes** | **VERIFIED** *(Notes API + `?projectId` filter + sync serialization)* | **PARTIALLY VERIFIED** *(inspection)* | Fixed `/api/notes`, `/api/notes/[id]`, `/api/sync`, `/api/sync/pull`; tested in `audit-regressions.test.ts`. `NotesClient.tsx` lacks UI inputs for `reminderAt` and `projectId`. |
| **Habits, Streaks & Goals** | **PARTIALLY VERIFIED** *(Notification scheduler tests + API inspection)* | **NOT TESTED** | `tests/notification-modules.test.ts` verifies habit reminder scheduling; `app/api/habits/[id]` and `app/api/goals/[id]` lack `ObjectId.isValid` guards (22-route pattern). |
| **Calendar & Scheduling** | **PARTIALLY VERIFIED** *(by route inspection)* | **NOT TESTED** | `app/api/calendar/route.ts` inspected; aggregates owned user items cleanly. |
| **Expenses, Receipt OCR & Transactions** | **VERIFIED** *(Receipt parser + `/api/expenses` regex/limit fix)* / **PARTIALLY VERIFIED** *(OCR/proof routes)* | **NOT TESTED** | `lib/receiptParser.test.ts` (95 passed); `Regression 4` proves `?month=[...&limit=nan` safety. `scan-upload`/`scan-ocr` lack magic-byte validation; `expenses/[id]` and `expenses/proof/[fileId]` lack `ObjectId.isValid`. |
| **Budgets, Cash Flow & Subscriptions** | **PARTIALLY VERIFIED** *(by inspection)* | **NOT TESTED** | `app/api/budgets/[id]`, `subscriptions/[id]` lack `ObjectId.isValid`; `GET /api/subscriptions` triggers cross-user `runSubscriptionScheduler()` side-effect on user GET. |
| **Savings Goals & Lending / Borrowing (Money Records) & Group Bills** | **PARTIALLY VERIFIED** *(by inspection)* | **NOT TESTED** | Scoped by `userId`, though `savings-goals/[id]`, `contributions/[contributionId]`, `money-records/[id]`, `payments/[paymentId]`, `group-bills/[id]` lack `ObjectId.isValid`. |
| **People Directory** | **PARTIALLY VERIFIED** *(by inspection)* | **NOT TESTED** | `app/api/people` & `people/[id]` inspected; `people/[id]` lacks `ObjectId.isValid`. |
| **Collaborative Projects, Invitations & Chat** | **VERIFIED** *(Data/isolation/concurrency via Vitest)* + **PARTIALLY VERIFIED** *(UI bugs fixed in `ProjectDetailClient` & `ProjectChat`)* | **PARTIALLY VERIFIED** | `tests/project-collaboration.test.ts` (29 passed). Fixed wrong sessionStorage key (`'lifeflow_userId'` → `getActiveUser()`) in `ProjectDetailClient.tsx` and empty-chat polling stall in `ProjectChat.tsx`. |
| **Notifications & Activity Timeline** | **VERIFIED** *(Schedulers + Email + Push cleanup)* | **PARTIALLY VERIFIED** | `notification-modules` (51), `notification-scheduler-precise` (52), `notification-email` (78) all pass. Fixed `NaN` limit on `/api/notifications` and missing `removeEventListener` cleanup in `PushRegistrar.tsx`. |
| **Support Tickets & Live Updates** | **VERIFIED** *(Data layer + admin PATCH RBAC fix)* / **PARTIALLY VERIFIED** *(SSE live stream)* | **NOT TESTED** | `tests/support-center.test.ts` (40 passed). Fixed `PATCH /api/admin/support/tickets/[id]` RBAC (`requireRole('support')`) + ObjectId check (`Regression 2`). User `tickets/[id]/*` lacks `ObjectId.isValid`. |
| **Admin Dashboard & Admin Modules** | **VERIFIED** *(Settings + Dashboard + Sessions pagination + Support RBAC)* | **NOT TESTED** | `tests/settings.test.ts` (54), `tests/admin-dashboard.test.ts` (47), `audit-regressions.test.ts` (`Regression 2`, `Regression 5`). `LiveUsersClient.tsx` inspected (60s polling with visibility pause). |
| **Offline Mode, Synchronization & Conflict Handling** | **VERIFIED** *(Engine/IDB/Sync API after F11 fix)* | **FAILED / NOT INTEGRATED** *(UI pages don't use offline hooks)* | `tests/offline-idb.test.ts` (11/11 passed including new F11), `tests/offline-sync.test.ts` (42 passed, 10 skipped), `Regression 6` passed. However, production UI pages (`app/app/*`) bypass `hooks/useOffline*.ts` entirely. |

---

## 5. Bug and Infinite-Loop Findings

1. **Bug: `replaceLocalId` Crashes With `Dexie.SchemaError` on Every Offline Entity Create**
   - **Severity:** Critical
   - **Affected file / module:** `lib/sync/engine.ts` (`replaceLocalId`), `lib/db/offline.ts`
   - **Evidence:** `lib/db/offline.ts:86` defines `outbox: '++id, &mutationId, clientUserId, [clientUserId+entityType], retryAfter'` (`entityId` is **not** indexed). `lib/sync/engine.ts:629-632` called `db.outbox.where('entityId').equals(localId).modify({ entityId: serverId })`.
   - **Reproduction steps:** Create a record offline (`local_*` ID), sync to server returning a real MongoDB ObjectId `serverId !== localId`; `triggerSync` throws `Dexie.SchemaError`, enters error state, fails to call `acknowledgeOperation`, and leaves the outbox entry stuck. Caught by new regression test **F11** in `tests/offline-idb.test.ts`.
   - **Root cause:** Querying an unindexed Dexie key path in `replaceLocalId`, masked by `tests/offline-idb.test.ts` `F6` echoing `serverId: m.entityId`.
   - **Fix applied:** Replaced `.where('entityId').equals(localId)` with `.toCollection().filter((entry) => entry.entityId === localId).modify({ entityId: serverId })` in `lib/sync/engine.ts`.
   - **Verification result:** **VERIFIED** (`tests/offline-idb.test.ts` F11 passes).

2. **Bug: Dependent Offline `create` + `update` Mutations on Same `local_*` ID Batched Together**
   - **Severity:** High
   - **Affected file / module:** `lib/sync/engine.ts` (`pushOutbox`)
   - **Evidence:** `pushOutbox` previously sliced up to `PUSH_BATCH_SIZE` (`30`) operations per HTTP request without splitting when a follow-up `update`/`delete` referenced the same pending `local_*` `entityId` created earlier in that slice. Server `applyNote`/`applyTask` reject `update` with `local_*` IDs because the server record doesn't exist yet in that batch payload.
   - **Reproduction steps:** Enqueue `create` + `update` on the same `local_*` note ID offline, then trigger sync; `POST /api/sync` receives `[create, update(local_*)]` in one request and rejects the update.
   - **Root cause:** Missing dependency barrier in `pushOutbox` batching + stale `ops[k].entityId` in memory after `replaceLocalId`.
   - **Fix applied:** Split batches before any operation targeting a `local_*` ID with an earlier `create` in the current batch, and rewrite matching `ops[k].entityId` in memory when `create` returns `serverId`.
   - **Verification result:** **VERIFIED** (`tests/offline-idb.test.ts` F11 confirms 2 sequential push batches `[create(local_...)]` → `[update(serverId)]`).

3. **Bug: `ProjectDetailClient` Read Wrong `sessionStorage` Key for Current User ID**
   - **Severity:** Medium
   - **Affected file / module:** `components/projects/ProjectDetailClient.tsx`
   - **Evidence:** Component read `sessionStorage.getItem('lifeflow_userId')`, whereas `lib/sync/account-guard.ts` stores `'lf_sync_user_id'`.
   - **Reproduction steps:** Open `/app/projects/[id]` as a collaborator; `currentUserId` stays empty, breaking owner/self UI checks until another fetch resolves.
   - **Root cause:** Hardcoded mismatched storage key read during render/init.
   - **Fix applied:** Switched to `getActiveUser()` inside `useEffect` in `ProjectDetailClient.tsx`.
   - **Verification result:** **PARTIALLY VERIFIED** (typecheck/build pass; no browser UI test).

4. **Bug: `ProjectChat` Polling Never Starts When Initial Thread Is Empty**
   - **Severity:** Medium
   - **Affected file / module:** `components/projects/ProjectChat.tsx`
   - **Evidence:** `pollNew()` began with `if (!latestCreatedAt.current) return`, silently aborting all polls whenever the chat loaded with `0` messages.
   - **Reproduction steps:** Two collaborators open a brand-new project chat with `0` messages; User B posts a message, User A's poll stays inert until full reload.
   - **Root cause:** Early guard treating missing timestamp cursor as "skip poll" instead of polling from epoch/all messages.
   - **Fix applied:** Removed the blocking guard in `ProjectChat.tsx` so polling proceeds and adopts the first received message's timestamp.
   - **Verification result:** **PARTIALLY VERIFIED** (typecheck/build pass; no browser UI test).

5. **Memory / Listener Leak: Missing `removeEventListener` in `PushRegistrar`**
   - **Severity:** Low
   - **Affected file / module:** `components/notifications/PushRegistrar.tsx`
   - **Evidence:** `navigator.serviceWorker.addEventListener('message', handleSwMessage)` was registered in `useEffect` without returning a cleanup callback removing the listener.
   - **Reproduction steps:** Mount/unmount `<PushRegistrar />` across layout transitions; duplicate `'message'` listeners accumulate on `navigator.serviceWorker`.
   - **Root cause:** Omitted cleanup return function in `useEffect`.
   - **Fix applied:** Added `return () => navigator.serviceWorker?.removeEventListener('message', handleSwMessage)`.
   - **Verification result:** **PARTIALLY VERIFIED** (typecheck/build pass; inspected code).

6. **Loop & Polling Audit (Negative Findings Verified Safe):**
   - `Sidebar.tsx` `/api/auth/me` fetch uses `[]` (runs once on mount; `/api/drafts/count` intentionally tracks `[pathname]`).
   - `LiveUsersClient.tsx`, `InactivityMonitor.tsx`, `SessionHeartbeat.tsx` all clear `setInterval` timers on unmount and gate requests on `document.visibilityState` / `navigator.onLine`.
   - `SyncProvider.tsx` runs `initSyncEngine(userId)` once when authenticated and tears down cleanly via `teardownSyncEngine()` on unmount.

---

## 6. API and Database Audit

- **Validation & Mass Assignment:** Fixed `PATCH /api/auth/me` (`updateNotifications`) with `.strict()` Zod schemas (`notificationPreferencesUpdateSchema`, `emailNotificationsUpdateSchema`) and dot-notation `$set`; fixed `PATCH /api/tasks/[id]` with `taskPatchSchema` (replacing raw body spreading); fixed `/api/sync` `applyTask` with `taskUpdateSchema` + `projectId` ownership validation.
- **Regex Injection & Pagination `NaN`:** Fixed unescaped `RegExp` construction (`q` in `GET /api/drafts`, `month` in `GET /api/expenses`) and added `Number.isFinite` / `isNaN` bounds on `limit`/`page` in `drafts`, `expenses`, and `notifications`.
- **Pagination Accuracy (`GET /api/admin/sessions`):** Fixed bug where `?status=active|idle|expired|revoked|logged_out` filtered *after* `.skip()/.limit()`, returning wrong `total`, sparse pages, and broken `hasMore`. Also added missing `await connectDB()`.
- **Broken Dynamic `[id]` Error Handling (`22` Remaining Routes):** `25` of `38` dynamic `app/api/**/[...]` route files still omit `ObjectId.isValid` / `isValidObjectId` checks (`2` are intentional non-ObjectId params `[publicId]` and `[token]`; **`22` ObjectId routes** like `budgets/[id]`, `expenses/[id]`, `habits/[id]`, `goals/[id]`, `group-bills/[id]`, `people/[id]`, `savings-goals/[id]`, `subscriptions/[id]`, `drafts/[id]`, `projects/[id]`, `support/tickets/[id]/messages`, `support/tickets/[id]/stream`, `admin/support/tickets/[id]/messages`, etc. cast invalid strings to `CastError` → HTTP `500` instead of `400`/`404`). Fixed in `tasks/[id]`, `notes/[id]`, and `admin/support/tickets/[id]`.
- **Route Side-Effects:** `GET /api/subscriptions` calls `runSubscriptionScheduler()` across all users as an un-awaited side-effect of one user's `GET` request (non-deterministic background DB load; should rely exclusively on `/api/jobs/process-subscriptions`).
- **Sensitive Data Check:** `GET /api/auth/me` uses `PROFILE_GET_PROJECTION` excluding password hashes, verification/reset tokens, and TOTP secrets (`Regression 1` + `2fa-recovery.test.ts` verified).

---

## 7. Offline-First Verification Results

| # | Offline Requirement | Verdict | Evidence & Findings |
|---|---|---|---|
| 1 | **Startup without internet** | **PARTIALLY VERIFIED** *(SW fallback only)* | `public/sw.js` caches `/offline` shell; however, protected `/app/*` routes require online navigation/auth or fall back to static `/offline` placeholder rather than serving hydrated app modules offline. |
| 2 | **Create & edit records offline** | **PARTIALLY VERIFIED** *(Engine/IDB YES; UI NO)* | `tests/offline-idb.test.ts` (F1, F11) proves Dexie persistence + outbox enqueueing work in `lib/db/offline.ts` + `lib/sync/outbox.ts`. However, **0 UI pages import `hooks/useOffline*.ts`**, so users creating/editing notes or tasks in the UI get network errors offline instead of local IndexedDB writes. |
| 3 | **Delete records offline** | **PARTIALLY VERIFIED** *(Engine YES; UI & Cross-Device Tombstones NO)* | `F5` proves local delete confirmation purges Dexie; fixed `local_*` delete handling on `/api/sync`. Remaining defect: server `DELETE` handlers and `/api/sync` `op === 'delete'` hard-delete documents (`findOneAndDelete`), while `/api/sync/pull` checks `rec.deleted` — server deletions **do not propagate tombstones** to other offline devices via incremental `pull`. |
| 4 | **Queue persistence after refresh** | **VERIFIED** *(IDB unit test F2)* | `tests/offline-idb.test.ts` F2 closes/reopens Dexie DB and verifies outbox queue survives. |
| 5 | **Reconnection & automatic sync** | **PARTIALLY VERIFIED** *(Engine F3/F11)* | `lib/sync/engine.ts` binds `online`, `visibilitychange`, and `focus` events (`F3` passes). Now handles `create` → `update` local ID resolution cleanly (`F11` passes). |
| 6 | **Retry backoff after sync failures** | **VERIFIED** *(Unit test F10)* | `tests/offline-idb.test.ts` F10 proves exponential backoff caps at 5 min (`MAX_DELAY_MS`) and moves permanently failed items after `8` attempts. |
| 7 | **Duplicate mutation prevention** | **VERIFIED** *(Unit + Sync API)* | Unique `&mutationId` index on Dexie `outbox` (`F8` passes) + server `lastMutationId` idempotency guard in `POST /api/sync` (`tests/offline-sync.test.ts` passes). |
| 8 | **Multi-device conflict resolution** | **PARTIALLY VERIFIED** *(Engine F4 / Server)* | `F4` verifies conflict storage in `db.conflicts` and `serverRevision` mismatch checks work server-side. `ConflictResolutionModal.tsx` was not tested in a live browser UI. |
| 9 | **Session expiration while offline** | **VERIFIED** *(Logic + Engine)* | `lib/sync/engine.ts:165` pauses on `401`/`SessionExpired` without wiping unsynced data (`tests/session-expiry.test.ts` Test 9 verifies offline data survives session expiry). |
| 10 | **Data consistency after sync** | **PARTIALLY VERIFIED** | Fixed omitted `projectId`, `reminderAt`, `reminderSent` on `notes` and `projectId` on `tasks` in `POST /api/sync` + `GET /api/sync/pull` (`Regression 6` passes). Remaining gaps: hard-delete tombstone omission (item #3 above) and un-integrated UI hooks (item #2 above). |

---

## 8. Security Findings with Severity

| # | Severity | Issue & Affected File / Module | Evidence & Root Cause | Fix Applied / Recommended | Verification Result |
|---|---|---|---|---|---|
| S1 | **High** | **RBAC Bypass: `auditor` Role Could Mutate Support Tickets** (`app/api/admin/support/tickets/[id]/route.ts`) | `PATCH` previously called `requireAdmin()` instead of `requireRole('support')`, allowing read-only `auditor` admins to reassign, resolve, close, or reopen user tickets. | **Fixed:** Replaced with `await requireRole('support')` and added `ObjectId.isValid(id)`. | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 2: `403` for auditor, `200` for support). |
| S2 | **High** | **Cross-User Project IDOR Linking & Unvalidated Task Patch** (`app/api/tasks/route.ts`, `app/api/tasks/[id]/route.ts`, `app/api/notes/route.ts`, `app/api/notes/[id]/route.ts`, `app/api/sync/route.ts`) | Clients could attach tasks/notes (via REST or `/api/sync`) to another user's `projectId`; `PATCH /api/tasks/[id]` merged unvalidated request JSON directly. | **Fixed:** Added `Project.findOne({ _id: projectId, userId })` ownership verification, `ObjectId.isValid` guards, `taskPatchSchema`, and `taskUpdateSchema`. | **VERIFIED** (`tests/audit-regressions.test.ts` Regressions 3 & 6). |
| S3 | **High** | **Expired / Unverified Sessions Accepted by `GET /api/auth/me` & Unvalidated Notification Update** (`app/api/auth/me/route.ts`) | `GET /api/auth/me` checked only `session.isLoggedIn && session.userId` (omitting `emailVerified !== false`, `isIdleExpired`, `isAbsolutelyExpired`); `PATCH` (`updateNotifications`) spread arbitrary keys. | **Fixed:** Enforced verification + idle/absolute timeout checks in `GET`, added strict Zod schemas + dot-notation `$set` in `PATCH`, and stamped `loginAt`/`lastActiveAt` in `app/api/auth/verify-email/route.ts`. | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 1). |
| S4 | **Medium** | **Admin Session Revocation Was Not Enforced Client-Side** (`app/app/layout.tsx`, `SessionHeartbeat.tsx`) | `requireAuth()` does not query `UserSession.status` in DB, and no client polled `/api/module-heartbeat` to receive HTTP `410`. | **Fixed (Client Polling):** Created `SessionHeartbeat.tsx` wired into `app/app/layout.tsx` to poll `/api/module-heartbeat` and log out + redirect on `410`. **Recommended:** Also check `UserSession` revocation on sensitive mutations if immediate (<60s) revocation is required. | **VERIFIED** (Server `410` in Regression 7; client **NOT TESTED** in browser). |
| S5 | **Medium** | **ReDoS / Query Crash via Unescaped Regex & `NaN` Pagination** (`app/api/drafts/route.ts`, `app/api/expenses/route.ts`, `app/api/notifications/route.ts`) | User query parameters `?q=`, `?month=` passed directly into MongoDB `$regex`; `?limit=abc` passed unguarded. | **Fixed:** Escaped regex metacharacters and guarded numeric bounds. | **VERIFIED** (`Regression 4`). |
| S6 | **Medium** | **Account Enumeration on Login** (`app/api/auth/login/route.ts`) | Returns distinct `404 ACCOUNT_NOT_FOUND`, `403 EMAIL_NOT_VERIFIED`, `403 ACCOUNT_DELETED`, `401 Invalid password` responses depending on email existence/state. | **Recommended:** Return generic `401 Invalid credentials` for unknown email/wrong password while handling verification/recovery cleanly. | **NOT FIXED** (Verified by code inspection). |
| S7 | **Medium** | **Weak CSP (`'unsafe-inline'` & `'unsafe-eval'`)** (`next.config.ts`) | `script-src 'self' 'unsafe-inline' 'unsafe-eval'` weakens XSS mitigation if any rendering bug is introduced. | **Recommended:** Migrate to nonce-based strict CSP in `proxy.ts` / Next.js 16 headers and remove `'unsafe-eval'` in production. | **NOT FIXED** (Verified in `next.config.ts`). |
| S8 | **Medium** | **Cron / Diagnostic Secrets Accepted in Query Params + Non-Constant-Time `===`** (`app/api/jobs/*`, `app/api/admin/diagnostics`, `run-scheduler`, `test-notification`) | Endpoints accept `?secret=...` in URLs (exposed to server/proxy access logs) and compare secrets with `===` instead of `safeCompare` (`crypto.timingSafeEqual`). | **Recommended:** Accept Bearer header only and compare with `lib/auth/crypto.ts` `safeCompare`. | **NOT FIXED** (Verified by inspection). |
| S9 | **Medium** | **Maintenance Mode Bypass on Unlisted `/api/*` Matchers** (`proxy.ts`) | `proxy.ts` `config.matcher` explicitly enumerates legacy routes and omits `/api/sync`, `/api/budgets/:path*`, `/api/subscriptions/:path*`, `/api/savings-goals/:path*`, `/api/people/:path*`, `/api/money-records/:path*`, `/api/group-bills/:path*`, `/api/support/:path*`, `/api/drafts/:path*`, `/api/calendar/:path*`. | **Recommended:** Match `/api/:path*` broadly with an explicit allowlist for `/api/health`, `/api/ready`, `/api/admin/:path*`, `/api/jobs/:path*`, and `/api/auth/:path*`. | **NOT FIXED** (Verified by inspection). |
| S10 | **Low / Medium** | **In-Memory Rate Limiter & Missing Magic-Byte File Validation** (`lib/auth/rate-limit.ts`, `admin/auth/login`, `expenses/scan-upload`, `scan-ocr`, `auth/logout`) | Rate limits reside in Node process memory (`Map` resets per cold start / server instance); uploads validate MIME/extension only (no binary magic bytes); `POST /api/auth/logout` does not mark `UserSession` as `logged_out`; `changePassword` does not revoke sibling sessions. | **Recommended:** Back rate limits with Redis/MongoDB on multi-instance hosts, check magic bytes on image/PDF uploads, mark `UserSession` `logged_out` in `logout/route.ts`, and revoke sibling sessions on password change. | **NOT FIXED** (Verified by inspection). |

---

## 9. Performance and UI Findings

- **Bundle & Dependencies:** `next build --webpack` compiled cleanly (`128` static worker routes). All icons use tree-shakeable `lucide-react`; zero bloated client `React.lazy` splits causing runtime element-type failures.
- **Identity & Navigation Requests:** `Sidebar.tsx` caches identity on mount (`[]` deps). However, **both `Sidebar.tsx` and `SyncProvider.tsx` independently call `GET /api/auth/me` on initial `/app/*` mount** (one redundant initial call — **Low** severity; can be consolidated via shared context).
- **Theme Initialization & Design Preservation:** Apple-inspired Liquid Glass design in `app/globals.css` and `ThemeProvider.tsx` was preserved untouched. `<Script strategy="beforeInteractive">` in `app/layout.tsx` prevents React 19 hydration/script warnings cleanly, though switching back to Next.js's script queue rather than a synchronous blocking inline element trades strict pre-paint FOUC guarantee on cold uncached CSS loads (no browser visual regression test was run).
- **Dashboard & Lists:** `/api/admin/sessions` now pushes status filtering into MongoDB indexes before `.skip()/.limit()`. All user list endpoints tested support bounded limits (`limit` clamped after our fixes).

---

## 10. Tests Executed and Their Actual Results

All checks below were executed **after the final code edit** (`tests/audit-regressions.test.ts` import cleanup):

| Check | Command | Exit Code | Exact Outcome | Verdict |
|---|---|---|---|---|
| **TypeScript Validation** | `npm run typecheck` (`tsc --noEmit`) | `0` | `0` errors across entire project (with regenerated `.next` types) | **VERIFIED** |
| **ESLint** | `npm run lint` (`eslint .`) | `0` | `0` errors; `1` pre-existing warning (`app/(auth)/verify-email/page.tsx:46` `@next/next/no-location-assign-relative-destination`) | **VERIFIED** |
| **Production Build** | `npm run build` (`next build --webpack`) | `0` | Compiled in `53s`; TypeScript in `37.1s`; `128/128` static pages generated across App Router & APIs | **VERIFIED** |
| **Complete Vitest Suite** | `npm test` (`vitest --run`) | `0` | **17 / 17 test files passed** (`110.03s`): **826 passed**, **10 skipped** (836 total) | **VERIFIED** |

### Exact Per-File Vitest Results (Post-Final-Edit Run)

| Test File | Environment | Passed / Failed / Skipped | Notes |
|---|---|---|---|
| `tests/email-verification.test.ts` | `node` | **98 passed** | SMTP mock & token verification |
| `tests/notification-modules.test.ts` | `node` | **51 passed** | Previous Fix #7 race condition verified resolved |
| `tests/lifeflow-id.test.ts` | `node` | **37 passed** | Ownership scoping across models |
| `tests/project-collaboration.test.ts` | `node` | **29 passed** | Member ACLs, invitations, concurrency, chat |
| `tests/support-center.test.ts` | `node` | **40 passed** | Ticket lifecycle, presence, ownership |
| `tests/notification-scheduler-precise.test.ts` | `node` | **52 passed** | Timezone windows & notification log scoping |
| `tests/notification-email.test.ts` | `node` | **78 passed** | Previous Fix #8 SMTP test env verified resolved |
| `tests/2fa-recovery.test.ts` | `node` | **45 passed** | Encrypted TOTP, SHA-256 single-use recovery codes |
| `tests/settings.test.ts` | `node` | **54 passed** | App settings & `hasRole` hierarchy |
| `tests/admin-dashboard.test.ts` | `node` | **47 passed** | Status normalization & admin helpers |
| `tests/offline-sync.test.ts` | `node` | **42 passed \| 10 skipped** | 10 skipped stubs correspond to `tests/offline-idb.test.ts` |
| `tests/audit-regressions.test.ts` *(New)* | `node` | **9 passed** | Verifies Regressions 1–7 (auth/me, ticket RBAC, tasks/notes projectId, regex/NaN, admin sessions DB pagination, sync/pull, 410 heartbeat) |
| `tests/session-expiry.test.ts` | `node` | **42 passed** | Idle/absolute session timeout helpers |
| `tests/intelligence.test.ts` | `node` | **78 passed** | IP parsing, security events, intelligence engine |
| `lib/accountRestoration.test.ts` | `node` | **28 passed** | Soft-delete restoration OTP/token logic |
| `lib/receiptParser.test.ts` | `node` | **95 passed** | Receipt OCR parsing logic |
| `tests/offline-idb.test.ts` *(Updated)* | `browser-idb` | **11 passed** | Includes **new F11** sequential local-ID `create` + `update` batching & `replaceLocalId` fix |

**Not Executed (Environment / Tooling Gaps):**
- **Live Browser E2E Tests (Playwright / Cypress):** **NOT TESTED** — no browser test runner or E2E spec exists in the repository.
- **Live Atlas DB / Live Gmail SMTP / Live Web Push Delivery:** **NOT TESTED** — Vitest runs against `mongodb-memory-server`, fake IndexedDB, and mocked SMTP/fetch endpoints rather than external production services.

---

## 11. Defects Fixed, with Affected Files

| File | Defect Fixed | Verification |
|---|---|---|
| `lib/sync/engine.ts` | Fixed `Dexie.SchemaError` in `replaceLocalId` (replaced `.where('entityId')` on unindexed outbox with `.toCollection().filter(...)`) AND split `pushOutbox` batches so dependent updates/deletes on `local_*` IDs never ship before `create` resolves `serverId` | **VERIFIED** (`tests/offline-idb.test.ts` F11) |
| `app/api/auth/me/route.ts` | Enforced `emailVerified !== false`, `isAbsolutelyExpired`, `isIdleExpired` on `GET`; added strict Zod validation + dot-notation `$set` for `updateNotifications` `PATCH` | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 1) |
| `app/api/auth/verify-email/route.ts` | Stamped `session.loginAt` and `session.lastActiveAt` when issuing post-verification session | **VERIFIED** (`typecheck`, `build`; logic inspected) |
| `app/api/admin/support/tickets/[id]/route.ts` | Restricted `PATCH` to `requireRole('support')` (blocking `auditor`) and added `mongoose.Types.ObjectId.isValid(id)` in `GET`/`PATCH` | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 2) |
| `app/api/tasks/route.ts` & `app/api/tasks/[id]/route.ts` | Added `ObjectId.isValid` checks (`id`, `projectId`), verified project ownership (`Project.findOne({ _id: projectId, userId })`), and added `taskPatchSchema` Zod validation on `PATCH` | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 3) |
| `app/api/notes/route.ts` & `app/api/notes/[id]/route.ts` | Added `?projectId=` query filtering, `ObjectId.isValid` guards across `GET`/`POST`/`PATCH`/`DELETE`, and `Project` ownership checks | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 3) |
| `app/api/drafts/route.ts`, `app/api/expenses/route.ts`, `app/api/notifications/route.ts` | Escaped regex metacharacters (`q`, `month`) and guarded `limit`/`page` against `NaN` | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 4 for drafts & expenses; build/typecheck for notifications) |
| `app/api/admin/sessions/route.ts` | Added `await connectDB()` and pushed `status` time-window filters (`active`, `idle`, `expired`, `revoked`, `logged_out`) into MongoDB query before `.skip()/.limit()` | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 5) |
| `app/api/sync/route.ts` & `app/api/sync/pull/route.ts` | Added `isValidObjectId` guards across all 7 entity handlers, Zod `taskUpdateSchema` + `projectId` ownership checks, invalid `since` `400` response, and note `projectId`/`reminderAt`/`reminderSent` + task `projectId` serialization | **VERIFIED** (`tests/audit-regressions.test.ts` Regression 6) |
| `components/providers/SessionHeartbeat.tsx` *(Created)*, `app/app/layout.tsx`, `app/(auth)/login/page.tsx` | Wired live client heartbeat polling to `POST /api/module-heartbeat` with per-tab UUID and automatic logout + redirect on HTTP `410` (revoked session) | **PARTIALLY VERIFIED** (Server `410` in Regression 7; client TypeScript/build pass; browser behavior not E2E tested) |
| `components/projects/ProjectDetailClient.tsx` | Switched user ID lookup from wrong `'lifeflow_userId'` key to `getActiveUser()` (`'lf_sync_user_id'`) inside `useEffect` | **PARTIALLY VERIFIED** (`typecheck`, `build`) |
| `components/projects/ProjectChat.tsx` | Removed `if (!latestCreatedAt.current) return` guard preventing polling when chat begins empty | **PARTIALLY VERIFIED** (`typecheck`, `build`) |
| `components/notifications/PushRegistrar.tsx` | Added `navigator.serviceWorker.removeEventListener('message', handleSwMessage)` cleanup in `useEffect` | **PARTIALLY VERIFIED** (`typecheck`, `build`) |
| `tests/offline-idb.test.ts` & `tests/audit-regressions.test.ts` *(Created)* | Added regression coverage for offline sequential `create`+`update` and all API/auth/sync fixes | **VERIFIED** (20/20 targeted tests passing) |

---

## 12. Remaining Known Issues

1. **Offline Hooks Unused in Production UI (`Critical`)**: `hooks/useOffline*.ts` (6 hooks) are not wired into `app/` or `components/`; offline UX relies on `/offline` static page fallback instead of local Dexie CRUD + outbox queueing.
2. **Hard Deletes Break Cross-Device Sync Deletion Propagation (`High`)**: Server `DELETE` endpoints and `/api/sync` `op === 'delete'` remove documents (`findOneAndDelete`), while `/api/sync/pull` expects soft-deleted `rec.deleted` tombstones. Deletes on Device A will never disappear from Device B via delta pull.
3. **Missing `projectId` & `reminderAt` Controls in Notes/Tasks UI (`Medium`)**: Backend/sync support `projectId` (tasks & notes) and `reminderAt` (notes), but `NotesClient.tsx`, `TasksClient.tsx`, `useOfflineNotes.ts`, and `useOfflineTasks.ts` do not yet collect/submit those fields.
4. **22 Remaining ObjectId-Parameterized Dynamic Routes Lack `ObjectId.isValid` (`Medium`)**: Invalid path IDs still cause Mongoose `CastError` → HTTP `500` in routes such as `budgets/[id]`, `expenses/[id]`, `expenses/proof/[fileId]`, `habits/[id]`, `goals/[id]`, `group-bills/[id]`, `money-records/[id]`, `people/[id]`, `savings-goals/[id]`, `subscriptions/[id]`, `drafts/[id]`, `projects/[id]`, and `support/tickets/[id]/*`.
5. **Security Hardening Gaps (`Medium`)**: Account enumeration in `/api/auth/login`, `'unsafe-inline'`/`'unsafe-eval'` CSP in `next.config.ts`, URL `?secret=` + `===` comparison on cron/diagnostic routes, incomplete `proxy.ts` maintenance matcher, in-memory rate limiters, missing file magic-byte checks, `logout/route.ts` not closing `UserSession`, and stale comment at `app/layout.tsx:31-37`.
6. **Pre-existing ESLint Warning (`Low`)**: `app/(auth)/verify-email/page.tsx:46` uses `window.location.assign()` (`@next/next/no-location-assign-relative-destination`).

---

## 13. Deployment Blockers

1. **Offline-First Expectation vs. Production UI Disconnect**: Deploying today expecting end-users to create/edit/delete tasks, notes, or expenses offline in the browser will **fail** for real users because UI modules call online REST `fetch('/api/...')` instead of `hooks/useOffline*.ts` / Dexie + SW app-shell caching.
2. **Multi-Device Delete Consistency**: Without soft-delete tombstones (`deletedAt`/`deleted: true` retained for the sync window), synced multi-device clients will resurrect stale deleted records.
3. **Production Environment Prerequisites (Not Present in Repo)**: Requires valid MongoDB URI, 32+ char `SESSION_SECRET`, `TOTP_ENCRYPTION_KEY` (64 hex chars), `CRON_SECRET`, `SMTP_*` credentials, and VAPID push keys.
4. **No Automated Browser E2E Verification**: Before high-confidence release, run a real headless browser E2E pass (login → create task/note → heartbeat revocation `410` → offline disconnect → reconnect sync) against a staging database.

---

## 14. Final Production-Readiness Assessment

- **If positioned as an Online-First Personal Productivity App (with server-tested REST/Auth/Admin/Collaboration):** **CONDITIONAL GO** after resolving the remaining medium security hardening items (login enumeration, cron header+`safeCompare`, remaining `[id]` `ObjectId.isValid` guards, `proxy.ts` maintenance matcher) and running a staging browser E2E sanity pass.
- **If positioned as a Full Offline-First PWA:** **NO-GO (Blocked)** until `hooks/useOffline*.ts` are integrated into the production UI modules (plus adding `projectId`/`reminderAt` inputs), server deletes emit tombstones for `/api/sync/pull`, `public/sw.js` caches the `/app/*` shell appropriately, and Playwright/browser offline-reconnect tests verify all 10 offline requirements end-to-end.
