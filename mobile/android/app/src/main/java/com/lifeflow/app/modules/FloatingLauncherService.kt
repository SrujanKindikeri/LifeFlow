package com.lifeflow.app.modules

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.text.InputType
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.lifeflow.app.MainActivity
import com.lifeflow.app.R
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.abs

class FloatingLauncherService : Service() {

  companion object {
    const val CHANNEL_ID = "lifeflow_floating_launcher"
    const val NOTIFICATION_ID = 4207
    const val ACTION_REFRESH = "com.lifeflow.app.FLOATING_REFRESH"
    const val ACTION_RESET_POS = "com.lifeflow.app.FLOATING_RESET_POS"

    @Volatile
    var isRunning: Boolean = false
      private set
  }

  private lateinit var windowManager: WindowManager
  private val mainHandler = Handler(Looper.getMainLooper())
  private val ioExecutor = Executors.newSingleThreadExecutor()

  private var bubbleView: View? = null
  private var bubbleParams: WindowManager.LayoutParams? = null
  private var panelView: View? = null
  private var panelParams: WindowManager.LayoutParams? = null

  private var activeTab = "note"
  private var isSubmitting = false
  private var selectedPriority = "medium"
  private var selectedDuePreset = "today"
  private var selectedFrequency = "daily"
  private var selectedCategory = "Food"
  private var editingNoteId: String? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
    ensureNotificationChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!FloatingLauncherPrefs.canDrawOverlays(this) || !FloatingLauncherPrefs.isEnabled(this)) {
      stopSelf()
      return START_NOT_STICKY
    }

    startForeground(NOTIFICATION_ID, buildForegroundNotification())
    isRunning = true

    when (intent?.action) {
      ACTION_RESET_POS -> {
        FloatingLauncherPrefs.resetPosition(this)
        removeBubble()
        showBubble()
      }
      ACTION_REFRESH -> {
        if (bubbleView == null) showBubble()
        if (panelView != null) {
          collapseMenu()
          expandMenu()
        }
      }
      else -> {
        if (bubbleView == null) showBubble()
      }
    }

    return START_STICKY
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    clampBubbleToSafeArea()
    if (panelView != null) {
      collapseMenu()
    }
  }

  override fun onDestroy() {
    super.onDestroy()
    isRunning = false
    collapseMenu()
    removeBubble()
    ioExecutor.shutdownNow()
  }

  private fun dp(value: Int): Int =
    (value * resources.displayMetrics.density).toInt()

  private fun screenMetrics(): DisplayMetrics {
    val dm = DisplayMetrics()
    @Suppress("DEPRECATION")
    windowManager.defaultDisplay.getMetrics(dm)
    return dm
  }

  private fun overlayType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(CHANNEL_ID) == null) {
        val ch = NotificationChannel(
          CHANNEL_ID,
          "Floating Quick Launcher",
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = "Keeps the LifeFlow Quick Actions bubble available over other apps."
          setShowBadge(false)
        }
        nm.createNotificationChannel(ch)
      }
    }
  }

  private fun buildForegroundNotification(): Notification {
    val launchIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val pi = PendingIntent.getActivity(this, 0, launchIntent, piFlags)

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    return builder
      .setContentTitle("LifeFlow Quick Launcher")
      .setContentText("Tap the floating bubble to add notes, tasks, habits, or expenses.")
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentIntent(pi)
      .setOngoing(true)
      .build()
  }

  private fun showBubble() {
    if (bubbleView != null) return
    val dm = screenMetrics()
    val size = dp(52)
    val prefs = FloatingLauncherPrefs.prefs(this)
    val defaultX = dm.widthPixels - size - dp(12)
    val defaultY = dm.heightPixels / 3
    val startX = if (prefs.getBoolean(FloatingLauncherPrefs.KEY_HAS_POS, false)) {
      prefs.getInt(FloatingLauncherPrefs.KEY_POS_X, defaultX)
    } else {
      defaultX
    }
    val startY = if (prefs.getBoolean(FloatingLauncherPrefs.KEY_HAS_POS, false)) {
      prefs.getInt(FloatingLauncherPrefs.KEY_POS_Y, defaultY)
    } else {
      defaultY
    }

    val params = WindowManager.LayoutParams(
      size,
      size,
      overlayType(),
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.START
      x = startX.coerceIn(dp(8), (dm.widthPixels - size - dp(8)).coerceAtLeast(dp(8)))
      y = startY.coerceIn(dp(40), (dm.heightPixels - size - dp(80)).coerceAtLeast(dp(40)))
    }

    val container = FrameLayout(this).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor("#F7FFFFFF"))
        setStroke(dp(1), Color.parseColor("#DCE4F0"))
      }
      elevation = dp(6).toFloat()
    }

    val iconView = ImageView(this).apply {
      setImageResource(R.mipmap.ic_launcher_round)
      scaleType = ImageView.ScaleType.CENTER_CROP
      setPadding(dp(4), dp(4), dp(4), dp(4))
      contentDescription = "LifeFlow Quick Launcher"
    }
    container.addView(iconView, FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.MATCH_PARENT,
      FrameLayout.LayoutParams.MATCH_PARENT,
    ))

    var downRawX = 0f
    var downRawY = 0f
    var initialX = 0
    var initialY = 0
    var moved = false

    container.setOnTouchListener { _, event ->
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          downRawX = event.rawX
          downRawY = event.rawY
          initialX = params.x
          initialY = params.y
          moved = false
          true
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (event.rawX - downRawX).toInt()
          val dy = (event.rawY - downRawY).toInt()
          if (abs(dx) > dp(6) || abs(dy) > dp(6)) moved = true
          if (moved) {
            val curDm = screenMetrics()
            params.x = (initialX + dx).coerceIn(dp(6), (curDm.widthPixels - size - dp(6)).coerceAtLeast(dp(6)))
            params.y = (initialY + dy).coerceIn(dp(36), (curDm.heightPixels - size - dp(72)).coerceAtLeast(dp(36)))
            try { windowManager.updateViewLayout(container, params) } catch (_: Throwable) {}
          }
          true
        }
        MotionEvent.ACTION_UP -> {
          if (moved) {
            if (FloatingLauncherPrefs.isSnapToEdge(this)) {
              val curDm = screenMetrics()
              val mid = curDm.widthPixels / 2
              params.x = if (params.x + size / 2 < mid) dp(10) else (curDm.widthPixels - size - dp(10))
              try { windowManager.updateViewLayout(container, params) } catch (_: Throwable) {}
            }
            FloatingLauncherPrefs.savePosition(this, params.x, params.y)
          } else {
            if (panelView == null) expandMenu() else collapseMenu()
          }
          true
        }
        else -> false
      }
    }

    bubbleView = container
    bubbleParams = params
    try {
      windowManager.addView(container, params)
    } catch (_: Throwable) {
      bubbleView = null
    }
  }

  private fun removeBubble() {
    bubbleView?.let { v ->
      try { windowManager.removeView(v) } catch (_: Throwable) {}
    }
    bubbleView = null
    bubbleParams = null
  }

  private fun clampBubbleToSafeArea() {
    val v = bubbleView ?: return
    val p = bubbleParams ?: return
    val dm = screenMetrics()
    val size = dp(52)
    p.x = p.x.coerceIn(dp(8), (dm.widthPixels - size - dp(8)).coerceAtLeast(dp(8)))
    p.y = p.y.coerceIn(dp(36), (dm.heightPixels - size - dp(72)).coerceAtLeast(dp(36)))
    try { windowManager.updateViewLayout(v, p) } catch (_: Throwable) {}
  }

  private fun expandMenu() {
    if (panelView != null) return
    val visible = FloatingLauncherPrefs.getVisibleActions(this)
    val enabledTabs = listOf("note", "task", "habit", "expense").filter { visible[it] != false }
    if (enabledTabs.isEmpty()) return
    if (!enabledTabs.contains(activeTab)) activeTab = enabledTabs.first()

    val dm = screenMetrics()
    val cardWidth = dp(312).coerceAtMost(dm.widthPixels - dp(24))
    val params = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayType(),
      WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      y = dp(40)
      softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
    }

    val card = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14), dp(12), dp(14), dp(14))
      background = GradientDrawable().apply {
        cornerRadius = dp(22).toFloat()
        setColor(Color.parseColor("#FCFFFFFF"))
        setStroke(dp(1), Color.parseColor("#E2E8F0"))
      }
      elevation = dp(10).toFloat()
      isFocusableInTouchMode = true
      setOnKeyListener { _, keyCode, event ->
        if (keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
          collapseMenu()
          true
        } else {
          false
        }
      }
      setOnTouchListener { _, event ->
        if (event.action == MotionEvent.ACTION_OUTSIDE) {
          collapseMenu()
          true
        } else {
          false
        }
      }
    }

    // Header
    val header = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER_VERTICAL
    }
    val titleTv = TextView(this).apply {
      text = "LifeFlow Quick Actions"
      textSize = 14f
      setTextColor(Color.parseColor("#111318"))
      typeface = Typeface.DEFAULT_BOLD
      layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
    }
    val closeBtn = TextView(this).apply {
      text = "✕"
      textSize = 15f
      setPadding(dp(8), dp(2), dp(4), dp(2))
      setTextColor(Color.parseColor("#64748B"))
      setOnClickListener { collapseMenu() }
    }
    header.addView(titleTv)
    header.addView(closeBtn)
    card.addView(header)

    // Action Tabs
    val tabsRow = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      setPadding(0, dp(8), 0, dp(8))
    }
    val bodyContainer = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
    }
    val statusTv = TextView(this).apply {
      textSize = 12f
      setPadding(0, dp(6), 0, 0)
      visibility = View.GONE
    }

    fun renderTabsAndBody() {
      tabsRow.removeAllViews()
      for (tab in enabledTabs) {
        val isActive = tab == activeTab
        val btn = TextView(this).apply {
          text = tab.replaceFirstChar { it.uppercase() }
          textSize = 12f
          gravity = Gravity.CENTER
          setPadding(dp(10), dp(6), dp(10), dp(6))
          setTextColor(if (isActive) Color.WHITE else Color.parseColor("#475569"))
          typeface = if (isActive) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
          background = GradientDrawable().apply {
            cornerRadius = dp(99).toFloat()
            setColor(if (isActive) Color.parseColor("#2563EB") else Color.parseColor("#F1F5F9"))
          }
          layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(4)
          }
          setOnClickListener {
            activeTab = tab
            editingNoteId = null
            statusTv.visibility = View.GONE
            renderTabsAndBody()
          }
        }
        tabsRow.addView(btn)
      }
      renderActiveForm(bodyContainer, statusTv)
    }

    val maxScrollHeight = (dm.heightPixels * 0.42f).toInt().coerceAtLeast(dp(200))
    val scrollWrap = ScrollView(this).apply {
      isFillViewport = true
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      )
      addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ ->
        if (v.height > maxScrollHeight && v.layoutParams.height != maxScrollHeight) {
          v.layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            maxScrollHeight,
          )
        }
      }
    }
    scrollWrap.addView(bodyContainer)
    card.addView(tabsRow)
    card.addView(scrollWrap)
    card.addView(statusTv)
    renderTabsAndBody()

    params.height = WindowManager.LayoutParams.WRAP_CONTENT

    panelView = card
    panelParams = params
    try {
      windowManager.addView(card, params)
    } catch (_: Throwable) {
      panelView = null
    }
  }

  private fun collapseMenu() {
    panelView?.let { v ->
      try { windowManager.removeView(v) } catch (_: Throwable) {}
    }
    panelView = null
    panelParams = null
  }

  private fun styledInput(hintText: String, multiline: Boolean = false, numberOnly: Boolean = false): EditText =
    EditText(this).apply {
      hint = hintText
      textSize = 13f
      setTextColor(Color.parseColor("#111318"))
      setHintTextColor(Color.parseColor("#94A3B8"))
      setPadding(dp(10), dp(8), dp(10), dp(8))
      background = GradientDrawable().apply {
        cornerRadius = dp(10).toFloat()
        setColor(Color.parseColor("#F8FAFC"))
        setStroke(dp(1), Color.parseColor("#CBD5E1"))
      }
      if (multiline) {
        minLines = 2
        maxLines = 4
        gravity = Gravity.TOP or Gravity.START
      } else {
        isSingleLine = true
      }
      if (numberOnly) {
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
      }
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
      ).apply { bottomMargin = dp(8) }
    }

  private fun primaryButton(label: String, onClick: () -> Unit): Button =
    Button(this).apply {
      text = label
      textSize = 13f
      isAllCaps = false
      setTextColor(Color.WHITE)
      background = GradientDrawable().apply {
        cornerRadius = dp(12).toFloat()
        setColor(Color.parseColor("#2563EB"))
      }
      setOnClickListener { onClick() }
    }

  private fun setStatus(statusTv: TextView, msg: String, isError: Boolean = false) {
    statusTv.text = msg
    statusTv.setTextColor(Color.parseColor(if (isError) "#DC2626" else "#16A34A"))
    statusTv.visibility = View.VISIBLE
  }

  private fun todayYmd(offsetDays: Int = 0): String {
    val cal = Calendar.getInstance()
    cal.add(Calendar.DAY_OF_YEAR, offsetDays)
    return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(cal.time)
  }

  private fun renderActiveForm(container: LinearLayout, statusTv: TextView) {
    container.removeAllViews()
    val token = FloatingLauncherPrefs.getSessionToken(this)
    if (token.isNullOrEmpty()) {
      val tv = TextView(this).apply {
        text = "Please sign in inside LifeFlow to sync quick actions."
        textSize = 12.5f
        setTextColor(Color.parseColor("#475569"))
      }
      container.addView(tv)
      return
    }

    when (activeTab) {
      "note" -> {
        val titleInput = styledInput("Note title...")
        val contentInput = styledInput("Write a quick note...", multiline = true)
        val saveBtn = primaryButton(if (editingNoteId != null) "Update Note" else "Save Note") {
          val title = titleInput.text.toString().trim()
          val content = contentInput.text.toString().trim()
          if (title.isEmpty()) {
            setStatus(statusTv, "Note title is required.", true)
            return@primaryButton
          }
          val nid = editingNoteId
          val path = if (nid != null) "/api/notes/$nid" else "/api/notes"
          val method = if (nid != null) "PATCH" else "POST"
          val body = JSONObject().apply {
            put("title", title)
            put("content", if (content.isEmpty()) " " else content)
          }
          submitToBackend(path, method, body, statusTv, "note") {
            titleInput.setText("")
            contentInput.setText("")
            editingNoteId = null
          }
        }
        container.addView(titleInput)
        container.addView(contentInput)
        container.addView(saveBtn)
      }

      "task" -> {
        val titleInput = styledInput("Task title...")
        val dateChipRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(8) }
        }
        fun renderTaskChips() {
          dateChipRow.removeAllViews()
          listOf("today" to "Today", "tomorrow" to "Tomorrow").forEach { (k, lbl) ->
            val act = selectedDuePreset == k
            dateChipRow.addView(TextView(this).apply {
              text = lbl
              textSize = 11.5f
              setPadding(dp(10), dp(5), dp(10), dp(5))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#334155"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#2563EB") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(6) }
              setOnClickListener { selectedDuePreset = k; renderTaskChips() }
            })
          }
          listOf("low" to "Low", "medium" to "Med", "high" to "High").forEach { (k, lbl) ->
            val act = selectedPriority == k
            dateChipRow.addView(TextView(this).apply {
              text = lbl
              textSize = 11.5f
              setPadding(dp(9), dp(5), dp(9), dp(5))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#334155"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#0EA5E9") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(4) }
              setOnClickListener { selectedPriority = k; renderTaskChips() }
            })
          }
        }
        renderTaskChips()
        val saveBtn = primaryButton("Save Task") {
          val title = titleInput.text.toString().trim()
          if (title.isEmpty()) {
            setStatus(statusTv, "Task title is required.", true)
            return@primaryButton
          }
          val due = if (selectedDuePreset == "tomorrow") todayYmd(1) else todayYmd(0)
          val body = JSONObject().apply {
            put("title", title)
            put("dueDate", due)
            put("priority", selectedPriority)
          }
          submitToBackend("/api/tasks", "POST", body, statusTv, "task") {
            titleInput.setText("")
          }
        }
        container.addView(titleInput)
        container.addView(dateChipRow)
        container.addView(saveBtn)
      }

      "habit" -> {
        val nameInput = styledInput("New habit name...")
        val freqRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(8) }
        }
        fun renderFreq() {
          freqRow.removeAllViews()
          listOf("daily" to "Daily", "weekly" to "Weekly").forEach { (k, lbl) ->
            val act = selectedFrequency == k
            freqRow.addView(TextView(this).apply {
              text = lbl
              textSize = 11.5f
              setPadding(dp(10), dp(5), dp(10), dp(5))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#334155"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#2563EB") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(6) }
              setOnClickListener { selectedFrequency = k; renderFreq() }
            })
          }
        }
        renderFreq()
        val createBtn = primaryButton("Create Habit") {
          val name = nameInput.text.toString().trim()
          if (name.isEmpty()) {
            setStatus(statusTv, "Habit name is required.", true)
            return@primaryButton
          }
          val body = JSONObject().apply {
            put("name", name)
            put("frequency", selectedFrequency)
          }
          submitToBackend("/api/habits", "POST", body, statusTv, "habit") {
            nameInput.setText("")
            loadHabitsCheckinList(container, statusTv)
          }
        }
        container.addView(nameInput)
        container.addView(freqRow)
        container.addView(createBtn)
        loadHabitsCheckinList(container, statusTv)
      }

      "expense" -> {
        val amtInput = styledInput("Amount (₹)", numberOnly = true)
        val noteInput = styledInput("Optional note...")
        val catRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(8) }
        }
        fun renderCats() {
          catRow.removeAllViews()
          listOf("Food", "Transport", "Shopping", "Bills", "Other").forEach { cat ->
            val act = selectedCategory == cat
            catRow.addView(TextView(this).apply {
              text = cat
              textSize = 11f
              setPadding(dp(8), dp(5), dp(8), dp(5))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#334155"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#2563EB") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(4) }
              setOnClickListener { selectedCategory = cat; renderCats() }
            })
          }
        }
        renderCats()
        val saveBtn = primaryButton("Save Expense") {
          val amt = amtInput.text.toString().trim().toDoubleOrNull()
          if (amt == null || amt <= 0) {
            setStatus(statusTv, "Enter a valid positive amount.", true)
            return@primaryButton
          }
          val body = JSONObject().apply {
            put("amount", amt)
            put("entryType", "expense")
            put("category", selectedCategory)
            put("date", todayYmd(0))
            val desc = noteInput.text.toString().trim()
            if (desc.isNotEmpty()) put("description", desc)
          }
          submitToBackend("/api/expenses", "POST", body, statusTv, "expense") {
            amtInput.setText("")
            noteInput.setText("")
          }
        }
        container.addView(amtInput)
        container.addView(catRow)
        container.addView(noteInput)
        container.addView(saveBtn)
      }
    }
  }

  private fun loadHabitsCheckinList(container: LinearLayout, statusTv: TextView) {
    val token = FloatingLauncherPrefs.getSessionToken(this) ?: return
    val baseUrl = FloatingLauncherPrefs.getApiBaseUrl(this)
    ioExecutor.execute {
      try {
        val conn = (URL("$baseUrl/api/habits").openConnection() as HttpURLConnection).apply {
          requestMethod = "GET"
          connectTimeout = 5000
          readTimeout = 5000
          setRequestProperty("Authorization", "Bearer $token")
          setRequestProperty("Accept", "application/json")
        }
        if (conn.responseCode in 200..299) {
          val raw = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
          val habits = JSONObject(raw).optJSONArray("habits") ?: JSONArray()
          mainHandler.post {
            if (activeTab != "habit") return@post
            val listWrap = LinearLayout(this).apply {
              orientation = LinearLayout.VERTICAL
              setPadding(0, dp(8), 0, 0)
            }
            val limit = minOf(3, habits.length())
            for (i in 0 until limit) {
              val h = habits.getJSONObject(i)
              val hid = h.optString("_id")
              val hname = h.optString("name", "Habit")
              val row = TextView(this).apply {
                text = "✓ Check in: $hname"
                textSize = 12f
                setPadding(dp(10), dp(7), dp(10), dp(7))
                setTextColor(Color.parseColor("#1E293B"))
                background = GradientDrawable().apply {
                  cornerRadius = dp(10).toFloat()
                  setColor(Color.parseColor("#F1F5F9"))
                }
                layoutParams = LinearLayout.LayoutParams(
                  LinearLayout.LayoutParams.MATCH_PARENT,
                  LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { topMargin = dp(4) }
                setOnClickListener {
                  val logBody = JSONObject().apply {
                    put("habitId", hid)
                    put("completed", true)
                    put("status", "completed")
                    put("date", todayYmd(0))
                  }
                  submitToBackend("/api/habits/log", "POST", logBody, statusTv, "habitLog") {}
                }
              }
              listWrap.addView(row)
            }
            container.addView(listWrap)
          }
        }
      } catch (_: Throwable) {
      }
    }
  }

  private fun submitToBackend(
    apiPath: String,
    method: String,
    payload: JSONObject,
    statusTv: TextView,
    entityType: String,
    onSuccessUi: () -> Unit,
  ) {
    if (isSubmitting) return
    val token = FloatingLauncherPrefs.getSessionToken(this)
    if (token.isNullOrEmpty()) {
      setStatus(statusTv, "Sign in required.", true)
      return
    }
    isSubmitting = true
    setStatus(statusTv, "Saving...", false)
    val baseUrl = FloatingLauncherPrefs.getApiBaseUrl(this)
    val idempotencyKey = UUID.randomUUID().toString()

    ioExecutor.execute {
      try {
        val conn = (URL("$baseUrl$apiPath").openConnection() as HttpURLConnection).apply {
          requestMethod = method
          connectTimeout = 6000
          readTimeout = 8000
          doOutput = true
          setRequestProperty("Authorization", "Bearer $token")
          setRequestProperty("Content-Type", "application/json")
          setRequestProperty("Accept", "application/json")
          setRequestProperty("X-LifeFlow-Idempotency-Key", idempotencyKey)
        }
        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
          it.write(payload.toString())
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val respText = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: "{}"
        mainHandler.post {
          isSubmitting = false
          if (code in 200..299) {
            setStatus(statusTv, "Saved & synced ✓", false)
            onSuccessUi()
          } else {
            val errMsg = try {
              JSONObject(respText).optString("error", "Request failed ($code)")
            } catch (_: Throwable) {
              "Request failed ($code)"
            }
            setStatus(statusTv, errMsg, true)
          }
        }
      } catch (_: Throwable) {
        FloatingLauncherPrefs.enqueueOfflineAction(
          this,
          JSONObject().apply {
            put("entityType", entityType)
            put("apiPath", apiPath)
            put("method", method)
            put("payload", payload)
            put("createdAt", Date().time)
          },
        )
        mainHandler.post {
          isSubmitting = false
          setStatus(statusTv, "Offline — queued for sync when reconnected.", false)
          onSuccessUi()
        }
      }
    }
  }
}
