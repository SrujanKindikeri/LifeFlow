package com.lifeflow.app.modules

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File
import java.io.FileOutputStream

class LifeFlowFileModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowFile"
    private const val PICK_REQUEST_CODE = 44219
  }

  private var pendingPickPromise: Promise? = null

  private val activityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
    override fun onActivityResult(
      activity: Activity,
      requestCode: Int,
      resultCode: Int,
      data: Intent?
    ) {
      if (requestCode != PICK_REQUEST_CODE) return
      val promise = pendingPickPromise ?: return
      pendingPickPromise = null

      if (resultCode != Activity.RESULT_OK || data == null) {
        promise.resolve(Arguments.createArray())
        return
      }

      try {
        val uris = mutableListOf<Uri>()
        val clip = data.clipData
        if (clip != null) {
          for (i in 0 until clip.itemCount) {
            clip.getItemAt(i)?.uri?.let { uris.add(it) }
          }
        } else {
          data.data?.let { uris.add(it) }
        }

        val stageDir = File(reactApplicationContext.cacheDir, "vault-pick")
        stageDir.mkdirs()

        val result = Arguments.createArray()
        for (uri in uris) {
          val info = stageUri(uri, stageDir)
          if (info != null) {
            result.pushMap(info)
          }
        }
        promise.resolve(result)
      } catch (t: Throwable) {
        promise.reject("E_FILE_PICK", t.message, t)
      }
    }
  }

  init {
    reactContext.addActivityEventListener(activityEventListener)
  }

  override fun getName(): String = NAME

  private fun stageUri(uri: Uri, stageDir: File): com.facebook.react.bridge.WritableMap? {
    val resolver = reactApplicationContext.contentResolver
    var filename = "document_${System.currentTimeMillis()}"
    resolver.query(uri, null, null, null, null)?.use { cursor ->
      if (cursor.moveToFirst()) {
        val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (nameIdx >= 0) {
          val candidate = cursor.getString(nameIdx)
          if (!candidate.isNullOrBlank()) {
            filename = candidate.replace(Regex("[\\\\/:*?\"<>|]"), "_")
          }
        }
      }
    }

    val mimeType = resolver.getType(uri) ?: "application/octet-stream"
    val outFile = File(stageDir, "${System.currentTimeMillis()}_$filename")
    var sizeBytes = 0L
    resolver.openInputStream(uri)?.use { input ->
      FileOutputStream(outFile).use { output ->
        val buf = ByteArray(16384)
        while (true) {
          val read = input.read(buf)
          if (read <= 0) break
          output.write(buf, 0, read)
          sizeBytes += read
        }
      }
    } ?: return null

    return Arguments.createMap().apply {
      putString("uri", Uri.fromFile(outFile).toString())
      putString("name", filename)
      putString("type", mimeType)
      putDouble("size", sizeBytes.toDouble())
    }
  }

  @ReactMethod
  fun pickFilesAsync(allowMultiple: Boolean, promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "Current Android activity is unavailable.")
      return
    }
    if (pendingPickPromise != null) {
      promise.reject("E_PICK_IN_PROGRESS", "File picker is already open.")
      return
    }

    pendingPickPromise = promise
    try {
      val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = "*/*"
        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, allowMultiple)
      }
      activity.startActivityForResult(intent, PICK_REQUEST_CODE)
    } catch (t: Throwable) {
      pendingPickPromise = null
      promise.reject("E_PICK_START", t.message, t)
    }
  }

  @ReactMethod
  fun cleanupStagedFilesAsync(promise: Promise) {
    try {
      val stageDir = File(reactApplicationContext.cacheDir, "vault-pick")
      if (stageDir.exists()) {
        stageDir.deleteRecursively()
      }
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun saveDownloadedBase64Async(
    filename: String,
    mimeType: String?,
    base64Data: String,
    promise: Promise
  ) {
    try {
      val bytes = Base64.decode(base64Data, Base64.DEFAULT)
      val safeName = filename.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "document" }
      val resolvedMime = mimeType?.takeIf { it.isNotBlank() } ?: "application/octet-stream"

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, safeName)
          put(MediaStore.Downloads.MIME_TYPE, resolvedMime)
          put(
            MediaStore.Downloads.RELATIVE_PATH,
            "${Environment.DIRECTORY_DOWNLOADS}/LifeFlow Vault"
          )
        }
        val resolver = reactApplicationContext.contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("Unable to allocate Downloads entry.")
        resolver.openOutputStream(uri)?.use { it.write(bytes) }
          ?: throw IllegalStateException("Unable to open Downloads output stream.")

        val out = Arguments.createMap().apply {
          putString("location", "Downloads/LifeFlow Vault/$safeName")
          putString("uri", uri.toString())
        }
        promise.resolve(out)
        return
      }

      val dir = reactApplicationContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        ?: reactApplicationContext.filesDir
      dir.mkdirs()
      val target = File(dir, safeName)
      FileOutputStream(target).use { it.write(bytes) }
      val out = Arguments.createMap().apply {
        putString("location", target.absolutePath)
        putString("uri", Uri.fromFile(target).toString())
      }
      promise.resolve(out)
    } catch (t: Throwable) {
      promise.reject("E_FILE_SAVE", t.message, t)
    }
  }
}
