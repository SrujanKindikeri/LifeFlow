# LifeFlow Windows Desktop — Automatic Updates & Migration

## How Automatic Updates Work
- **Updater engine**: `electron-updater` integrated in `desktop/src/main.ts` (`initAutoUpdater`, `checkForUpdates`, `safeQuitAndInstall`).
- **Feed provider**: GitHub Releases (`SrujanKindikeri/LifeFlow`) configured in `electron-builder.yml` (`publish.provider: github`, `releaseType: release`).
- **Channel safety**: `allowPrerelease = false` and `allowDowngrade = false` ensure only stable, higher-versioned releases are downloaded and installed.
- **Schedule**: Checks automatically 8 seconds after startup and every 4 hours while running, plus manual checks via **Help → Check for Updates...** or `/app/settings/desktop`.
- **Background download & safe install**: Updates download silently in the background and display an in-app **LifeFlow Update** banner (`DesktopUpdateBanner.tsx`) with current version, new version, live progress %, **Restart & Update**, and **Later**. Before `autoUpdater.quitAndInstall(false, true)`, `safeQuitAndInstall()` cleanly flushes SQLite and stops background services.
- **Data preservation**: `electron-builder.yml` sets `nsis.deleteAppDataOnUninstall: false`, preserving `%APPDATA%/LifeFlow` (encrypted SQLite vault, DPAPI key, auth cookies/refresh sessions, and user preferences) across upgrades.

## One-Time Manual Upgrade for Older Versions
Users running an older LifeFlow Windows build released **before** `electron-updater` was enabled must perform a **one-time manual install** of the new `LifeFlow-Setup.exe` from GitHub Releases. Their `%APPDATA%` local database, settings, and sessions remain preserved. Every subsequent release after that will update automatically inside the app.

## Publishing a New Release
1. Bump `"version"` in `desktop/package.json` (and root `package.json` if aligned).
2. Commit and push a semver tag:
   ```bash
   git tag v0.2.1
   git push origin v0.2.1
   ```
3. `.github/workflows/windows-desktop-release.yml` runs tests, builds `dist-desktop/LifeFlow-Setup.exe`, `dist-desktop/LifeFlow-Setup.exe.blockmap`, and `dist-desktop/latest.yml`, and publishes them to the GitHub Release.
