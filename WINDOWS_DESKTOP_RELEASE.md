# LifeFlow for Windows — Release, Auto-Update & Website Download Guide

**GitHub Repository:** `SrujanKindikeri/LifeFlow`  
**Release Workflow:** [`.github/workflows/windows-desktop-release.yml`](.github/workflows/windows-desktop-release.yml)  
**Website Release API:** [`app/api/desktop/release/route.ts`](app/api/desktop/release/route.ts) (`/api/desktop/release`)  
**Website Download UI:** [`components/desktop/WindowsDownloadSection.tsx`](components/desktop/WindowsDownloadSection.tsx) (`/download`, `/login`, `/app/profile`)

---

## 1. GitHub Release Workflow

[`.github/workflows/windows-desktop-release.yml`](.github/workflows/windows-desktop-release.yml) builds and publishes Windows releases cleanly on `windows-latest`:

- **Triggers:**
  - Pushing a version tag matching `v*` (e.g. `v0.1.0`, `v0.2.0`)
  - Manual **Run workflow** (`workflow_dispatch`) with an optional `app_url` input
- **Steps:**
  1. Checks out source and installs root + `desktop/` dependencies (`npm ci` and `npm --prefix desktop ci`).
  2. Runs desktop unit & security tests (`npx vitest run tests/windows-desktop.test.ts`).
  3. Resolves `LIFEFLOW_DESKTOP_URL` from workflow input `app_url` or repository variable `vars.LIFEFLOW_APP_URL` (never hardcoded secrets).
  4. Runs `npm run desktop:dist` to build `dist-desktop/LifeFlow-Setup.exe`, `dist-desktop/LifeFlow-Setup.exe.blockmap`, and `dist-desktop/latest.yml`.
  5. Uploads workflow artifacts and, on `v*` tags, creates the GitHub Release via `softprops/action-gh-release@v2` with auto-generated release notes and attached assets.

### Before Tagging Your First Public Release
1. Set your live deployment URL in GitHub **Settings -> Secrets and variables -> Actions -> Variables -> `LIFEFLOW_APP_URL`** (e.g. `https://your-lifeflow-domain`).
2. Bump `"version"` in `package.json` and run `npm run desktop:prepare` (which syncs `desktop/package.json`), commit, and push tag `vX.Y.Z`:
   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

---

## 2. Website Download Integration

- **`GET /api/desktop/release`** ([`lib/desktopRelease.ts`](lib/desktopRelease.ts)) fetches the latest published release from `https://api.github.com/repos/SrujanKindikeri/LifeFlow/releases/latest` (with 5-minute caching and 4s timeout).
- **Real Asset Resolution:**
  - When a GitHub Release with `LifeFlow-Setup.exe` exists, `published: true` returns the real `browser_download_url`, tag version, `published_at` release date, and actual byte size (`fileSizeFormatted`).
  - When no GitHub Release is published yet, `published: false` avoids fake sizes or dates and links transparently to `https://github.com/SrujanKindikeri/LifeFlow/releases`.
  - Setting optional server env var `NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL` overrides `downloadUrl` if hosting the installer on custom CDN/cloud storage.
- **Website Locations:**
  - Public download page: [`/download`](app/download/page.tsx)
  - Public entry / sign-in page: [`/login`](app/(auth)/login/page.tsx) (compact Liquid Glass card below Sign In)
  - Authenticated workspace profile: [`/app/profile`](components/profile/ProfileClient.tsx)

---

## 3. Auto-Update Mechanism (`electron-updater`)

- Configured in [`desktop/src/main.ts`](desktop/src/main.ts) with `provider: github`, `owner: SrujanKindikeri`, `repo: LifeFlow`.
- `autoUpdater.autoDownload = false`, `autoUpdater.autoInstallOnAppQuit = true`.
- Uses `latest.yml` SHA-512 verification and `.blockmap` integrity checking.
- Checks automatically 8s after packaged launch (and manually via **Help -> Check for Updates...** or **File -> Check for Updates...**), prompting the user before downloading or restarting so ongoing work is never interrupted.

---

## 4. Code Signing & Release Limitations

1. **Windows Code Signing Not Configured:** Neither local builds nor CI currently have an EV/OV Authenticode certificate (`CSC_LINK` / `CSC_KEY_PASSWORD`). Users installing unsigned `LifeFlow-Setup.exe` from the internet will see a Windows SmartScreen *"Windows protected your PC"* prompt until a signing certificate is added to CI secrets.
2. **Release Not Yet Tagged on GitHub:** No `v*` GitHub Release has been published to `SrujanKindikeri/LifeFlow` during this session, so `/api/desktop/release` currently returns `published: false` until you push a tag or run the workflow.
