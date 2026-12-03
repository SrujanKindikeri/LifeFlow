# LifeFlow — Offline-First Windows Desktop Implementation Audit

**Audit Date:** 2026-12-02  
**Repository:** `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main`  
**Stack:** Next.js `16.3.4`, React `19.2.8`, TypeScript, MongoDB/Mongoose `9.9.5`, Dexie `4.4.6`, Electron `45.6.0` (Node `24.23.0` with built-in SQLite `3.54.1`)

---

## 1. Existing Offline Capabilities

1. **Web IndexedDB Schema (`lib/db/offline.ts`):**
   - Dexie (`lifeflow_offline` v1) defines per-user tables scoped by `clientUserId` for `notes`, `tasks`, `habits`, `habitLogs`, `expenses`, `subscriptions`, `projects`, `outbox`, `cursors`, and `conflicts`.
   - Includes `clearUserData(clientUserId)` and `countPendingOps(clientUserId)`.
2. **Client Sync Engine & Helpers (`lib/sync/`):**
   - `lib/sync/outbox.ts`: UUID `mutationId` idempotency keys, FIFO `getDueOperations()`, exponential backoff + jitter (`calcRetryAfter`, max 8 attempts), `markSyncing()` 60s lock, `unlockOperations()`, `acknowledgeOperation()`.
   - `lib/sync/engine.ts`: Push-before-pull cycle (`PUSH_BATCH_SIZE = 30`, `PULL_PAGE_SIZE = 100`, `MIN_SYNC_INTERVAL = 5000`), causal ordering guard for `local_*` creates before follow-up updates/deletes, `replaceLocalId()`, `online`/`offline`/`visibilitychange`/`focus` listeners.
   - `lib/sync/conflict.ts`: Entity-specific conflict resolution (`note` -> conflict copy for manual choice; `task`/`project` -> field-level merge or escalate; `habit`/`habitLog`/`expense`/`subscription` -> server-wins) and `applyConflictResolution()`.
   - `lib/sync/account-guard.ts`: `sessionStorage` active user check (`checkAccountScope`), `checkLogoutSafety(userId)`, `wipeLocalData(userId)`.
3. **Sync API Routes (`app/api/sync/route.ts`, `app/api/sync/pull/route.ts`):**
   - `POST /api/sync` handles `create`/`update`/`delete` for `note`, `task`, `habit`, `habitLog`, `expense`, `subscription`, `project` using `requireAuth()`, Zod validation, `lastMutationId` idempotency, and `serverRevision` optimistic concurrency.
   - `GET /api/sync/pull` performs `updatedAt > since` cursor pagination scoped by `{ userId }`.
4. **Disconnected Hooks & Existing Sync UI (`hooks/`, `components/sync/`):**
   - `hooks/useOffline{Notes,Tasks,Habits,Expenses,Subscriptions,Projects}.ts` and `hooks/useSync.ts` exist.
   - `components/sync/SyncProvider.tsx` initializes `initSyncEngine(userId)` inside `app/app/layout.tsx`.
   - `components/sync/ConflictResolutionModal.tsx` (`ClientConflictBridge`) and `ProfileClient.tsx` Data Sync section (`useSync()`) reuse Liquid Glass styling.
5. **PWA App Shell (`public/sw.js`):**
   - Caches `/offline` and immutable production `/_next/static/*` assets.
6. **Electron Desktop Container (`desktop/`):**
   - Hardened `BrowserWindow` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, `persist:lifeflow` partition) + NSIS installer (`electron-builder.yml`).
   - Built-in Node `24.23.0` inside Electron `45.6.0` includes native `node:sqlite` (`SQLite 3.54.1`) with zero external C++ build requirements.

---

## 2. Missing Offline Capabilities

1. **Desktop Cannot Open or Render Offline:**
   - `desktop/src/main.ts` loads the remote `NEXT_PUBLIC_APP_URL` directly via `loadURL(...)`. Without network connectivity, Electron immediately fails into `desktop/assets/offline.html` and cannot render `/login`, `/app/dashboard`, or any module.
   - `.next/standalone` (`66.8 MB` already configured via `output: 'standalone'`) is not bundled inside the Windows installer.
2. **No SQLite Storage Layer on Windows Desktop:**
   - Desktop relies only on Chromium IndexedDB/remote server; no SQLite database, encrypted local cache, transactional financial write path, or persistent offline auth session exists on disk.
3. **Offline UI Hooks Are Disconnected from Production Pages:**
   - `git grep` confirmed zero pages or components import `hooks/useOfflineNotes.ts`, `hooks/useOfflineTasks.ts`, `hooks/useOfflineHabits.ts`, `hooks/useOfflineExpenses.ts`, `hooks/useOfflineSubscriptions.ts`, or `hooks/useOfflineProjects.ts`. All UI modules issue live `fetch('/api/...')` calls directly.
4. **6 Modules Completely Missing from Sync & Offline Storage:**
   - **Money Tracking:** `MoneyRecord`, `MoneyRecord.additionalAmounts`, and `MoneyPayment` are absent from `types/sync.ts`, `lib/db/offline.ts`, `/api/sync`, and `/api/sync/pull`.
   - **People Directory:** `Person` (`manual` and `lifeflow` contacts, `linkedLifeFlowId`, `linkedUserId`) is missing from sync.
   - **Group Bills:** `GroupBill` (participants, items, split modes, custom splits, settlements) is missing from sync.
   - **Project Chat:** `ProjectMessage` queuing (`idempotencyKey`) is missing from offline sync.
   - **Profile & Settings:** Appearance, timezone, currency, and notification preferences lack offline storage/sync.
   - **Gmail Notification Outbox:** No persistent client/desktop notification outbox exists to queue ID-based notifications for offline financial events and deliver them after sync confirmation.
5. **No Offline Authentication Continuity on Desktop:**
   - `app/app/layout.tsx` child routes call server-side `requireAuth()` (which calls `connectDB()` -> `MONGODB_URI`) on every navigation. Without MongoDB or network, SSR routes throw or redirect to `/login`.

---

## 3. Existing Synchronization Problems

1. **Missing Deletion Tombstones (`TombstoneLog`):**
   - `POST /api/sync` (`Note.findOneAndDelete`, `Task.findOneAndDelete`, etc.) and normal REST `DELETE /api/*/[id]` handlers hard-delete records from MongoDB.
   - `GET /api/sync/pull` comments note: *"A future improvement is a dedicated TombstoneLog collection"*. Because hard-deleted documents leave no tombstone, other devices or offline clients never learn about deletions, leaving stale items or causing deleted items to reappear if edited concurrently.
2. **No Periodic Background Sync Interval in `lib/sync/engine.ts`:**
   - `engine.ts` syncs on initial load (after 2s), `online`, `visibilitychange`, and `focus`, but lacks a background interval timer while active.
3. **Financial Conflict Rule in `lib/sync/conflict.ts`:**
   - Currently `applyServerWins` overwrites local `expense` / `subscription` conflicts automatically without creating a user-visible `ConflictRecord` in `db.conflicts` for `ConflictResolutionModal` review (violating *"Never silently overwrite financial records"*).
4. **No Multi-Entity Transaction Grouping for Related Financial Operations:**
   - Recording a `MoneyPayment` offline updates `MoneyRecord.status`/`remainingMinor`, creates `MoneyPayment`, and queues a Gmail notification; without transactional SQLite grouping and dependent `local_*` ID remapping, partial failures could corrupt balances or send notifications for rejected/unpersisted payments.

---

## 4. Security Risks

1. **Unencrypted Client Data on Shared Windows Machines (Web IndexedDB):**
   - As documented in `lib/sync/account-guard.ts`, browser IndexedDB is unencrypted at rest. On desktop, SQLite financial records, personal notes, and cached session state must be encrypted at rest using **Windows DPAPI (`Electron.safeStorage`) + AES-256-GCM**.
2. **Stale / Revoked Session Bypass Risk Offline:**
   - Offline desktop sessions must only allow previously authenticated accounts (never new unverified accounts), enforce bounded offline lifetime, keep raw remote cookies/tokens strictly inside Electron Main Process (never exposed to renderer JS or `window`), and validate revocation/expiry immediately upon reconnecting.
3. **Secret Leakage Risk During Standalone Packaging:**
   - `.next/standalone` must NEVER bundle `.env*`, `MONGODB_URI`, `SESSION_SECRET`, `SMTP_PASSWORD`, or `TOTP_ENCRYPTION_KEY`.
4. **Unsafe Email Notification Trust Boundary:**
   - Offline notification outbox items must store only stable recipient IDs (`personId` / `linkedUserId`), event metadata, and deduplication `notificationId` — never trusting client-supplied recipient emails and never storing SMTP credentials locally.

---

## 5. Module-by-Module Implementation Requirements

| Module | Required Offline & Sync Capabilities |
| :--- | :--- |
| **Money Tracking** | Persist `MoneyRecord` + `additionalAmounts` + `MoneyPayment` in SQLite (and Dexie metadata); offline create, edit, add-amount, record/edit/delete payment, compute `totalAmountMinor`/`paidMinor`/`remainingMinor`/`status` transactionally; push via `/api/sync` with `mutationId` + `serverRevision`; queue Gmail notification outbox safely. |
| **People Directory** | Cache & edit `Person` records locally preserving canonical `_id`, `userId`, `lifeFlowId`, `linkedUserId`, `linkedLifeFlowId`, `source`; reject unauthorized `lifeflow` email changes; remap `local_*` person IDs to Mongo `_id` across Money Records, Group Bills, and notification outbox upon sync. |
| **Expenses & Group Bills** | Persist personal `Expense` records + `GroupBill` records locally; offline create/edit/delete personal expenses, create/edit/settle/delete `GroupBill` preserving split math (`lib/billCalculator.ts`), aggregate People Summary locally, and sync with conflict checks. |
| **Notes** | Offline create, edit, pin/archive, tags, `reminderAt`, `projectId`, delete (with tombstone) using conflict-copy resolution so content is never lost. |
| **Tasks** | Offline create, edit, complete/reopen, priority, `dueDate`/`dueTime`, `recurring`, `projectId`, delete (with tombstone) with field-level merge/conflict flagging. |
| **Habits** | Offline view habits & completion logs, toggle completions (`HabitLog` deduplicated by `(habitId, date)`), create/edit/delete habits and preserve streak/history views. |
| **Projects & Chat** | Offline view/create/edit `Project` records + project tasks/notes association; cache `ProjectMessage` timeline and queue offline chat messages (`idempotencyKey`) for delivery on reconnection. |
| **Subscriptions** | Offline view/create/edit/pause/cancel/delete `Subscription` records while preserving `amountMinor`, `billingCycle`, `nextBillingDate`, and flagging conflicts explicitly instead of silent overwrite. |
| **Profile & Settings** | Cache user profile (`name`, `publicId`, masked/own email, `currency`, `timezone`, `appearancePreferences`, `notificationPreferences`); apply safe settings changes offline cleanly (`useAppearance` + `localStorage` + queued backend sync). |

---

## 6. Proposed Architecture

1. **Zero-Redesign Local UI Host in Electron (`.next/standalone` + `ELECTRON_RUN_AS_NODE=1`):**
   - Package compiled `.next/standalone` + `.next/static` + `public` inside `LifeFlow-Setup.exe` (excluding all `.env*` files, DB URIs, and SMTP secrets).
   - Electron spawns the local Next.js standalone UI server on `127.0.0.1:<uiPort>` with `LIFEFLOW_DESKTOP_SHELL=1` (no external Node.js or MongoDB needed).
   - `BrowserWindow` loads `http://127.0.0.1:<uiPort>`, preserving 100% of LifeFlow's React components, Liquid Glass styling, routing, animations, and UX offline & online.
2. **Main-Process Local Bridge + Encrypted SQLite Store (`node:sqlite` + DPAPI + AES-256-GCM):**
   - Electron Main Process owns `%APPDATA%/LifeFlow/lifeflow.db` (`SQLite 3.54.1` WAL mode) with ACID transactions.
   - Master encryption key is sealed via Windows DPAPI (`safeStorage`) so financial records, notes, messages, and cached session tokens (`lifeflow_session` cookie) are AES-256-GCM encrypted at rest and never exposed to renderer JS.
   - Local Bridge HTTP server on `127.0.0.1:<bridgePort>` (secured via per-launch CSPRNG bearer token passed only in server child process env) handles `/api/*` requests when `LIFEFLOW_DESKTOP_SHELL=1`, as well as server-component `requireAuth()` & `getDashboardData()` reads.
3. **Central MongoDB Sync + Tombstones + Gmail Notification Outbox:**
   - Extend `models/TombstoneLog.ts`, `app/api/sync/route.ts`, `app/api/sync/pull/route.ts`, and existing REST `DELETE` routes so all entity types sync deltas and deletions cleanly.
   - Add `POST /api/sync/notifications` on the backend to process queued notification outbox entries strictly after parent financial mutations succeed, resolving verified DB emails on the server via canonical IDs.
   - Desktop Sync Worker runs on startup, reconnection (`online`), focus, background interval (30s), and manual trigger; updates existing `SyncStatusBar` / `ProfileClient` Data Sync UI & `ConflictResolutionModal` cleanly.

---

## 7. Files That Need Modification / Creation

- **Backend Sync, Tombstones & Notification Outbox:**
  - `models/TombstoneLog.ts` *(new)*, `lib/sync/tombstones.ts` *(new)*
  - `models/MoneyRecord.ts`, `models/MoneyPayment.ts`, `models/Person.ts`, `models/GroupBill.ts`, `models/Expense.ts`, `models/Note.ts`, `models/Task.ts`, `models/Habit.ts`, `models/HabitLog.ts`, `models/Project.ts`, `models/Subscription.ts` (ensure `serverRevision` / `lastMutationId` parity + tombstone emission on deletes)
  - `app/api/{notes,tasks,habits,expenses,group-bills,money-records,people,projects,subscriptions}/[id]/route.ts` (record tombstones & bump `serverRevision` cleanly)
  - `app/api/sync/route.ts`, `app/api/sync/pull/route.ts`, `app/api/sync/notifications/route.ts` *(new)*
- **Shared Types, Web Sync Engine & Desktop Shell Bridge:**
  - `types/sync.ts`, `lib/db/offline.ts`, `lib/sync/outbox.ts`, `lib/sync/conflict.ts`, `lib/sync/engine.ts`, `components/sync/ConflictResolutionModal.tsx`, `components/sync/SyncProvider.tsx`, `hooks/useSync.ts`
  - `lib/desktopShell.ts` *(new)*, `lib/session.ts`, `lib/dashboard.ts`, `proxy.ts` (local desktop bridge hooks active ONLY when `LIFEFLOW_DESKTOP_SHELL=1`)
- **Electron Desktop SQLite, Sync Worker, Security & Packaging:**
  - `desktop/src/crypto.ts` *(new)*, `desktop/src/sqliteStore.ts` *(new)*, `desktop/src/localBridge.ts` *(new)*, `desktop/src/syncWorker.ts` *(new)*, `desktop/src/main.ts`, `desktop/src/config.ts`, `desktop/src/security.ts`
  - `scripts/prepare-desktop.mjs`, `scripts/desktop-build.mjs`, `electron-builder.yml`, `.github/workflows/windows-desktop-release.yml`
- **Tests & Documentation:**
  - `tests/offline-first-e2e.test.ts` *(new — sync, tombstones, financial transactions, conflicts, notification outbox, SQLite encryption/isolation, desktop bridge tests)*
  - `WINDOWS_DESKTOP_SETUP.md`, `WINDOWS_DESKTOP_BUILD.md`, `WINDOWS_DESKTOP_RELEASE.md`, `OFFLINE_FIRST_IMPLEMENTATION_REPORT.md`, `OFFLINE_FIRST_TEST_REPORT.md`
