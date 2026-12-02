# LifeFlow for Windows — Setup & Development Guide

**Architecture:** Online-only Electron (`45.6.0`) desktop shell wrapping the live LifeFlow Next.js (`16.3.4`) web application and central MongoDB backend.

---

## 1. Architecture Overview

- **UI & Business Logic:** Served live from the deployed LifeFlow Next.js website (`NEXT_PUBLIC_APP_URL` / `LIFEFLOW_DESKTOP_URL`). No frontend pages or backend APIs are duplicated inside Electron.
- **Central Database:** Existing MongoDB / Atlas database accessed solely by the Next.js backend. Zero database connection strings, `SESSION_SECRET`, or SMTP credentials are ever bundled into the desktop app.
- **Persistent Session:** Uses Chromium partition `persist:lifeflow` (`desktop/src/security.ts`) so `httpOnly` `lifeflow_session` cookies persist across desktop closes/reopens while honoring server-side idle and absolute session timeouts (`lib/session.ts`).
- **Online-Only Behavior:** If connectivity is lost or the server is unreachable on load, `desktop/src/main.ts` intercepts `did-fail-load` and renders `desktop/assets/offline.html` with a **Retry Connection** action (`Ctrl+R`) without queuing fake offline saves. Inside Electron (`LifeFlowDesktop` user-agent marker), `components/notifications/PushRegistrar.tsx` also unregisters and skips PWA offline service-worker shell caching.

---

## 2. Security Configuration

Configured in [`desktop/src/security.ts`](desktop/src/security.ts) and [`desktop/src/main.ts`](desktop/src/main.ts):

- `contextIsolation: true`
- `nodeIntegration: false`
- `nodeIntegrationInWorker: false`
- `nodeIntegrationInSubFrames: false`
- `sandbox: true`
- `webSecurity: true`
- `allowRunningInsecureContent: false`
- `webviewTag: false`
- Zero Node.js or Electron APIs exposed in [`desktop/src/preload.ts`](desktop/src/preload.ts).
- Strict navigation policy (`classifyNavigationTarget`): only the configured LifeFlow `origin` navigates inside the app window; safe `https:` / `http:` / `mailto:` external links open in the user's default OS browser via `shell.openExternal`; unsafe schemes (`javascript:`, `data:`, `file:`, etc.) are blocked.
- Strict permission handler allowing only `clipboard-read`, `clipboard-sanitized-write`, and `notifications` while denying camera, microphone, and geolocation.

---

## 3. Local Development Setup

### Prerequisites
- Node.js 20+ (tested on Node 22 / Windows)
- Root and desktop dependencies installed:

```bash
npm install
npm --prefix desktop install
```

### Target URL Resolution
[`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs) and [`desktop/src/config.ts`](desktop/src/config.ts) resolve the target URL in order:
1. `LIFEFLOW_DESKTOP_URL` environment variable
2. `NEXT_PUBLIC_APP_URL` environment variable or `.env.local`
3. Default fallback `http://localhost:3000`

### Running Locally in Development
Start the Next.js server in terminal 1:

```bash
npm run dev
```

Launch the Electron desktop client in terminal 2:

```bash
npm run desktop:dev
```

To point development testing at a remote staging/production deployment without changing `.env.local`:

```powershell
$env:LIFEFLOW_DESKTOP_URL = "https://your-lifeflow-domain.example.com"
npm run desktop:dev
```

---

## 4. Known Limitations

1. **No Hardcoded Cloud Domain in Repo:** `.env.local` currently specifies `NEXT_PUBLIC_APP_URL=http://localhost:3000`. Production desktop installers must be built with `LIFEFLOW_DESKTOP_URL` (or GitHub Actions repository variable `vars.LIFEFLOW_APP_URL`) set to your live HTTPS LifeFlow deployment URL.
2. **Online-Only Client:** Desktop requires network connectivity to the LifeFlow server; when unreachable, it shows the retry screen instead of operating offline.
