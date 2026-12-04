# LifeFlow Android — Bare React Native CLI Guide & Release Distribution

LifeFlow Mobile (`mobile/`) runs on **Bare React Native (`0.88.1`)** and the **Android Gradle build system**, with all Expo and EAS dependencies, plugins, and configuration removed.

---

## 1. Architecture Overview

- **Package / Application ID**: `com.lifeflow.app`
- **Entry & Navigation**: `mobile/index.js` -> `mobile/src/App.tsx` using `@react-navigation/native`, `@react-navigation/native-stack`, and `@react-navigation/bottom-tabs`, with `lifeflow://` deep-linking preserved in `AndroidManifest.xml`.
- **Icons**: `@react-native-vector-icons/ionicons` (autolinked via Gradle `copyFonts`).
- **Native Kotlin Modules** (`mobile/android/app/src/main/java/com/lifeflow/app/modules/`):
  - `LifeFlowSqliteModule`: Android `SQLiteDatabase` (WAL mode + foreign keys). Automatically copies legacy `filesDir/SQLite/lifeflow_mobile.db` (if present from earlier builds) so offline data survives APK upgrades.
  - `LifeFlowSecureStoreModule`: AES-256-GCM encryption backed by `AndroidKeyStore`.
  - `LifeFlowBiometricModule`: `androidx.biometric.BiometricPrompt` with fingerprint/face + device credential fallback.
  - `LifeFlowDeviceModule`: Emulator vs physical device detection + build-time backend connection constants (`PROD_API_URL`, `DEV_TUNNEL_URL`, `BUILD_LAN_API_URL`).
  - `LifeFlowNotificationsModule`: Android notification channels (`lifeflow-default`, `lifeflow-security`), runtime `POST_NOTIFICATIONS` permission checks, local notifications, and tap routing.
- **Automatic Backend Selection**: `MobileConnectionManager` detects emulator (`http://10.0.2.2:3000`), physical-device LAN IP (`http://<host-ip>:3000` via Metro `SourceCode.scriptURL` or `BUILD_LAN_API_URL`), Dev Tunnel (`https://45s898db-3000.inc1.devtunnels.ms`), and AWS production (`http://52.65.104.110`), failing over seamlessly when needed.

---

## 2. Prerequisites (Local Windows Build Machine)

1. **Node.js** >= 20 and **npm**
2. **JDK 21** (with `JAVA_HOME` set)
3. **Android SDK** (`ANDROID_HOME` / `mobile/android/local.properties` pointing to SDK):
   - Platform SDK `android-36` (`compileSdkVersion = 36`)
   - Build Tools `36.0.0`
   - NDK `27.1.12297006`
   - Android SDK Platform-Tools (`adb`)

---

## 3. Development & Build Commands

Run all commands from `mobile/`:

```powershell
# Install JS dependencies
npm install

# Run static checks & unit tests
npm run typecheck
npm run lint
npm test

# Start Metro bundler
npm run start

# Install and run Debug build on a connected Android device/emulator
npm run android
```

### Building Standalone APKs & AAB via Gradle

```powershell
# Debug APK
cd android
.\gradlew.bat assembleDebug

# Signed Release APK (distributable directly to users)
.\gradlew.bat assembleRelease

# Signed Android App Bundle (for Google Play)
.\gradlew.bat bundleRelease
```

Outputs:
- **Debug APK**: `mobile/android/app/build/outputs/apk/debug/app-debug.apk`
- **Release APK**: `mobile/android/app/build/outputs/apk/release/app-release.apk`
- **Release AAB**: `mobile/android/app/build/outputs/bundle/release/app-release.aab`

Optional backend environment overrides at Gradle build time:
- `LIFEFLOW_API_URL` (defaults to `http://52.65.104.110`)
- `LIFEFLOW_DEV_TUNNEL_URL` (defaults to `https://45s898db-3000.inc1.devtunnels.ms`)
- `LIFEFLOW_LAN_API_URL` (auto-discovered from host active network interfaces unless `CI=true`)

---

## 4. Release Signing Configuration

Release builds look for `mobile/android/keystore.properties` (excluded from Git in `mobile/.gitignore`):

```properties
storeFile=C:\\Users\\kindi\\.lifeflow-android\\lifeflow-release.jks
storePassword=***
keyAlias=lifeflow
keyPassword=***
```

**Important**: Keep the `.jks` keystore file backed up securely outside Git. Every future APK update must be signed with this same keystore so Android permits in-place upgrades (`adb install -r` or tapping the downloaded APK) without wiping the user's local SQLite data or SecureStore session.

---

## 5. GitHub Releases Distribution & User Installation

### Publishing a Release APK on GitHub Releases
1. Build and verify the signed release APK (`cd mobile/android && .\gradlew.bat assembleRelease`).
2. Verify the signature:
   ```powershell
   & "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --print-certs android\app\build\outputs\apk\release\app-release.apk
   ```
3. Rename/upload `app-release.apk` (e.g., `LifeFlow-v1.0.0-android.apk`) as a Release asset under **GitHub -> Releases -> Draft a new release**.

### Direct Installation on Android Phones
1. Download `LifeFlow-v1.0.0-android.apk` directly from the GitHub Releases page on the Android device.
2. Open the downloaded `.apk` file in the Android Files / Downloads app.
3. If prompted, enable **Install unknown apps** for the browser or Files app in Android Settings.
4. Tap **Install** (or **Update** if an earlier release signed with the same key is already installed) and launch **LifeFlow**.

### Developer Installation via USB (`adb`)
```powershell
adb install -r mobile\android\app\build\outputs\apk\release\app-release.apk
```

---

## 6. Remote Push Notifications Note

Because Expo Push Service (`expo-notifications` / EAS) has been removed and `google-services.json` is not configured in this repository:
- **Working natively**: Notification channels (`lifeflow-default`, `lifeflow-security`), Android 13+ `POST_NOTIFICATIONS` permission prompts, local Android status-bar notifications, and deep-link/screen navigation on notification tap.
- **Not configured**: Remote background push delivery when the app process is terminated requires Firebase Cloud Messaging (`google-services.json` + `@react-native-firebase/messaging` + backend FCM sender).
