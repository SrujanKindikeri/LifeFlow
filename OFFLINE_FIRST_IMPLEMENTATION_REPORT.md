# LifeFlow — Offline-First Windows Desktop Implementation Report

**Architecture Version:** Electron `45.6.0` (bundled Node `24.23.0` / `node:sqlite` SQLite `3.54.1`) + Next.js `16.3.4` (`output: 'standalone'`) + Encrypted Local SQLite (`AES-256-GCM` + Windows DPAPI `safeStorage`) + Central MongoDB Backend Sync.

---

## 1. Summary of Architecture Delivered

1. **Zero UI/UX Changes:**
   - The desktop client launches the compiled Next.js standalone UI locally on `127.0.0.1` (`LIFEFLOW_DESKTOP_SHELL=1`) via Electron's bundled Node runtime (`ELECTRON_RUN_AS_NODE=1` in [`desktop/src/standaloneRunner.ts`](desktop/src/standaloneRunner.ts)).
   - Users experience the exact same LifeFlow Liquid Glass screens, navigation, typography, and client components whether offline or online.
2. **Offline-First Startup & Local Bridge Routing:**
   - [`proxy.ts`](proxy.ts), [`lib/session.ts`](lib/session.ts), [`lib/dashboard.ts`](lib/dashboard.ts), and [`lib/desktopBridge.ts`](lib/desktopBridge.ts) detect `LIFEFLOW_DESKTOP_SHELL=1` and route SSR auth/dashboard checks and `/api/*` requests directly to the main-process loopback bridge ([`desktop/src/localBridge.ts`](desktop/src/localBridge.ts)) authenticated by a per-launch CSPRNG bearer token (`LIFEFLOW_BRIDGE_TOKEN`), without requiring `MONGODB_URI`, `SESSION_SECRET`, or SMTP credentials locally.
   - Standard web deployments (`LIFEFLOW_DESKTOP_SHELL !== '1'`) bypass the desktop bridge and behave identically to before.
3. **Encrypted SQLite Local Store & Windows DPAPI Key Management:**
   - [`desktop/src/crypto.ts`](desktop/src/crypto.ts) generates a 256-bit master key sealed inside `%APPDATA%\LifeFlow\lifeflow-vault.key` via Electron `safeStorage` (Windows DPAPI).
   - [`desktop/src/sqliteStore.ts`](desktop/src/sqliteStore.ts) stores `desktop_sessions`, `entities`, `sync_outbox`, `sync_cursors`, `sync_conflicts`, `tombstones`, `notification_outbox`, `id_mappings`, and `kv_cache` in WAL mode with nested SQLite `SAVEPOINT` ACID transactions. Sensitive JSON payloads and upstream session cookies are encrypted at rest with `AES-256-GCM` (`v1:` envelope) and partitioned strictly by `user_id`.
4. **Offline Continuity & Session Security:**
   - Fresh login, signup, email verification, password recovery, and 2FA require internet connectivity and return `503` if offline.
   - Successful remote auth issues an `HttpOnly`, `SameSite=Lax` loopback session cookie (`lifeflow_desktop_sid`) while sealing the upstream session cookie inside encrypted SQLite (`14-day` offline grace window).
   - On reconnect, [`desktop/src/syncWorker.ts`](desktop/src/syncWorker.ts) verifies upstream session status (`GET /api/auth/me`) and immediately revokes the local session if expired or server-revoked (`401`/`403`).
   - Logout (`POST /api/auth/logout`) revokes the desktop session while preserving unsynced offline mutations under the user's encrypted namespace (unless explicit `clearOfflineData: true` is passed).
5. **Reconnection Sync, Foreign-Key ID Remapping, Conflicts, Tombstones & Gmail Outbox:**
   - **Web & Shared Sync Layer Updates:** Added [`models/TombstoneLog.ts`](models/TombstoneLog.ts), [`lib/sync/tombstones.ts`](lib/sync/tombstones.ts), [`lib/sync/syncHandlers.ts`](lib/sync/syncHandlers.ts), [`app/api/sync/notifications/route.ts`](app/api/sync/notifications/route.ts), and revision/tombstone tracking across [`models/MoneyRecord.ts`](models/MoneyRecord.ts), [`models/MoneyPayment.ts`](models/MoneyPayment.ts), [`models/Person.ts`](models/Person.ts), [`models/GroupBill.ts`](models/GroupBill.ts), [`app/api/sync/route.ts`](app/api/sync/route.ts), [`app/api/sync/pull/route.ts`](app/api/sync/pull/route.ts), [`lib/db/offline.ts`](lib/db/offline.ts), [`lib/sync/conflict.ts`](lib/sync/conflict.ts), [`lib/sync/engine.ts`](lib/sync/engine.ts), [`components/sync/SyncProvider.tsx`](components/sync/SyncProvider.tsx), and [`components/sync/ConflictResolutionModal.tsx`](components/sync/ConflictResolutionModal.tsx), plus REST tombstone hooks in all entity `[id]` delete routes.
   - **Dependency-Safe Batches & Remapping:** `DesktopSqliteStore.replaceLocalId` and `DesktopSyncWorker` swap `local_*` IDs to server `ObjectId`s sequentially across `Person -> MoneyRecord / GroupBill`, `MoneyRecord -> MoneyPayment`, `Project -> Note / Task / ProjectMessage`, `Habit -> HabitLog`, and `notification_outbox.entityId`.
   - **Non-Silent Financial Conflict Handling:** Revision mismatches on `moneyRecord`, `moneyPayment`, `groupBill`, `expense`, `subscription`, `person`, and core workspace items store explicit conflicts in `sync_conflicts` for `keep_local` / `keep_server` resolution rather than silently overwriting data.
   - **Persistent Gmail Notification Outbox:** Offline financial mutations queue notification intents in SQLite `notification_outbox` without client email addresses; upon reconnection and after parent financial entities resolve server IDs, `DesktopSyncWorker` dispatches `POST /api/sync/notifications` (`dedupKey: offline-outbox:<id>`), where the backend resolves verified DB user emails strictly by ID. Email failures are retried with exponential backoff and never roll back saved financial records.

---

## 2. Offline Module Support Matrix

| Module | Offline Read | Offline Create / Edit / Delete | Reconnect Sync & ID Mapping | Verified In |
| :--- | :--- | :--- | :--- | :--- |
| **Dashboard** | Full local SQLite aggregation | Updates dynamically from local SQLite | Syncs all underlying stores | `desktop/src/localBridge.ts` + runtime `200` check |
| **Money Tracking & Payments** | Live balances (`calcMoneyBalance`, `deriveMoneyStatus`) & summary | Atomic create, additional amounts, partial/full payments, edits, deletes | `local_*` `MoneyRecord` & `MoneyPayment` remapped + Gmail outbox flushed | `tests/offline-first-e2e.test.ts` + runtime check |
| **People Management** | Directory + live Money & Group Bill totals | Offline manual Person create, edit, delete propagating live names cleanly | Preserves IDs across `MoneyRecord` & `GroupBill`; LifeFlow ID lookup requires online | `tests/offline-first-e2e.test.ts` |
| **Expenses & Group Bills** | Filtered expenses, calendar, bills, and per-person split summary | Expense CRUD + paise-exact Group Bill splits & settlements | Full push/pull, tombstones, non-silent conflict checks | `tests/offline-first-e2e.test.ts` |
| **Notes & Reminders** | List, pinned, archived, project filter, search | Create, edit, project link, reminder metadata, delete | Full push/pull + `projectId` remapping + tombstones | `tests/offline-first-e2e.test.ts` + packaged runtime check |
| **Tasks** | Status/completed, priority, project, search filters | Create, edit, completion toggle (`completed: boolean`), delete | Preserves `completed` state coalesced prior to sync + tombstones | `tests/offline-first-e2e.test.ts` |
| **Habits & Logs** | Habits list + daily completion status & dashboard streaks | Habit CRUD + daily habit check/uncheck logs | `habitId` `local_*` -> `serverId` cascade + tombstones | `tests/offline-first-e2e.test.ts` |
| **Projects & Project Chat** | Project details, linked notes/tasks, chronological messages | Create/edit/delete project + send chat messages offline | `projectId` `local_*` -> `serverId` remapped across tasks/notes/messages | `tests/offline-first-e2e.test.ts` |
| **Subscriptions** | Active list + computed monthly/yearly recurring totals | Create, update, delete subscription records | Synced safely without running billing cron client-side | `tests/offline-first-e2e.test.ts` |
| **Profile & Settings** | Local merged user profile (`name`, `currency`, `timezone`, `appearancePreferences`, alerts) | Offline profile & appearance edits persisted & queued | Syncs profile settings safely on reconnect; password changes require online | `tests/offline-first-e2e.test.ts` |
| **Auth / 2FA / Password Reset / Receipts OCR** | Existing session stays active offline; protected routes require desktop session | Sign-in, signup, email OTP/2FA, password reset, LifeFlow ID verification blocked offline (`503`) | Remote session validated on reconnect (`401`/`403` revokes immediately) | `tests/offline-first-e2e.test.ts` |

---

## 3. Installer & Secret-Hygiene Verification

- Packaging configuration ([`electron-builder.yml`](electron-builder.yml)), [`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs), and [`scripts/electron-after-pack.cjs`](scripts/electron-after-pack.cjs) produce `dist-desktop/LifeFlow-Setup.exe` (`139,067,077` bytes), `dist-desktop/LifeFlow-Setup.exe.blockmap` (`147,138` bytes), and `dist-desktop/latest.yml` (`333` bytes).
- Direct inspection of `dist-desktop/LifeFlow-Setup.exe` (via `7za.exe`), `dist-desktop/win-unpacked/resources/app.asar` (via `@electron/asar`), and `dist-desktop/win-unpacked/resources/standalone` verified **0 `.env*`, `.pem`, `.db`, or `.key` files** and **0 hardcoded `mongodb+srv://`, `SESSION_SECRET=`, or `SMTP_PASSWORD=` values**.
