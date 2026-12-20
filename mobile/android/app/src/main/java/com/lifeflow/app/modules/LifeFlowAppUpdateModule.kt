package com.lifeflow.app.modules

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class LifeFlowAppUpdateModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowAppUpdate"
    const val PROGRESS_EVENT = "lifeflow:apk-download-progress"
  }

  private val executor = Executors.newSingleThreadExecutor()
  private val cancelRequested = AtomicBoolean(false)

  override fun getName(): String = NAME

  @ReactMethod
  fun addListener(eventName: String) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required for RN NativeEventEmitter
  }

  @ReactMethod
  fun getInstalledAppInfo(promise: Promise) {
    try {
      val pm = reactApplicationContext.packageManager
      val pkgName = reactApplicationContext.packageName
      val info = getPackageInfoCompat(pm, pkgName, 0)
      val map = Arguments.createMap()
      map.putString("packageName", pkgName)
      map.putString("versionName", info.versionName ?: "0.0.0")
      val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        info.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        info.versionCode.toLong()
      }
      map.putDouble("versionCode", versionCode.toDouble())
      promise.resolve(map)
    } catch (t: Throwable) {
      promise.reject("E_APP_INFO", t.message, t)
    }
  }

  @ReactMethod
  fun canRequestPackageInstalls(promise: Promise) {
    try {
      val allowed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactApplicationContext.packageManager.canRequestPackageInstalls()
      } else {
        true
      }
      promise.resolve(allowed)
    } catch (t: Throwable) {
      promise.reject("E_INSTALL_PERM_CHECK", t.message, t)
    }
  }

  @ReactMethod
  fun openInstallPermissionSettings(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${reactApplicationContext.packageName}")
        )
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        reactApplicationContext.startActivity(intent)
      }
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_OPEN_INSTALL_SETTINGS", t.message, t)
    }
  }

  @ReactMethod
  fun cancelDownload() {
    cancelRequested.set(true)
  }

  @ReactMethod
  fun downloadAndVerifyApk(urlString: String, expectedVersion: String, promise: Promise) {
    cancelRequested.set(false)
    executor.execute {
      var conn: HttpURLConnection? = null
      try {
        val parsed = URL(urlString.trim())
        if (!parsed.protocol.equals("https", ignoreCase = true)) {
          promise.reject("E_INSECURE_URL", "APK updates must use an HTTPS download URL.")
          return@execute
        }

        val updatesDir = File(reactApplicationContext.cacheDir, "updates")
        updatesDir.mkdirs()
        val tmpFile = File(updatesDir, "LifeFlow-update.apk.tmp")
        val outFile = File(updatesDir, "LifeFlow-update.apk")
        if (tmpFile.exists()) tmpFile.delete()

        var currentUrl = parsed
        var redirects = 0
        while (redirects < 5) {
          conn = (currentUrl.openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            connectTimeout = 20_000
            readTimeout = 30_000
            requestMethod = "GET"
            setRequestProperty("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
          }
          val code = conn.responseCode
          if (code in 300..399) {
            val loc = conn.getHeaderField("Location")
            conn.disconnect()
            if (loc.isNullOrBlank()) {
              promise.reject("E_DOWNLOAD_REDIRECT", "Invalid redirect while downloading APK.")
              return@execute
            }
            val nextUrl = URL(currentUrl, loc)
            if (!nextUrl.protocol.equals("https", ignoreCase = true)) {
              promise.reject("E_INSECURE_REDIRECT", "Refusing non-HTTPS redirect during APK download.")
              return@execute
            }
            currentUrl = nextUrl
            redirects += 1
            continue
          }
          break
        }

        val activeConn = conn ?: run {
          promise.reject("E_DOWNLOAD_CONN", "Unable to open APK download connection.")
          return@execute
        }

        val status = activeConn.responseCode
        if (status !in 200..299) {
          promise.reject("E_DOWNLOAD_HTTP", "Download failed with HTTP $status.")
          return@execute
        }

        val totalBytes = activeConn.contentLengthLong
        val digest = MessageDigest.getInstance("SHA-256")
        var downloaded = 0L
        var lastEmitAt = 0L

        activeConn.inputStream.use { input ->
          FileOutputStream(tmpFile).use { output ->
            val buf = ByteArray(16 * 1024)
            while (true) {
              if (cancelRequested.get()) {
                tmpFile.delete()
                promise.reject("E_DOWNLOAD_CANCELLED", "APK download cancelled.")
                return@execute
              }
              val read = input.read(buf)
              if (read <= 0) break
              output.write(buf, 0, read)
              digest.update(buf, 0, read)
              downloaded += read

              val now = System.currentTimeMillis()
              if (now - lastEmitAt >= 150L || (totalBytes > 0 && downloaded >= totalBytes)) {
                lastEmitAt = now
                val pct = if (totalBytes > 0) ((downloaded * 100.0) / totalBytes).coerceIn(0.0, 100.0) else 0.0
                emitProgress(pct, downloaded, totalBytes)
              }
            }
          }
        }

        if (downloaded < 1024 * 1024) {
          tmpFile.delete()
          promise.reject("E_INVALID_APK_SIZE", "Downloaded file is too small to be a valid LifeFlow APK.")
          return@execute
        }

        if (outFile.exists()) outFile.delete()
        if (!tmpFile.renameTo(outFile)) {
          tmpFile.copyTo(outFile, overwrite = true)
          tmpFile.delete()
        }

        // Verify APK package ID, versionCode, and signing certificate match installed app
        val pm = reactApplicationContext.packageManager
        val pkgName = reactApplicationContext.packageName
        val signFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          PackageManager.GET_SIGNING_CERTIFICATES
        } else {
          @Suppress("DEPRECATION")
          PackageManager.GET_SIGNATURES
        }

        val installedInfo = getPackageInfoCompat(pm, pkgName, signFlags)
        val archiveInfo = getPackageArchiveInfoCompat(pm, outFile.absolutePath, signFlags)
        if (archiveInfo == null) {
          outFile.delete()
          promise.reject("E_INVALID_APK", "Downloaded file is not a valid Android APK package.")
          return@execute
        }

        if (archiveInfo.packageName != pkgName) {
          outFile.delete()
          promise.reject(
            "E_PACKAGE_MISMATCH",
            "APK package ID (${archiveInfo.packageName}) does not match $pkgName."
          )
          return@execute
        }

        val installedCode = getVersionCodeCompat(installedInfo)
        val archiveCode = getVersionCodeCompat(archiveInfo)
        if (archiveCode <= installedCode) {
          outFile.delete()
          promise.reject(
            "E_VERSION_DOWNGRADE",
            "Downloaded APK build ($archiveCode) is not newer than installed build ($installedCode)."
          )
          return@execute
        }

        val installedCerts = extractCertSha256Set(installedInfo)
        val archiveCerts = extractCertSha256Set(archiveInfo)
        if (installedCerts.isEmpty() || archiveCerts.isEmpty() || installedCerts.intersect(archiveCerts).isEmpty()) {
          outFile.delete()
          promise.reject(
            "E_SIGNATURE_MISMATCH",
            "Downloaded APK signing certificate does not match the installed LifeFlow signature."
          )
          return@execute
        }

        val sha256Hex = digest.digest().joinToString("") { "%02x".format(it) }
        val result = Arguments.createMap().apply {
          putString("filePath", outFile.absolutePath)
          putString("versionName", archiveInfo.versionName ?: expectedVersion)
          putDouble("versionCode", archiveCode.toDouble())
          putString("sha256", sha256Hex)
          putDouble("sizeBytes", downloaded.toDouble())
        }
        emitProgress(100.0, downloaded, totalBytes)
        promise.resolve(result)
      } catch (t: Throwable) {
        promise.reject("E_APK_DOWNLOAD", t.message ?: "Failed to download or verify APK.", t)
      } finally {
        conn?.disconnect()
      }
    }
  }

  @ReactMethod
  fun installVerifiedApk(filePath: String, promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !reactApplicationContext.packageManager.canRequestPackageInstalls()
      ) {
        promise.reject(
          "E_INSTALL_PERMISSION_REQUIRED",
          "Allow LifeFlow to install unknown apps in Android Settings to continue."
        )
        return
      }

      val apkFile = File(filePath)
      if (!apkFile.exists()) {
        promise.reject("E_APK_MISSING", "Verified APK file no longer exists on disk.")
        return
      }

      val authority = "${reactApplicationContext.packageName}.fileprovider"
      val contentUri = FileProvider.getUriForFile(reactApplicationContext, authority, apkFile)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactApplicationContext.startActivity(intent)
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_APK_INSTALL", t.message ?: "Failed to launch Android package installer.", t)
    }
  }

  private fun emitProgress(percent: Double, downloaded: Long, total: Long) {
    if (!reactApplicationContext.hasActiveReactInstance()) return
    val map = Arguments.createMap().apply {
      putDouble("percent", percent)
      putDouble("downloadedBytes", downloaded.toDouble())
      putDouble("totalBytes", total.toDouble())
    }
    reactApplicationContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit(PROGRESS_EVENT, map)
  }

  private fun getPackageInfoCompat(pm: PackageManager, pkg: String, flags: Int): PackageInfo {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      @Suppress("DEPRECATION")
      pm.getPackageInfo(pkg, flags)
    }
  }

  private fun getPackageArchiveInfoCompat(pm: PackageManager, path: String, flags: Int): PackageInfo? {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      @Suppress("DEPRECATION")
      pm.getPackageArchiveInfo(path, flags)
    }
  }

  private fun getVersionCodeCompat(info: PackageInfo): Long {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      info.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      info.versionCode.toLong()
    }
  }

  private fun extractCertSha256Set(info: PackageInfo): Set<String> {
    val sigs: Array<Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val signingInfo = info.signingInfo
      if (signingInfo == null) null
      else if (signingInfo.hasMultipleSigners()) signingInfo.apkContentsSigners
      else signingInfo.signingCertificateHistory
    } else {
      @Suppress("DEPRECATION")
      info.signatures
    }
    if (sigs.isNullOrEmpty()) return emptySet()
    val md = MessageDigest.getInstance("SHA-256")
    return sigs.map { sig ->
      md.reset()
      md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
    }.toSet()
  }
}
