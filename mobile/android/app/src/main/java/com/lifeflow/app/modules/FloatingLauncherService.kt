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
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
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
  private var selectedTaskFilter = "pending"
  private var selectedFrequency = "daily"
  private var selectedCategory = "Food"
  private var selectedExpenseDatePreset = "today"
  private var editingNoteId: String? = null
  private var editingTaskId: String? = null
  private var draftNoteTitle = ""
  private var draftNoteContent = ""
  private var draftTaskTitle = ""
  private var draftHabitName = ""
  private var draftExpenseAmt = ""
  private var draftExpenseDesc = ""
  private var autosaveRunnable: Runnable? = null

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
    val cardWidth = dp(320).coerceAtMost(dm.widthPixels - dp(20))
    val params = WindowManager.LayoutParams(
      cardWidth,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayType(),
      WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
      PixelFormat.TRANSLUCENT,
    ).apply {
      gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
      y = dp(36)
      @Suppress("DEPRECATION")
      softInputMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
      } else {
        WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      }
    }

    val card = object : LinearLayout(this) {
      override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.action == KeyEvent.ACTION_UP) {
          collapseMenu()
          return true
        }
        return super.dispatchKeyEvent(event)
      }
    }.apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(14), dp(12), dp(14), dp(14))
      background = GradientDrawable().apply {
        cornerRadius = dp(22).toFloat()
        setColor(Color.parseColor("#FCFFFFFF"))
        setStroke(dp(1), Color.parseColor("#E2E8F0"))
      }
      elevation = dp(10).toFloat()
      isFocusable = true
      isFocusableInTouchMode = true
      setOnTouchListener { view, event ->
        if (event.action == MotionEvent.ACTION_OUTSIDE) {
          if (!isSubmitting && !hasFocusedEditText(view)) {
            collapseMenu()
            true
          } else {
            false
          }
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

    var maxScrollHeight = (dm.heightPixels * 0.48f).toInt().coerceAtLeast(dp(200))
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
    card.viewTreeObserver.addOnGlobalLayoutListener {
      val rect = Rect()
      card.getWindowVisibleDisplayFrame(rect)
      val visibleH = rect.height()
      if (visibleH > 0) {
        val nextMax = (visibleH - dp(140)).coerceIn(dp(140), (dm.heightPixels * 0.52f).toInt())
        if (abs(nextMax - maxScrollHeight) > dp(12)) {
          maxScrollHeight = nextMax
          if (scrollWrap.height > maxScrollHeight) {
            scrollWrap.layoutParams = LinearLayout.LayoutParams(
              LinearLayout.LayoutParams.MATCH_PARENT,
              maxScrollHeight,
            )
          }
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
    autosaveRunnable?.let { mainHandler.removeCallbacks(it) }
    autosaveRunnable = null
    panelView?.let { v ->
      try { windowManager.removeView(v) } catch (_: Throwable) {}
    }
    panelView = null
    panelParams = null
  }

  private fun hasFocusedEditText(root: View): Boolean {
    if (root is EditText && root.hasFocus()) return true
    if (root is ViewGroup) {
      for (i in 0 until root.childCount) {
        if (hasFocusedEditText(root.getChildAt(i))) return true
      }
    }
    return false
  }

  private fun onTextChanged(input: EditText, handler: (String) -> Unit) {
    input.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: Editable?) { handler(s?.toString() ?: "") }
    })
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
        val titleInput = styledInput("Note title...").apply { setText(draftNoteTitle) }
        val contentInput = styledInput("Write a quick note...", multiline = true).apply { setText(draftNoteContent) }
        val listWrap = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(0, dp(8), 0, 0)
        }
        lateinit var saveBtn: Button
        fun scheduleNoteAutosave() {
          autosaveRunnable?.let { mainHandler.removeCallbacks(it) }
          val nid = editingNoteId ?: return
          val t = titleInput.text.toString().trim()
          val c = contentInput.text.toString().trim()
          if (t.isEmpty()) return
          val r = Runnable {
            if (activeTab != "note" || editingNoteId != nid || isSubmitting) return@Runnable
            val body = JSONObject().apply {
              put("title", t)
              put("content", if (c.isEmpty()) " " else c)
            }
            submitToBackend("/api/notes/$nid", "PATCH", body, statusTv, "note", quietStatus = "Autosaved ✓") {
              loadRecentNotesList(listWrap, titleInput, contentInput, saveBtn, statusTv)
            }
          }
          autosaveRunnable = r
          mainHandler.postDelayed(r, 1500L)
        }
        onTextChanged(titleInput) {
          draftNoteTitle = it
          scheduleNoteAutosave()
        }
        onTextChanged(contentInput) {
          draftNoteContent = it
          scheduleNoteAutosave()
        }
        saveBtn = primaryButton(if (editingNoteId != null) "Update Note" else "Save Note") {
          autosaveRunnable?.let { mainHandler.removeCallbacks(it) }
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
            draftNoteTitle = ""
            draftNoteContent = ""
            editingNoteId = null
            saveBtn.text = "Save Note"
            loadRecentNotesList(listWrap, titleInput, contentInput, saveBtn, statusTv)
          }
        }
        container.addView(titleInput)
        container.addView(contentInput)
        container.addView(saveBtn)
        container.addView(listWrap)
        loadRecentNotesList(listWrap, titleInput, contentInput, saveBtn, statusTv)
      }

      "task" -> {
        val titleInput = styledInput("Task title...").apply { setText(draftTaskTitle) }
        onTextChanged(titleInput) { draftTaskTitle = it }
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
        val listWrap = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(0, dp(8), 0, 0)
        }
        val filterRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          setPadding(0, dp(8), 0, dp(4))
        }
        lateinit var saveBtn: Button
        fun renderTaskFilterRow() {
          filterRow.removeAllViews()
          listOf("pending" to "Pending", "overdue" to "Overdue", "done" to "Done").forEach { (k, lbl) ->
            val act = selectedTaskFilter == k
            filterRow.addView(TextView(this).apply {
              text = lbl
              textSize = 11f
              setPadding(dp(9), dp(4), dp(9), dp(4))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#475569"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#0F172A") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(5) }
              setOnClickListener {
                selectedTaskFilter = k
                renderTaskFilterRow()
                loadTasksList(listWrap, titleInput, saveBtn, statusTv, ::renderTaskChips)
              }
            })
          }
        }
        renderTaskFilterRow()
        saveBtn = primaryButton(if (editingTaskId != null) "Update Task" else "Save Task") {
          val title = titleInput.text.toString().trim()
          if (title.isEmpty()) {
            setStatus(statusTv, "Task title is required.", true)
            return@primaryButton
          }
          val due = if (selectedDuePreset == "tomorrow") todayYmd(1) else todayYmd(0)
          val tid = editingTaskId
          val path = if (tid != null) "/api/tasks/$tid" else "/api/tasks"
          val method = if (tid != null) "PATCH" else "POST"
          val body = JSONObject().apply {
            put("title", title)
            put("dueDate", due)
            put("priority", selectedPriority)
          }
          submitToBackend(path, method, body, statusTv, "task") {
            titleInput.setText("")
            draftTaskTitle = ""
            editingTaskId = null
            saveBtn.text = "Save Task"
            loadTasksList(listWrap, titleInput, saveBtn, statusTv, ::renderTaskChips)
          }
        }
        container.addView(titleInput)
        container.addView(dateChipRow)
        container.addView(saveBtn)
        container.addView(filterRow)
        container.addView(listWrap)
        loadTasksList(listWrap, titleInput, saveBtn, statusTv, ::renderTaskChips)
      }

      "habit" -> {
        val nameInput = styledInput("New habit name...").apply { setText(draftHabitName) }
        onTextChanged(nameInput) { draftHabitName = it }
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
        val listWrap = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(0, dp(8), 0, 0)
        }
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
            draftHabitName = ""
            loadHabitsCheckinList(listWrap, statusTv)
          }
        }
        container.addView(nameInput)
        container.addView(freqRow)
        container.addView(createBtn)
        container.addView(listWrap)
        loadHabitsCheckinList(listWrap, statusTv)
      }

      "expense" -> {
        val amtInput = styledInput("Amount (₹)", numberOnly = true).apply { setText(draftExpenseAmt) }
        onTextChanged(amtInput) { draftExpenseAmt = it }
        val noteInput = styledInput("Optional description...").apply { setText(draftExpenseDesc) }
        onTextChanged(noteInput) { draftExpenseDesc = it }
        val catRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(6) }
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
        val expDateRow = LinearLayout(this).apply {
          orientation = LinearLayout.HORIZONTAL
          layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
          ).apply { bottomMargin = dp(8) }
        }
        fun renderExpDates() {
          expDateRow.removeAllViews()
          listOf("today" to "Today", "yesterday" to "Yesterday").forEach { (k, lbl) ->
            val act = selectedExpenseDatePreset == k
            expDateRow.addView(TextView(this).apply {
              text = lbl
              textSize = 11f
              setPadding(dp(9), dp(4), dp(9), dp(4))
              setTextColor(if (act) Color.WHITE else Color.parseColor("#334155"))
              background = GradientDrawable().apply {
                cornerRadius = dp(99).toFloat()
                setColor(if (act) Color.parseColor("#0EA5E9") else Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { marginEnd = dp(6) }
              setOnClickListener { selectedExpenseDatePreset = k; renderExpDates() }
            })
          }
        }
        renderExpDates()
        val listWrap = LinearLayout(this).apply {
          orientation = LinearLayout.VERTICAL
          setPadding(0, dp(8), 0, 0)
        }
        val saveBtn = primaryButton("Save Expense") {
          val amt = amtInput.text.toString().trim().toDoubleOrNull()
          if (amt == null || amt <= 0) {
            setStatus(statusTv, "Enter a valid positive amount.", true)
            return@primaryButton
          }
          val expDate = if (selectedExpenseDatePreset == "yesterday") todayYmd(-1) else todayYmd(0)
          val body = JSONObject().apply {
            put("amount", amt)
            put("entryType", "expense")
            put("category", selectedCategory)
            put("date", expDate)
            val desc = noteInput.text.toString().trim()
            if (desc.isNotEmpty()) put("description", desc)
          }
          submitToBackend("/api/expenses", "POST", body, statusTv, "expense") {
            amtInput.setText("")
            noteInput.setText("")
            draftExpenseAmt = ""
            draftExpenseDesc = ""
            loadRecentExpensesList(listWrap)
          }
        }
        container.addView(amtInput)
        container.addView(catRow)
        container.addView(expDateRow)
        container.addView(noteInput)
        container.addView(saveBtn)
        container.addView(listWrap)
        loadRecentExpensesList(listWrap)
      }
    }
  }

  private fun fetchJson(apiPath: String): JSONObject? {
    var token = FloatingLauncherPrefs.getSessionToken(this) ?: return null
    val baseUrl = FloatingLauncherPrefs.getApiBaseUrl(this)
    for (attempt in 0..1) {
      val conn = (URL("$baseUrl$apiPath").openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5000
        readTimeout = 6000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept", "application/json")
      }
      val code = conn.responseCode
      if (code in 200..299) {
        val raw = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
        return JSONObject(raw)
      }
      if (code == 401 && attempt == 0) {
        val refreshed = FloatingLauncherPrefs.tryRefreshSession(this, baseUrl) ?: return null
        token = refreshed
        continue
      }
      return null
    }
    return null
  }

  private fun sectionHeader(textLabel: String): TextView =
    TextView(this).apply {
      text = textLabel
      textSize = 11f
      typeface = Typeface.DEFAULT_BOLD
      setTextColor(Color.parseColor("#64748B"))
      setPadding(0, dp(2), 0, dp(4))
    }

  private fun loadRecentNotesList(
    listWrap: LinearLayout,
    titleInput: EditText,
    contentInput: EditText,
    saveBtn: Button,
    statusTv: TextView,
  ) {
    ioExecutor.execute {
      try {
        val json = fetchJson("/api/notes?limit=5") ?: return@execute
        val notes = json.optJSONArray("notes") ?: JSONArray()
        mainHandler.post {
          if (activeTab != "note") return@post
          listWrap.removeAllViews()
          if (notes.length() == 0) {
            listWrap.addView(sectionHeader("No recent notes"))
            return@post
          }
          listWrap.addView(sectionHeader("Recent notes (tap to edit)"))
          val limit = minOf(4, notes.length())
          for (i in 0 until limit) {
            val n = notes.getJSONObject(i)
            val nid = n.optString("_id")
            val nTitle = n.optString("title", "Untitled")
            val nContent = n.optString("content", "")
            listWrap.addView(TextView(this).apply {
              text = if (n.optBoolean("pinned", false)) "📌 $nTitle" else "📝 $nTitle"
              textSize = 12f
              maxLines = 1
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
                editingNoteId = nid
                draftNoteTitle = nTitle
                draftNoteContent = nContent.trim()
                titleInput.setText(nTitle)
                contentInput.setText(nContent.trim())
                saveBtn.text = "Update Note"
                setStatus(statusTv, "Editing note · autosave on", false)
              }
            })
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun loadTasksList(
    listWrap: LinearLayout,
    titleInput: EditText,
    saveBtn: Button,
    statusTv: TextView,
    renderTaskChips: () -> Unit,
  ) {
    ioExecutor.execute {
      try {
        val json = fetchJson("/api/tasks?includeCompleted=true") ?: return@execute
        val allTasks = json.optJSONArray("tasks") ?: JSONArray()
        val today = todayYmd(0)
        val filtered = mutableListOf<JSONObject>()
        for (i in 0 until allTasks.length()) {
          val t = allTasks.getJSONObject(i)
          val done = t.optBoolean("completed", false)
          val due = t.optString("dueDate", "").take(10)
          val overdue = !done && due.isNotEmpty() && due < today
          val matches = when (selectedTaskFilter) {
            "done" -> done
            "overdue" -> overdue
            else -> !done
          }
          if (matches) filtered.add(t)
        }
        mainHandler.post {
          if (activeTab != "task") return@post
          listWrap.removeAllViews()
          if (filtered.isEmpty()) {
            listWrap.addView(sectionHeader("No ${selectedTaskFilter} tasks"))
            return@post
          }
          listWrap.addView(sectionHeader("${filtered.size} ${selectedTaskFilter} task(s)"))
          for (t in filtered.take(5)) {
            val tid = t.optString("_id")
            val tTitle = t.optString("title", "Task")
            val tPri = t.optString("priority", "medium")
            val tDue = t.optString("dueDate", "").take(10)
            val tDone = t.optBoolean("completed", false)
            val isOverdue = !tDone && tDue.isNotEmpty() && tDue < today

            val row = LinearLayout(this).apply {
              orientation = LinearLayout.HORIZONTAL
              gravity = Gravity.CENTER_VERTICAL
              setPadding(dp(8), dp(6), dp(8), dp(6))
              background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(Color.parseColor(if (isOverdue) "#FEF2F2" else "#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { topMargin = dp(4) }
            }
            val toggleBtn = TextView(this).apply {
              text = if (tDone) "↺" else "✓"
              textSize = 13f
              typeface = Typeface.DEFAULT_BOLD
              gravity = Gravity.CENTER
              setTextColor(if (tDone) Color.parseColor("#475569") else Color.parseColor("#2563EB"))
              setPadding(dp(6), dp(4), dp(8), dp(4))
              setOnClickListener {
                val body = JSONObject().apply { put("completed", !tDone) }
                submitToBackend("/api/tasks/$tid", "PATCH", body, statusTv, "task") {
                  loadTasksList(listWrap, titleInput, saveBtn, statusTv, renderTaskChips)
                }
              }
            }
            val textCol = LinearLayout(this).apply {
              orientation = LinearLayout.VERTICAL
              layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
              setOnClickListener {
                editingTaskId = tid
                draftTaskTitle = tTitle
                titleInput.setText(tTitle)
                selectedPriority = if (tPri in listOf("low", "medium", "high")) tPri else "medium"
                selectedDuePreset = if (tDue == todayYmd(1)) "tomorrow" else "today"
                renderTaskChips()
                saveBtn.text = "Update Task"
                setStatus(statusTv, "Editing task", false)
              }
            }
            textCol.addView(TextView(this).apply {
              text = tTitle
              textSize = 12f
              maxLines = 1
              setTextColor(Color.parseColor("#0F172A"))
            })
            val subParts = mutableListOf(tPri.uppercase(Locale.US))
            if (tDue.isNotEmpty()) subParts.add(if (isOverdue) "Overdue · $tDue" else tDue)
            textCol.addView(TextView(this).apply {
              text = subParts.joinToString(" · ")
              textSize = 10.5f
              setTextColor(Color.parseColor(if (isOverdue) "#DC2626" else "#64748B"))
            })
            row.addView(toggleBtn)
            row.addView(textCol)
            listWrap.addView(row)
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun loadHabitsCheckinList(listWrap: LinearLayout, statusTv: TextView) {
    ioExecutor.execute {
      try {
        val json = fetchJson("/api/habits") ?: return@execute
        val habits = json.optJSONArray("habits") ?: JSONArray()
        val today = todayYmd(0)
        mainHandler.post {
          if (activeTab != "habit") return@post
          listWrap.removeAllViews()
          if (habits.length() == 0) {
            listWrap.addView(sectionHeader("No habits yet"))
            return@post
          }
          var doneCount = 0
          for (i in 0 until habits.length()) {
            val h = habits.getJSONObject(i)
            if (h.optBoolean("completedToday", false)) doneCount++
          }
          listWrap.addView(sectionHeader("Today: $doneCount/${habits.length()} completed"))
          val limit = minOf(5, habits.length())
          for (i in 0 until limit) {
            val h = habits.getJSONObject(i)
            val hid = h.optString("_id")
            val hname = h.optString("name", "Habit")
            val completedToday = h.optBoolean("completedToday", false)
            val streak = h.optInt("currentStreak", h.optInt("streak", 0))
            val row = TextView(this).apply {
              val mark = if (completedToday) "✓" else "○"
              val streakLabel = if (streak > 0) " · 🔥 ${streak}d" else ""
              text = "$mark $hname$streakLabel"
              textSize = 12f
              setPadding(dp(10), dp(7), dp(10), dp(7))
              setTextColor(Color.parseColor(if (completedToday) "#166534" else "#1E293B"))
              background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(Color.parseColor(if (completedToday) "#DCFCE7" else "#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { topMargin = dp(4) }
              setOnClickListener {
                val nextCompleted = !completedToday
                val logBody = JSONObject().apply {
                  put("habitId", hid)
                  put("completed", nextCompleted)
                  put("status", if (nextCompleted) "completed" else "pending")
                  put("date", today)
                }
                submitToBackend("/api/habits/log", "POST", logBody, statusTv, "habitLog") {
                  loadHabitsCheckinList(listWrap, statusTv)
                }
              }
            }
            listWrap.addView(row)
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun loadRecentExpensesList(listWrap: LinearLayout) {
    ioExecutor.execute {
      try {
        val json = fetchJson("/api/expenses?limit=4") ?: return@execute
        val expenses = json.optJSONArray("expenses") ?: JSONArray()
        mainHandler.post {
          if (activeTab != "expense") return@post
          listWrap.removeAllViews()
          if (expenses.length() == 0) {
            listWrap.addView(sectionHeader("No recent expenses"))
            return@post
          }
          listWrap.addView(sectionHeader("Recent expenses"))
          val limit = minOf(3, expenses.length())
          for (i in 0 until limit) {
            val ex = expenses.getJSONObject(i)
            val amt = ex.optDouble("amount", 0.0)
            val cat = ex.optString("category", "Other")
            val dt = ex.optString("date", "").take(10)
            val desc = ex.optString("description", "").trim()
            val amtStr = if (amt % 1.0 == 0.0) amt.toInt().toString() else String.format(Locale.US, "%.2f", amt)
            listWrap.addView(TextView(this).apply {
              text = "₹$amtStr · $cat${if (desc.isNotEmpty()) " · $desc" else ""} ($dt)"
              textSize = 11.5f
              maxLines = 1
              setPadding(dp(10), dp(6), dp(10), dp(6))
              setTextColor(Color.parseColor("#1E293B"))
              background = GradientDrawable().apply {
                cornerRadius = dp(10).toFloat()
                setColor(Color.parseColor("#F1F5F9"))
              }
              layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
              ).apply { topMargin = dp(4) }
            })
          }
        }
      } catch (_: Throwable) {}
    }
  }

  private fun submitToBackend(
    apiPath: String,
    method: String,
    payload: JSONObject,
    statusTv: TextView,
    entityType: String,
    quietStatus: String? = null,
    onSuccessUi: () -> Unit,
  ) {
    if (isSubmitting) return
    val token = FloatingLauncherPrefs.getSessionToken(this)
    if (token.isNullOrEmpty()) {
      setStatus(statusTv, "Sign in required.", true)
      return
    }
    isSubmitting = true
    if (quietStatus == null) setStatus(statusTv, "Saving...", false)
    val baseUrl = FloatingLauncherPrefs.getApiBaseUrl(this)
    val idempotencyKey = UUID.randomUUID().toString()

    ioExecutor.execute {
      try {
        var activeToken = token
        var code = 0
        var respText = "{}"
        for (attempt in 0..1) {
          val conn = (URL("$baseUrl$apiPath").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 6000
            readTimeout = 8000
            doOutput = true
            setRequestProperty("Authorization", "Bearer $activeToken")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
            setRequestProperty("X-LifeFlow-Idempotency-Key", idempotencyKey)
          }
          OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
            it.write(payload.toString())
          }
          code = conn.responseCode
          if (code == 401 && attempt == 0) {
            val refreshed = FloatingLauncherPrefs.tryRefreshSession(this, baseUrl)
            if (!refreshed.isNullOrEmpty()) {
              activeToken = refreshed
              continue
            }
          }
          val stream = if (code in 200..299) conn.inputStream else conn.errorStream
          respText = stream?.let { BufferedReader(InputStreamReader(it)).use { r -> r.readText() } } ?: "{}"
          break
        }
        mainHandler.post {
          isSubmitting = false
          if (code in 200..299) {
            setStatus(statusTv, quietStatus ?: "Saved & synced ✓", false)
            onSuccessUi()
          } else if (code == 401 || code == 403) {
            setStatus(statusTv, "Session expired. Please open LifeFlow to sign in again.", true)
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
            put("idempotencyKey", idempotencyKey)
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
