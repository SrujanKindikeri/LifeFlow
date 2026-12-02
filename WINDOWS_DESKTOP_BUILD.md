# LifeFlow for Windows — Build & Installer Guide

**Packaging Tool:** `electron-builder` (`26.18.0`)  
**Electron Version:** `45.6.0`  
**Target:** Windows x64 NSIS Installer (`dist-desktop/LifeFlow-Setup.exe`)

---

## 1. Two-Package Structure (`package.json` + `desktop/package.json`)

To keep the Windows installer clean and free of Next.js, Mongoose, Tesseract, or server dependencies, Electron packaging uses `electron-builder`'s two-`package.json` layout (`directories.app: desktop` in [`electron-builder.yml`](electron-builder.yml)):

- **Root `package.json`:** Holds build/dev dependencies (`electron`, `electron-builder`) and desktop npm scripts.
- **`desktop/package.json`:** Holds only runtime desktop metadata (`name: lifeflow-desktop`, `productName: LifeFlow`, `version: 0.1.0`) and `electron-updater` (`^6.6.2`).

Verification of `dist-desktop/win-unpacked/resources/app.asar` confirmed only compiled desktop JS (`dist/`), icons/offline page (`assets/`), public URL `build-config.json`, `desktop/package.json`, and `electron-updater`'s 16 minimal Node packages are packaged.

---

## 2. Available Desktop NPM Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `desktop:prepare` | `node scripts/prepare-desktop.mjs` | Validates target URL, syncs version, generates `desktop/build-config.json`, compiles `desktop/tsconfig.json`. |
| `desktop:dev` | `node scripts/desktop-dev.mjs` | Prepares & launches Electron against `LIFEFLOW_DESKTOP_URL` / `NEXT_PUBLIC_APP_URL` / `http://localhost:3000`. |
| `desktop:build` | `node scripts/desktop-build.mjs dir` | Builds unpacked Windows executable (`dist-desktop/win-unpacked/LifeFlow.exe`) without creating NSIS `.exe`. |
| `desktop:dist` | `node scripts/desktop-build.mjs dist` | Builds distributable Windows NSIS installer (`dist-desktop/LifeFlow-Setup.exe`), `.blockmap`, and `latest.yml`. |
| `desktop:release` | `node scripts/desktop-build.mjs release` | Builds and publishes assets to GitHub Releases (`GH_TOKEN` required). |

---

## 3. Building `LifeFlow-Setup.exe`

### Local / Custom Server Build
Set your deployed LifeFlow URL before building (PowerShell example):

```powershell
$env:LIFEFLOW_DESKTOP_URL = "https://your-lifeflow-domain.example.com"
npm run desktop:dist
```

If `LIFEFLOW_DESKTOP_URL` is omitted, [`scripts/prepare-desktop.mjs`](scripts/prepare-desktop.mjs) reads `NEXT_PUBLIC_APP_URL` from `.env.local` (`http://localhost:3000` by default).

### Build Outputs
Generated under `dist-desktop/` (git-ignored):
- `dist-desktop/LifeFlow-Setup.exe` (`121,609,442` bytes)
- `dist-desktop/LifeFlow-Setup.exe.blockmap` (`129,345` bytes)
- `dist-desktop/latest.yml` (`333` bytes)
- `dist-desktop/win-unpacked/LifeFlow.exe`

### NSIS Wizard Options ([`electron-builder.yml`](electron-builder.yml))
- Standard interactive wizard (`oneClick: false`)
- Custom install directory selection (`allowToChangeInstallationDirectory: true`)
- Desktop shortcut & Start Menu shortcut (`LifeFlow`)
- Official multi-resolution icon ([`desktop/assets/icon.ico`](desktop/assets/icon.ico) extracted from `app/favicon.ico`, containing 16x16, 32x32, 48x48, and 256x256 PNG)
- Upgrade and uninstall support (`Uninstall LifeFlow.exe`)

---

## 4. Network Note on Windows Local Builds

[`scripts/desktop-build.mjs`](scripts/desktop-build.mjs) automatically uses local `node_modules/electron/dist` (`--config.electronDist=node_modules/electron/dist`), passes `NODE_OPTIONS=--dns-result-order=ipv4first`, and picks up pre-cached `ELECTRON_BUILDER_NSIS_DIR` / `ELECTRON_BUILDER_NSIS_RESOURCES_DIR` folders if present in `%LOCALAPPDATA%\electron-builder\Cache\` (working around transient GitHub CDN IPv6 resets).
