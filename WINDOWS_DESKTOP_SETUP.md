# LifeFlow for Windows — Setup & Development Guide

**Architecture:** Complete offline-first Electron (`45.6.0`) desktop application running the existing LifeFlow Next.js (`16.3.4`) standalone UI locally on loopback paired with an encrypted local SQLite database (`node:sqlite` + Windows DPAPI `safeStorage` AES-256-GCM) and automatic bi-directional sync to the central LifeFlow website & MongoDB backend.

---

## 1. Architecture Overview

- **Exact Website UI & UX Locally Offline:** Bundled `.next/standalone` server launched via Electron's embedded Node runtime (`ELECTRON_RUN_AS_NODE=1`) on `127.0.0.1` with `LIFEFLOW_DESKTOP_SHELL=1`. No redesigned screens or duplicated business UI exist.
- **Zero Secrets Bundled:** Zero `MONGODB_URI`, `SESSION_SECRET`, `ADMIN_SESSION_SECRET`, SMTP passwords, or `.env*` files are ever packaged inside `LifeFlow-Setup.exe`, `app.asar`, or `resources/standalone`.
- **Encrypted Local SQLite + Windows DPAPI Keyring:**
  - [`desktop/src/crypto.ts`](desktop/src/crypto.ts) seals a per-installation 256-bit master key in `%APPDATA%\LifeFlow\lifeflow-vault.key` using Electron `safeStorage` (Windows DPAPI).
  - [`desktop/src/sqliteStore.ts`](desktop/src/sqliteStore.ts) stores offline entities, sync outbox mutations, deletion tombstones, conflict snapshots, session bindings, and the Gmail notification outbox inside `%APPDATA%\LifeFlow\lifeflow-offline.db` encrypted with AES-256-GCM and strictly isolated per `user_id`.
- **Offline Auth & Revocation Continuity:**
  - New logins, sign-ups, 2FA verification, and password resets require live connectivity (`localBridge.ts` proxies auth to the central server and issues a random `HttpOnly` loopback cookie `lifeflow_desktop_sid`, keeping the upstream session cookie encrypted at rest).
  - Previously authenticated accounts continue working seamlessly across offline restarts within the configured offline continuity window (`14 days`). On reconnect, [`desktop/src/syncWorker.ts`](desktop/src/syncWorker.ts) verifies upstream session status and immediately revokes the local session if expired or server-revoked.
- **Background & Reconnection Sync:**
  - Synchronizes startup, window focus, manual trigger (`Ctrl+Shift+S` or Sync status indicator), and 30-second periodic intervals.
  - Resolves client-generated `local_*` IDs to real MongoDB `ObjectId`s sequentially across dependent children (`Person -> MoneyRecord -> MoneyPayment`, `Project -> Note / Task / ProjectMessage`, `Habit -> HabitLog`, `Person -> GroupBill`).
  - Flushes the Gmail notification outbox (`POST /api/sync/notifications`) strictly via server-side ID lookup after parent financial records synchronize, ensuring email errors never roll back saved financial data.
  - Detects server revision conflicts explicitly without silent overwrites (`sync_conflicts` UI resolution).

---

## 2. Security Configuration

Configured in [`desktop/src/security.ts`](desktop/src/security.ts), [`desktop/src/main.ts`](desktop/src/main.ts), [`desktop/src/standaloneRunner.ts`](desktop/src/standaloneRunner.ts), and [`desktop/src/localBridge.ts`](desktop/src/localBridge.ts):

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, `webviewTag: false`
- Zero Node.js or Electron APIs exposed in [`desktop/src/preload.ts`](desktop/src/preload.ts)
- Per-launch CSPRNG `Bearer` authentication (`LIFEFLOW_BRIDGE_TOKEN`) protecting the internal loopback SQLite bridge
- Sanitized child environment (`MONGODB_URI`, `SESSION_SECRET`, `SMTP_PASSWORD`, etc. stripped before spawning local Next.js standalone)
- Strict internal origin navigation (`classifyNavigationTarget`) confining the app window to the local UI origin while opening safe external `http(s):` / `mailto:` links in the OS browser

---

## 3. Local Development Setup

### Prerequisites
- Node.js 24+ (or 20+ for Next.js; Electron `45.6.0` bundles Node `24.23.0` with `node:sqlite`)
- Root and desktop dependencies installed:

```bash
npm install
npm --prefix desktop install
```

### Target Remote Backend URL Resolution
[`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs) and [`desktop/src/config.ts`](desktop/src/config.ts) resolve the upstream central LifeFlow server URL in order:
1. `LIFEFLOW_REMOTE_URL` environment variable (runtime override)
2. `LIFEFLOW_DESKTOP_URL` environment variable
3. `NEXT_PUBLIC_APP_URL` environment variable or `.env.local`
4. Default fallback `http://localhost:3000`

### Running Locally in Development
Prepare the standalone + desktop bundle and launch Electron:

```bash
npm run desktop:prepare
npm run desktop:dev
```

(Or set `LIFEFLOW_REMOTE_DEV_MODE=1` if you explicitly want Electron to load `npm run dev` on `http://localhost:3000` instead of the local standalone shell.)
