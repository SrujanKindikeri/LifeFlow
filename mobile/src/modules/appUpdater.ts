import { NativeEventEmitter, NativeModules, Platform } from 'react-native'

export interface ApkDownloadProgress {
  percent: number
  downloadedBytes: number
  totalBytes: number
}

export interface VerifiedApkResult {
  filePath: string
  versionName: string
  versionCode: number
  sha256: string
  sizeBytes: number
}

interface NativeAppUpdateBridge {
  getInstalledAppInfo(): Promise<{ packageName: string; versionName: string; versionCode: number }>
  canRequestPackageInstalls(): Promise<boolean>
  openInstallPermissionSettings(): Promise<boolean>
  downloadAndVerifyApk(url: string, expectedVersion: string): Promise<VerifiedApkResult>
  installVerifiedApk(filePath: string): Promise<boolean>
  cancelDownload(): void
  addListener?(eventName: string): void
  removeListeners?(count: number): void
}

const nativeUpdater: NativeAppUpdateBridge | undefined =
  Platform.OS === 'android'
    ? (NativeModules.LifeFlowAppUpdate as NativeAppUpdateBridge | undefined)
    : undefined

export const isNativeApkUpdaterAvailable = Boolean(nativeUpdater)

export function subscribeApkDownloadProgress(
  listener: (progress: ApkDownloadProgress) => void,
): () => void {
  if (!nativeUpdater) return () => {}
  const emitter = new NativeEventEmitter(nativeUpdater as never)
  const sub = emitter.addListener('lifeflow:apk-download-progress', (raw) => {
    listener(raw as ApkDownloadProgress)
  })
  return () => sub.remove()
}

export async function getInstalledAndroidAppInfo(): Promise<{
  packageName: string
  versionName: string
  versionCode: number
} | null> {
  if (!nativeUpdater) return null
  try {
    return await nativeUpdater.getInstalledAppInfo()
  } catch {
    return null
  }
}

export async function canInstallApkPackages(): Promise<boolean> {
  if (!nativeUpdater) return false
  return nativeUpdater.canRequestPackageInstalls()
}

export async function openAndroidInstallSettings(): Promise<void> {
  if (!nativeUpdater) return
  await nativeUpdater.openInstallPermissionSettings()
}

export async function downloadAndVerifyApkUpdate(
  url: string,
  expectedVersion: string,
): Promise<VerifiedApkResult> {
  if (!nativeUpdater) {
    throw new Error('Native Android APK updater is unavailable on this runtime.')
  }
  return nativeUpdater.downloadAndVerifyApk(url, expectedVersion)
}

export async function launchVerifiedApkInstaller(filePath: string): Promise<boolean> {
  if (!nativeUpdater) {
    throw new Error('Native Android APK updater is unavailable on this runtime.')
  }
  return nativeUpdater.installVerifiedApk(filePath)
}

export function cancelApkDownload(): void {
  nativeUpdater?.cancelDownload()
}
