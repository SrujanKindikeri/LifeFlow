# LifeFlow v0.5.5 — Cross-Platform Feature Parity & Responsive Upgrade

**Release Date:** 2026-12-21  
**Tag:** `v0.5.5`  
**Android `versionName` / `versionCode`:** `0.5.5` / `12` (`com.lifeflow.app`)  
**Windows Desktop Version:** `0.5.5`

---

## Highlights & Improvements

### 1. Cross-Platform Feature Parity
- **Independent Regional & Payment Preferences (Web, Windows Desktop & Android):**
  - Added dedicated `/api/profile/regional-preferences` (`currency`, `timezone`) and `/api/profile/payment-preferences` (`upiId`) endpoints with `.maxTimeMS(6000)`, transient `ECONNRESET` retry, and `503` retryable responses.
  - Split Profile Preferences into independent **Regional Preferences** and **Payment Preferences** cards with separate loading, error, and Retry states, preserving previously saved settings on failure.
  - Updated Android `Profile` screen to load and save Regional and Payment Preferences independently.
- **Work & Earnings Navigation & Deep Linking (Android):**
  - Added **Work & Earnings** to the Android **More** menu under **Money & Finance**.
  - Added `WorkEarnings: 'work-earnings'` to Android deep-linking configuration (`lifeflow://work-earnings`).
- **Academic Attendance 5-Status Tracking (Web, Windows Desktop & Android):**
  - Added **Today's Classes** attendance marking directly in Android's **Academic → Attendance** tab supporting all five statuses: `Present`, `Absent`, `Excused`, `Cancelled`, and `Holiday`.

### 2. Responsive UI & Layout
- Verified responsive breakpoints across Mobile (`320px`–`430px`), Tablet (`600px`–`1024px`), and Desktop (`1280px`–`1920px`).
- Confirmed safe-area inset handling (`env(safe-area-inset-*)`), `overflow-x-hidden` on navigation containers, and viewport-constrained mobile modals.

### 3. Build & Release Artifacts
- **Windows Desktop:** `dist-desktop/LifeFlow-Setup-v0.5.5.exe`, `LifeFlow-Setup-v0.5.5.exe.blockmap`, `latest.yml`
- **Android APK:** `mobile/releases/v0.5.5/LifeFlow-v0.5.5.apk`, `SHA256SUMS-android.txt`, `release.json`

---

## Installation & Upgrade Instructions

### Windows Desktop
1. Download `LifeFlow-Setup-v0.5.5.exe` from the GitHub `v0.5.5` release (or use **Profile → Settings → Desktop App & Updates → Check for Updates** inside the app).
2. Run the installer; existing user data and offline SQLite cache are preserved.

### Android
1. Download `LifeFlow-v0.5.5.apk` (signed with the production `com.lifeflow.app` keystore, `versionCode 12`).
2. Install over `v0.5.4` or earlier to upgrade in place while preserving local data and authentication state.

---

## Platform Support & Known Limitations
- **Windows Desktop:** Runs the Next.js standalone bundle inside Electron (`contextIsolation: true`, `nodeIntegration: false`) with offline SQLite sync, Dynamic Island widget, and `electron-updater`. Windows Defender SmartScreen may prompt for unsigned builds if an Authenticode certificate is not configured.
- **Android:** Native React Native client (`com.lifeflow.app`) with offline SQLite sync, biometric quick lock, push notifications, and document vault uploads/downloads. Admin Command Center features remain web-first.
- **Production Server Deploy:** Live Azure VM container restarts require SSH/CI deployment from `main`.
