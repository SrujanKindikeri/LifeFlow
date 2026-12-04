package com.lifeflow.app.modules

import android.database.Cursor
import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteProgram
import android.database.sqlite.SQLiteStatement
import android.util.Base64
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

class LifeFlowSqliteModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowSqlite"
    private val dbLock = Any()
    private val openDbs = ConcurrentHashMap<String, SQLiteDatabase>()
  }

  override fun getName(): String = NAME

  private fun getOrOpenDatabase(dbName: String): SQLiteDatabase {
    synchronized(dbLock) {
      openDbs[dbName]?.let { existing ->
        if (existing.isOpen) return existing
      }
      val targetFile = reactApplicationContext.getDatabasePath(dbName)
      targetFile.parentFile?.mkdirs()
      if (!targetFile.exists()) {
        // Preserve offline records written by earlier expo-sqlite builds when upgrading the APK.
        val legacyFile = File(reactApplicationContext.filesDir, "SQLite/$dbName")
        if (legacyFile.exists()) {
          legacyFile.copyTo(targetFile, overwrite = false)
          for (suffix in listOf("-wal", "-shm", "-journal")) {
            val legacyAux = File(reactApplicationContext.filesDir, "SQLite/$dbName$suffix")
            if (legacyAux.exists()) {
              legacyAux.copyTo(File("${targetFile.absolutePath}$suffix"), overwrite = true)
            }
          }
        }
      }
      val db = SQLiteDatabase.openOrCreateDatabase(targetFile, null)
      try {
        db.enableWriteAheadLogging()
      } catch (_: Throwable) {
      }
      try {
        db.setForeignKeyConstraintsEnabled(true)
      } catch (_: Throwable) {
      }
      openDbs[dbName] = db
      return db
    }
  }

  private fun bindParams(program: SQLiteProgram, params: JSONArray) {
    for (i in 0 until params.length()) {
      val index = i + 1
      val value = params.get(i)
      when {
        value === JSONObject.NULL || params.isNull(i) -> program.bindNull(index)
        value is Boolean -> program.bindLong(index, if (value) 1L else 0L)
        value is Int -> program.bindLong(index, value.toLong())
        value is Long -> program.bindLong(index, value)
        value is Number -> {
          val d = value.toDouble()
          if (d % 1.0 == 0.0 && d >= Long.MIN_VALUE.toDouble() && d <= Long.MAX_VALUE.toDouble()) {
            program.bindLong(index, value.toLong())
          } else {
            program.bindDouble(index, d)
          }
        }
        else -> program.bindString(index, value.toString())
      }
    }
  }

  private fun parseParams(paramsJson: String?): JSONArray {
    if (paramsJson.isNullOrBlank()) return JSONArray()
    return JSONArray(paramsJson)
  }

  private fun splitSqlStatements(sql: String): List<String> {
    val statements = mutableListOf<String>()
    val current = StringBuilder()
    var i = 0
    var inSingleQuote = false
    var inDoubleQuote = false
    var inLineComment = false
    var inBlockComment = false

    while (i < sql.length) {
      val ch = sql[i]
      val next = if (i + 1 < sql.length) sql[i + 1] else '\u0000'

      if (inLineComment) {
        if (ch == '\n') {
          inLineComment = false
          current.append(ch)
        }
        i++
        continue
      }
      if (inBlockComment) {
        if (ch == '*' && next == '/') {
          inBlockComment = false
          i += 2
          continue
        }
        i++
        continue
      }
      if (!inSingleQuote && !inDoubleQuote) {
        if (ch == '-' && next == '-') {
          inLineComment = true
          i += 2
          continue
        }
        if (ch == '/' && next == '*') {
          inBlockComment = true
          i += 2
          continue
        }
        if (ch == '\'') {
          inSingleQuote = true
          current.append(ch)
          i++
          continue
        }
        if (ch == '"') {
          inDoubleQuote = true
          current.append(ch)
          i++
          continue
        }
        if (ch == ';') {
          val trimmed = current.toString().trim()
          if (trimmed.isNotEmpty()) {
            statements.add(trimmed)
          }
          current.setLength(0)
          i++
          continue
        }
      } else if (inSingleQuote) {
        if (ch == '\'' && next == '\'') {
          current.append("''")
          i += 2
          continue
        }
        if (ch == '\'') {
          inSingleQuote = false
        }
      } else if (inDoubleQuote) {
        if (ch == '"' && next == '"') {
          current.append("\"\"")
          i += 2
          continue
        }
        if (ch == '"') {
          inDoubleQuote = false
        }
      }

      current.append(ch)
      i++
    }

    val tail = current.toString().trim()
    if (tail.isNotEmpty()) {
      statements.add(tail)
    }
    return statements
  }

  private fun cursorRowToJson(cursor: Cursor): JSONObject {
    val obj = JSONObject()
    val columnCount = cursor.columnCount
    for (col in 0 until columnCount) {
      val name = cursor.getColumnName(col)
      when (cursor.getType(col)) {
        Cursor.FIELD_TYPE_NULL -> obj.put(name, JSONObject.NULL)
        Cursor.FIELD_TYPE_INTEGER -> obj.put(name, cursor.getLong(col))
        Cursor.FIELD_TYPE_FLOAT -> obj.put(name, cursor.getDouble(col))
        Cursor.FIELD_TYPE_STRING -> obj.put(name, cursor.getString(col))
        Cursor.FIELD_TYPE_BLOB -> {
          val bytes = cursor.getBlob(col)
          obj.put(name, Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
        else -> obj.put(name, cursor.getString(col))
      }
    }
    return obj
  }

  private fun queryChangesCount(db: SQLiteDatabase): Int {
    db.rawQuery("SELECT changes()", null).use { cursor ->
      return if (cursor.moveToFirst()) cursor.getInt(0) else 0
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun openDatabase(dbName: String): Boolean {
    getOrOpenDatabase(dbName)
    return true
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun execSync(dbName: String, sql: String): Boolean {
    synchronized(dbLock) {
      val db = getOrOpenDatabase(dbName)
      val statements = splitSqlStatements(sql)
      val nonPragmaStatements = mutableListOf<String>()
      for (stmt in statements) {
        val upper = stmt.trimStart().uppercase()
        if (upper.startsWith("PRAGMA")) {
          if (nonPragmaStatements.isNotEmpty()) {
            executeBatchInTransaction(db, nonPragmaStatements)
            nonPragmaStatements.clear()
          }
          db.rawQuery(stmt, null).use { cursor ->
            while (cursor.moveToNext()) {
              // Consume PRAGMA result row if any.
            }
          }
        } else {
          nonPragmaStatements.add(stmt)
        }
      }
      if (nonPragmaStatements.isNotEmpty()) {
        executeBatchInTransaction(db, nonPragmaStatements)
      }
      return true
    }
  }

  private fun executeBatchInTransaction(db: SQLiteDatabase, statements: List<String>) {
    db.beginTransaction()
    try {
      for (stmt in statements) {
        db.execSQL(stmt)
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun runSync(dbName: String, sql: String, paramsJson: String?): String {
    synchronized(dbLock) {
      val db = getOrOpenDatabase(dbName)
      val params = parseParams(paramsJson)
      val trimmedUpper = sql.trimStart().uppercase()
      val statement: SQLiteStatement = db.compileStatement(sql)
      return try {
        bindParams(statement, params)
        var changes = 0
        var lastInsertRowId = 0L
        when {
          trimmedUpper.startsWith("INSERT") -> {
            lastInsertRowId = statement.executeInsert()
            changes = queryChangesCount(db)
          }
          trimmedUpper.startsWith("UPDATE") || trimmedUpper.startsWith("DELETE") -> {
            changes = statement.executeUpdateDelete()
          }
          trimmedUpper.startsWith("REPLACE") -> {
            lastInsertRowId = statement.executeInsert()
            changes = queryChangesCount(db)
          }
          else -> {
            statement.execute()
            changes = queryChangesCount(db)
          }
        }
        JSONObject()
          .put("changes", changes)
          .put("lastInsertRowId", if (lastInsertRowId < 0L) 0L else lastInsertRowId)
          .toString()
      } finally {
        statement.close()
      }
    }
  }

  private fun queryCursor(db: SQLiteDatabase, sql: String, params: JSONArray): Cursor {
    return db.rawQueryWithFactory(
      { _, driver, editTable, query ->
        bindParams(query, params)
        SQLiteCursor(driver, editTable, query)
      },
      sql,
      null,
      ""
    )
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun getFirstSync(dbName: String, sql: String, paramsJson: String?): String? {
    synchronized(dbLock) {
      val db = getOrOpenDatabase(dbName)
      val params = parseParams(paramsJson)
      queryCursor(db, sql, params).use { cursor ->
        if (!cursor.moveToFirst()) {
          return null
        }
        return cursorRowToJson(cursor).toString()
      }
    }
  }

  @ReactMethod(isBlockingSynchronousMethod = true)
  fun getAllSync(dbName: String, sql: String, paramsJson: String?): String {
    synchronized(dbLock) {
      val db = getOrOpenDatabase(dbName)
      val params = parseParams(paramsJson)
      val result = JSONArray()
      queryCursor(db, sql, params).use { cursor ->
        while (cursor.moveToNext()) {
          result.put(cursorRowToJson(cursor))
        }
      }
      return result.toString()
    }
  }

  override fun invalidate() {
    synchronized(dbLock) {
      for (db in openDbs.values) {
        try {
          if (db.isOpen) db.close()
        } catch (_: Throwable) {
        }
      }
      openDbs.clear()
    }
    super.invalidate()
  }
}
