# LifeFlow — Offline-First Test & Verification Report

All checks below were executed after code implementation cleanly inside the project workspace on Windows.

---

## 1. Automated Verification Results

| Check | Command | Outcome | Details |
| :--- | :--- | :--- | :--- |
| **Root TypeScript Check** | `npm run typecheck` | **PASS** | `tsc --noEmit` exited with code `0` (`0` errors) |
| **Desktop TypeScript Check** | `npx tsc -p desktop/tsconfig.json --noEmit` | **PASS** | Compiled all Electron main-process & SQLite modules (`0` errors) |
| **ESLint Check** | `npm run lint` | **PASS** | Exited with code `0` (`0` errors; `1` pre-existing warning in `app/(auth)/verify-email/page.tsx`) |
| **Full Vitest Suite** | `npm test` (`vitest --run`) | **PASS** | **21/21 test files passed** — **845 passed \| 10 skipped (855 total)**, `0` failures. *(The 10 skipped items are pre-existing Dexie jsdom TODO stubs in `tests/offline-sync.test.ts` under Vitest's `node` environment; `tests/offline-idb.test.ts` runs 11/11 browser-idb tests and passes.)* |
| **Offline-First Desktop E2E Suite** | `npx vitest run tests/offline-first-e2e.test.ts` (included in `npm test`) | **PASS** | **3/3 E2E suites passed** against real encrypted `node:sqlite`, `DesktopLocalBridge`, `DesktopSyncWorker`, `mongodb-memory-server`, and real `/api/sync*` route handlers covering Scenarios 1–7 (offline restarts, all 9 modules, ID remapping, Gmail notification outbox + SMTP failure isolation, non-silent conflict resolution, backoff retries, deletion tombstones, AES-256-GCM ciphertext verification, multi-user isolation, remote revocation, and logout safety) |
| **Packaged App Offline Runtime Test** | `node` spawning `dist-desktop/win-unpacked/LifeFlow.exe` (`ELECTRON_RUN_AS_NODE=1`) + `resources/standalone/server.js` with `LIFEFLOW_REMOTE_URL=http://127.0.0.1:39999` | **PASS** | Verified `GET /login` (`200`), unauthenticated `/app/dashboard` (`307 -> /login`), authenticated offline SSR (`200`) across all 10 routes (`/app/dashboard`, `/app/notes`, `/app/tasks`, `/app/habits`, `/app/expenses`, `/app/money`, `/app/people`, `/app/projects`, `/app/subscriptions`, `/app/profile`), and end-to-end `POST /api/notes` (`201`) -> `GET /api/notes` (`1` record persisted in SQLite via `proxy.ts` + `DesktopLocalBridge`) |
| **NSIS Installer Build & Integrity Audit** | `npm run desktop:dist` + `7za.exe` + `@electron/asar` | **PASS** | Built `dist-desktop/LifeFlow-Setup.exe` (`139,067,077` bytes), `.blockmap` (`147,138` bytes), `latest.yml` (`333` bytes); verified `LifeFlow.exe`, `resources/app.asar` (269 entries), `resources/standalone/server.js`, and `resources/standalone/node_modules/next/package.json` inside `LifeFlow-Setup.exe` with `0` `.env*` files and `0` hardcoded secret matches |

---

## 2. Real Bugs Caught & Fixed During E2E + Packaging Verification

1. **Nested SQLite Transaction Crash (`sqliteStore.ts`):** `LocalBridge` compound financial handlers invoked `queueLocalMutation()` inside an outer `withTransaction()`, triggering `cannot start a transaction within a transaction`. Resolved by implementing savepoint-based re-entrant `withTransaction` (`BEGIN IMMEDIATE` at depth `0`, `SAVEPOINT sp_<n>` for nested calls).
2. **Sync Push Field Name Mismatch (`syncWorker.ts` -> `/api/sync`):** Desktop push worker originally sent `operation` / `baseRevision` while `app/api/sync/route.ts` expected `op` / `serverRevision`, and conflict snapshots checked `serverData` instead of `serverRecord`. Fixed in `desktop/src/syncWorker.ts`.
3. **Mongoose `_id` Validation Error on Offline `Project` & `Subscription` Creates (`syncWorker.ts` & `app/api/sync/route.ts`):** Passing `local_*` `_id` inside create payloads caused Mongoose `Cast to ObjectId failed`. Fixed via `sanitizeSyncPayload` on desktop push and payload stripping in `applyProject` / `applySubscription`.
4. **HabitLog Foreign-Key & Coalesced Task `completed` Flag:** Added `habit` -> `habitLog` `local_*` ID remapping across SQLite & outbox, updated desktop Task handlers/dashboard to match `completed: boolean`, and extended `applyTask` `create` schema in `app/api/sync/route.ts` so tasks completed offline before syncing retain `completed: true`.
5. **Notification Outbox Schema & Concurrent Session Sync Lock:** Aligned desktop notification batch payload (`notifications`, canonical `eventType`, resolved `recipientPersonId`, `duplicate` handling) with `app/api/sync/notifications/route.ts`, and keyed `inFlightBySid` by resolved session SID.
6. **`electron-builder` `node_modules` Stripping & Cold Next.js Boot Timeout:** `electron-builder` stripped `node_modules/` from `extraResources` (`resources/standalone/node_modules`). Resolved via [`scripts/electron-after-pack.cjs`](scripts/electron-after-pack.cjs) (`afterPack` hook copying pruned standalone `node_modules` without `.env*`/secrets) and increased `waitForServerReady()` timeout in [`desktop/src/standaloneRunner.ts`](desktop/src/standaloneRunner.ts) to accommodate initial cold proxy load (`60s`).

---

## 3. Scope Notes / Honest Limitations

- Unattended interactive GUI clicking through the Windows NSIS wizard (`oneClick: false`) and manual clicking in a visible Electron Chromium window were not performed automatically (`LifeFlow-Setup.exe` waited when invoked silently without `/currentuser`); installer archive contents (`7za.exe`), packaged `LifeFlow.exe` runtime + Next.js standalone startup, SSR pages, loopback proxy, and SQLite CRUD were verified programmatically instead.
- All 3 scenarios in `tests/offline-first-e2e.test.ts` run `DesktopLocalBridge` + `DesktopSyncWorker` against an in-process HTTP gateway forwarding to real Next.js App Router handlers (`sync`, `pull`, `notifications`) and `mongodb-memory-server`, with `@/lib/notifications` (`getNotificationService`) mocked to inspect dispatched recipients safely without hitting an external Gmail SMTP server.
