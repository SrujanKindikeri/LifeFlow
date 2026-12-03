# LifeFlow for Windows — Release, Auto-Update & Website Download Guide

**GitHub Repository:** `SrujanKindikeri/LifeFlow`  
**Release Workflow:** [`.github/workflows/windows-desktop-release.yml`](.github/workflows/windows-desktop-release.yml)  
**Website Release API:** [`app/api/desktop/release/route.ts`](app/api/desktop/release/route.ts) (`/api/desktop/release`)  
**Website Download UI:** [`components/desktop/WindowsDownloadSection.tsx`](components/desktop/WindowsDownloadSection.tsx) (`/download`, `/app/profile`)

---

## 1. GitHub Release Workflow

[`.github/workflows/windows-desktop-release.yml`](.github/workflows/windows-desktop-release.yml) builds and publishes offline-first Windows releases cleanly on `windows-latest`:

- **Triggers:**
  - Pushing a version tag matching `v*` (e.g. `v0.1.0`, `v0.2.0`)
  - Manual **Run workflow** (`workflow_dispatch`) with an optional `app_url` input (central backend URL for sync & auth)
- **Steps:**
  1. Checks out source and installs root + `desktop/` dependencies (`npm ci` and `npm --prefix desktop ci`).
  2. Runs unit, security, and offline-first E2E tests (`npx vitest run tests/windows-desktop.test.ts tests/offline-first-e2e.test.ts`).
  3. Resolves `LIFEFLOW_DESKTOP_URL` from workflow input `app_url` or repository variable `vars.LIFEFLOW_APP_URL` (zero hardcoded secrets).
  4. Runs `npm run desktop:dist` to compile Next.js standalone (`output: 'standalone'`), strip `.env*`/secrets, package `LifeFlow-Setup.exe` (`resources/app.asar` + `resources/standalone/`), `.blockmap`, and `latest.yml`.
  5. Uploads workflow artifacts and, on `v*` tags, creates the GitHub Release via `softprops/action-gh-release@v2`.

### Before Tagging Your First Public Release
1. Set your live central LifeFlow backend URL in GitHub **Settings -> Secrets and variables -> Actions -> Variables -> `LIFEFLOW_APP_URL`**.
2. Bump `"version"` in `package.json`, run `npm run desktop:prepare`, verify tests, commit, and push tag `vX.Y.Z`.

---

## 2. Website Download Integration

- **`GET /api/desktop/release`** ([`lib/desktopRelease.ts`](lib/desktopRelease.ts)) fetches the latest published release from `https://api.github.com/repos/SrujanKindikeri/LifeFlow/releases/latest` (with 5-minute caching and 4s timeout).
- **Real Asset Resolution:** Returns `browser_download_url`, tag version, `published_at` release date, and actual byte size (`fileSizeFormatted`) when published, or transparent fallback to `https://github.com/SrujanKindikeri/LifeFlow/releases` when unpublished.
- **Website Locations:** Dedicated [`/download`](app/download/page.tsx) page and [`/app/profile`](components/profile/ProfileClient.tsx) desktop card (cleanly separated from `/login`).

---

## 3. Auto-Update Mechanism (`electron-updater`)

- Configured in [`desktop/src/main.ts`](desktop/src/main.ts) with `provider: github`, `owner: SrujanKindikeri`, `repo: LifeFlow`.
- Checks automatically 8s after packaged launch (only when online and never blocking offline startup) and manually via **Help -> Check for Updates...** or **File -> Check for Updates...**, verifying SHA-512 & `.blockmap` integrity before applying updates while preserving `%APPDATA%\LifeFlow\` encrypted offline data.

---

## 4. Code Signing & Release Limitations

1. **Windows Code Signing Not Configured:** Neither local builds nor CI currently have an EV/OV Authenticode certificate (`CSC_LINK` / `CSC_KEY_PASSWORD`). Unsigned `LifeFlow-Setup.exe` downloads trigger a Windows SmartScreen prompt until a signing certificate is configured.
2. **Release Not Yet Tagged on GitHub:** No `v*` GitHub Release has been published during this session; `/api/desktop/release` reports `published: false` until a tag or release workflow runs.
