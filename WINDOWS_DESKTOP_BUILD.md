# LifeFlow for Windows — Build & Installer Guide

**Packaging Tool:** `electron-builder` (`26.18.0`)  
**Electron Version:** `45.6.0` (bundled Node `24.23.0` + `SQLite 3.54.1` via `node:sqlite`)  
**Target:** Windows x64 NSIS Installer (`dist-desktop/LifeFlow-Setup.exe`)

---

## 1. Two-Package Structure + Bundled Next.js Standalone UI

Electron packaging uses `electron-builder`'s two-`package.json` layout (`directories.app: desktop` in [`electron-builder.yml`](electron-builder.yml)):

- **Root `package.json`:** Holds build/dev dependencies (`electron`, `electron-builder`), Next.js web app build scripts (`npm run build`), and desktop packaging scripts.
- **`desktop/package.json`:** Holds runtime desktop metadata (`name: lifeflow-desktop`, `productName: LifeFlow`, `version: 0.1.0`) and `electron-updater` (`^6.6.2`).
- **`resources/app.asar`:** Packaged compiled Electron main-process JS (`desktop/dist/*.js`: `main.js`, `crypto.js`, `sqliteStore.js`, `financeMath.js`, `localBridge.js`, `syncWorker.js`, `standaloneRunner.js`, `security.js`, `preload.js`, `config.js`), icons/assets, `build-config.json`, and `electron-updater`.
- **`resources/standalone/`:** Staged Next.js `output: 'standalone'` UI bundle (`.next/standalone` + `.next/static` + `public` + pruned runtime `node_modules`) copied via [`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs) and [`scripts/electron-after-pack.cjs`](scripts/electron-after-pack.cjs), with `.env*`, `.pem`, `.db`, and `.key` files strictly stripped and verified absent.

---

## 2. Available Desktop NPM Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `desktop:prepare` | `node scripts/prepare-desktop.mjs` | Syncs version, writes `desktop/build-config.json`, compiles `desktop/tsconfig.json`, builds Next.js standalone (`npm run build`, unless `LIFEFLOW_SKIP_NEXT_BUILD=1`), and stages `desktop/standalone/` without secrets. |
| `desktop:dev` | `node scripts/desktop-dev.mjs` | Prepares & launches Electron against bundled standalone UI + local SQLite bridge syncing to `LIFEFLOW_DESKTOP_URL` / `NEXT_PUBLIC_APP_URL` / `http://localhost:3000`. |
| `desktop:build` | `node scripts/desktop-build.mjs dir` | Builds unpacked Windows executable (`dist-desktop/win-unpacked/LifeFlow.exe`) and populates `resources/standalone/` via `afterPack`. |
| `desktop:dist` | `node scripts/desktop-build.mjs dist` | Builds distributable Windows NSIS installer (`dist-desktop/LifeFlow-Setup.exe`), `.blockmap`, and `latest.yml`. |
| `desktop:release` | `node scripts/desktop-build.mjs release` | Builds and publishes assets to GitHub Releases (`GH_TOKEN` required). |

---

## 3. Building `LifeFlow-Setup.exe`

### Production Server URL Configuration
Set your deployed central LifeFlow HTTPS URL before building (PowerShell example):

```powershell
$env:LIFEFLOW_DESKTOP_URL = "https://your-lifeflow-domain.example.com"
npm run desktop:dist
```

If `LIFEFLOW_DESKTOP_URL` is omitted, [`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs) reads `NEXT_PUBLIC_APP_URL` from `.env.local` (`http://localhost:3000` by default). Note that the offline UI itself always runs locally inside Electron; this URL configures the remote synchronization & authentication server.

### Verified Build Outputs
Generated under `dist-desktop/` (git-ignored):
- `dist-desktop/LifeFlow-Setup.exe` (`139,067,077` bytes / ~132.6 MB)
- `dist-desktop/LifeFlow-Setup.exe.blockmap` (`147,138` bytes)
- `dist-desktop/latest.yml` (`333` bytes)
- `dist-desktop/win-unpacked/LifeFlow.exe`

### NSIS Wizard Options ([`electron-builder.yml`](electron-builder.yml))
- Interactive NSIS installer (`oneClick: false`, `perMachine: false`)
- Custom install directory selection (`allowToChangeInstallationDirectory: true`)
- Desktop shortcut & Start Menu shortcut (`LifeFlow`)
- Official multi-resolution icon ([`desktop/assets/icon.ico`](desktop/assets/icon.ico))
- Preserves `%APPDATA%\LifeFlow\` encrypted offline SQLite database on upgrade (`deleteAppDataOnUninstall: false`)
- Clean uninstaller (`Uninstall LifeFlow.exe`)
