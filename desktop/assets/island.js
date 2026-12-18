;(function () {
  const api = window.lifeflowIsland
  if (!api) return

  let state = {
    snapshot: null,
    resolvedTheme: 'light',
    settings: null,
    desktopIntelligenceEnabled: true,
    expanded: false,
    activePanel: (() => {
      try { return localStorage.getItem('lf_island_active_tab') || 'today' } catch { return 'today' }
    })(),
    tasksSubTab: 'pending',
    studySubTab: 'analytics',
    focusSubTab: 'timer',
    notesSubTab: 'list',
    inFlight: false,
    academicCache: null,
    timerView: null,
    activity: null,
    activityTimer: null,
    activityHover: false,
    dragging: false,
    aiBusy: false,
    aiResult: null,
    aiHistory: [],
    analystResult: null,
    breakSeconds: 0,
    breakRunning: false,
    breakTimer: null,
    lastQuestion: '',
    selectedExpenseCategory: 'Food',
    selectedSubjectIdx: 0,
    actionFeedback: null,
    feedbackTimer: null,
    recording: false,
    recognition: null,
    confirmDeleteTaskId: null,
    editingTaskId: null,
    editingHabitId: null,
    noteSaveStatus: '',
    noteAutoSaveTimer: null,
    drafts: {
      taskTitle: '',
      taskPriority: 'medium',
      taskDueDate: '',
      habitName: '',
      noteId: null,
      noteTitle: '',
      noteContent: '',
      noteType: 'plain',
      noteSearch: '',
    },
  }

  const els = {
    pill: document.getElementById('island-pill'),
    pillDot: document.getElementById('pill-dot'),
    pillLabel: document.getElementById('pill-label'),
    pillBadge: document.getElementById('pill-badge'),
    pillWave: document.getElementById('pill-wave'),
    expanded: document.getElementById('island-expanded'),
    expDragZone: document.getElementById('exp-drag-zone'),
    expDot: document.getElementById('exp-dot'),
    expStatusText: document.getElementById('exp-status-text'),
    expFocusChip: document.getElementById('exp-focus-chip'),
    expSigninBtn: document.getElementById('exp-signin-btn'),
    expOpenBtn: document.getElementById('exp-open-btn'),
    expCollapseBtn: document.getElementById('exp-collapse-btn'),
    aiInput: document.getElementById('ai-input'),
    voiceBtn: document.getElementById('voice-btn'),
    aiSendBtn: document.getElementById('ai-send-btn'),
    voiceHint: document.getElementById('voice-hint'),
    expBody: document.getElementById('exp-body'),
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function fmtMmSs(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0))
    const mm = String(Math.floor(s / 60)).padStart(2, '0')
    const ss = String(s % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }

  function getGreeting() {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 17) return 'Good afternoon'
    return 'Good evening'
  }

  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light'
    state.resolvedTheme = resolved
    document.documentElement.setAttribute('data-theme', resolved)
  }

  function setFeedback(ok, message) {
    if (state.feedbackTimer) clearTimeout(state.feedbackTimer)
    state.actionFeedback = { ok: Boolean(ok), message: String(message || '') }
    renderExpandedBody()
    state.feedbackTimer = setTimeout(() => {
      state.actionFeedback = null
      if (state.expanded && state.activePanel !== 'ai') renderExpandedBody()
    }, 4000)
  }

  async function ensureAcademicLoaded(force = false) {
    if (state.academicCache && !force) return
    const res = await api.getAcademicContext()
    if (res?.ok) {
      state.academicCache = res
      if (state.expanded && (state.activePanel === 'study' || state.activePanel === 'focus')) {
        renderExpandedBody()
      }
    }
  }

  // ── Click-through outside visible interactive region ───────────────────────
  els.pill.addEventListener('mouseenter', () => {
    api.setMouseIgnore(false)
    if (state.activity) state.activityHover = true
  })
  els.pill.addEventListener('mouseleave', () => {
    if (!state.expanded && !state.dragging) api.setMouseIgnore(true)
    state.activityHover = false
  })
  els.expanded.addEventListener('mouseenter', () => api.setMouseIgnore(false))

  // ── Dragging ──────────────────────────────────────────────────────────────
  function setupDrag(el, onClickIfNotDragged) {
    if (!el) return
    let moved = false
    let lastX = 0
    let lastY = 0

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input, textarea, select')) return
      state.dragging = true
      moved = false
      lastX = e.screenX
      lastY = e.screenY
      api.setMouseIgnore(false)
      el.setPointerCapture(e.pointerId)
    })

    el.addEventListener('pointermove', (e) => {
      if (!state.dragging) return
      const dx = e.screenX - lastX
      const dy = e.screenY - lastY
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true
      if (moved) {
        lastX = e.screenX
        lastY = e.screenY
        api.moveBy(dx, dy)
      }
    })

    const finish = (e) => {
      if (!state.dragging) return
      state.dragging = false
      try { el.releasePointerCapture(e.pointerId) } catch {}
      if (moved) void api.commitPosition()
      else if (onClickIfNotDragged) onClickIfNotDragged()
    }

    el.addEventListener('pointerup', finish)
    el.addEventListener('pointercancel', finish)
  }

  setupDrag(els.pill, () => {
    if (state.activity?.deepLink && state.activity.openOnClick) {
      const link = state.activity.deepLink
      clearActivity()
      void api.openMainApp(link)
      return
    }
    void api.setExpanded(true)
  })
  setupDrag(els.expDragZone, null)

  // ── Compact & Activity Pill ───────────────────────────────────────────────
  function renderPill() {
    const snap = state.snapshot
    const isOnline = snap?.sync?.online !== false
    const isSyncing = snap?.sync?.phase === 'pushing' || snap?.sync?.phase === 'pulling' || state.aiBusy
    const timer = state.timerView ?? snap?.focus?.timer

    for (const dot of [els.pillDot, els.expDot]) {
      dot.classList.remove('online', 'offline', 'syncing')
      if (isSyncing || timer?.status === 'running') dot.classList.add('syncing')
      else if (!isOnline) dot.classList.add('offline')
      else dot.classList.add('online')
    }

    if (state.activity) {
      els.pill.classList.add('activity')
      els.pillLabel.textContent = state.activity.text
      els.pillBadge.classList.add('hidden')
      els.pillWave.classList.toggle('hidden', !state.activity.wave)
      return
    }

    els.pill.classList.remove('activity')
    els.pillWave.classList.add('hidden')

    if (timer && (timer.status === 'running' || timer.status === 'paused')) {
      els.pillLabel.textContent = `${fmtMmSs(timer.elapsedSeconds)} · ${timer.subjectName}`
      els.pillBadge.classList.add('hidden')
      return
    }

    if (!snap || !snap.authenticated) {
      els.pillLabel.textContent = 'LifeFlow'
      els.pillBadge.classList.add('hidden')
      return
    }

    const tasks = snap.overview.tasksRemaining
    const unread = snap.overview.unreadNotificationsCount
    els.pillLabel.textContent = tasks > 0 ? `${tasks} task${tasks === 1 ? '' : 's'}` : 'LifeFlow'
    if (unread > 0) {
      els.pillBadge.textContent = String(unread > 99 ? '99+' : unread)
      els.pillBadge.classList.add('alert')
      els.pillBadge.classList.remove('hidden')
    } else {
      els.pillBadge.classList.add('hidden')
    }
  }

  function showActivity(text, options = {}) {
    if (state.expanded) return
    if (state.activityTimer) clearTimeout(state.activityTimer)
    state.activity = {
      text: String(text || 'LifeFlow update'),
      wave: Boolean(options.wave),
      deepLink: options.deepLink || null,
      openOnClick: Boolean(options.openOnClick),
    }
    void api.setToastMode(true)
    renderPill()

    const scheduleClear = () => {
      state.activityTimer = setTimeout(() => {
        if (state.activityHover) {
          scheduleClear()
          return
        }
        clearActivity()
      }, options.durationMs || 4500)
    }
    scheduleClear()
  }

  function clearActivity() {
    if (state.activityTimer) {
      clearTimeout(state.activityTimer)
      state.activityTimer = null
    }
    state.activity = null
    void api.setToastMode(false)
    renderPill()
  }

  // ── Mode & Panel Switching ────────────────────────────────────────────────
  function applyMode(expanded, mode) {
    state.expanded = Boolean(expanded)
    if (state.expanded) {
      clearActivity()
      api.setMouseIgnore(false)
      els.pill.classList.add('hidden')
      els.expanded.classList.remove('hidden')
      if (mode === 'quick-note') {
        state.notesSubTab = 'editor'
        setActivePanel('notes')
      } else if (mode === 'quick-task') {
        state.tasksSubTab = 'form'
        setActivePanel('tasks')
      } else if (mode === 'ai') {
        setActivePanel('ai')
      }
      renderExpandedHeader()
      renderExpandedBody()
      void ensureAcademicLoaded()
    } else {
      els.expanded.classList.add('hidden')
      els.pill.classList.remove('hidden')
      renderPill()
      api.setMouseIgnore(true)
    }
  }

  function renderExpandedHeader() {
    const snap = state.snapshot
    if (!snap || !snap.authenticated) {
      els.expStatusText.textContent = 'LifeFlow · Not signed in'
      if (els.expFocusChip) els.expFocusChip.textContent = 'Offline'
      els.expSigninBtn.classList.remove('hidden')
      return
    }
    els.expSigninBtn.classList.add('hidden')
    const first = snap.user?.name ? snap.user.name.split(' ')[0] : 'there'
    const studyMin = snap.focus?.todayStudyMinutes ?? 0
    const df = snap.focus?.dailyFocus
    const desktopMin = df ? Math.round((df.studySeconds + df.productiveSeconds) / 60) : 0
    els.expStatusText.textContent = `${getGreeting()}, ${first}`
    if (els.expFocusChip) {
      if (state.timerView && state.timerView.status !== 'idle') {
        els.expFocusChip.textContent = `● ${fmtMmSs(state.timerView.elapsedSeconds)}`
      } else {
        els.expFocusChip.textContent = `${studyMin + desktopMin}m focus`
      }
    }
  }

  function setActivePanel(panel) {
    state.activePanel = panel
    state.actionFeedback = null
    try { localStorage.setItem('lf_island_active_tab', panel) } catch { /* ignore */ }
    document.querySelectorAll('.qa-btn').forEach((btn) => {
      const active = btn.getAttribute('data-panel') === panel
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-selected', active ? 'true' : 'false')
    })
    if (panel === 'study' || panel === 'focus') void ensureAcademicLoaded()
    renderExpandedBody()
  }

  // ── Voice Input ───────────────────────────────────────────────────────────
  function setVoiceHint(text, isError = false) {
    if (!text) {
      els.voiceHint.classList.add('hidden')
      els.voiceHint.textContent = ''
      return
    }
    els.voiceHint.textContent = text
    els.voiceHint.style.color = isError ? 'var(--danger)' : 'var(--accent)'
    els.voiceHint.classList.remove('hidden')
  }

  async function toggleVoice() {
    if (state.recording && state.recognition) {
      state.recognition.stop()
      return
    }
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      setVoiceHint('Voice input unavailable on this device.', true)
      return
    }
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true })
        s.getTracks().forEach((t) => t.stop())
      }
    } catch {
      setVoiceHint('Microphone permission denied.', true)
      return
    }

    const rec = new SpeechRec()
    rec.lang = 'en-US'
    rec.interimResults = true
    state.recognition = rec
    state.recording = true
    els.voiceBtn.classList.add('recording')
    setVoiceHint('Listening... Click mic to stop')
    rec.onresult = (event) => {
      let text = ''
      for (let i = 0; i < event.results.length; i++) text += event.results[i][0].transcript
      els.aiInput.value = text.trim()
    }
    rec.onerror = (event) => {
      state.recording = false
      els.voiceBtn.classList.remove('recording')
      setVoiceHint(`Voice error: ${event.error || 'failed'}`, true)
    }
    rec.onend = () => {
      state.recording = false
      state.recognition = null
      els.voiceBtn.classList.remove('recording')
      if (els.aiInput.value.trim()) {
        setVoiceHint('Review transcription, then press Enter.')
        els.aiInput.focus()
      } else setVoiceHint('')
    }
    rec.start()
  }

  // ── AI Execution ──────────────────────────────────────────────────────────
  async function runAi(questionText) {
    const q = (questionText || '').trim()
    if (!q) return
    state.lastQuestion = q
    state.aiBusy = true
    state.aiResult = { loading: true }
    els.aiSendBtn.classList.add('loading')
    setActivePanel('ai')
    renderPill()
    const reply = await api.sendAiCommand({ question: q, period: 'daily' })
    state.aiBusy = false
    els.aiSendBtn.classList.remove('loading')
    state.aiResult = reply
    renderPill()
    renderExpandedBody()
  }

  async function runStudyAnalyst(question, period = 'weekly') {
    state.aiBusy = true
    state.analystResult = { loading: true }
    els.aiSendBtn.classList.add('loading')
    setActivePanel('ai')
    renderPill()
    const reply = await api.runStudyAnalyst({ question, period })
    state.aiBusy = false
    els.aiSendBtn.classList.remove('loading')
    state.analystResult = reply
    renderPill()
    renderExpandedBody()
  }

  function renderFeedbackBanner() {
    if (!state.actionFeedback?.message) return ''
    return `<div class="feedback-banner ${state.actionFeedback.ok ? 'ok' : 'err'}">${escapeHtml(state.actionFeedback.message)}</div>`
  }

  function scheduleNoteAutoSave() {
    if (!state.drafts.noteId) return
    state.noteSaveStatus = 'Saving...'
    const statusEl = document.getElementById('note-save-status')
    if (statusEl) statusEl.textContent = 'Saving...'
    if (state.noteAutoSaveTimer) clearTimeout(state.noteAutoSaveTimer)
    state.noteAutoSaveTimer = setTimeout(async () => {
      const id = state.drafts.noteId
      if (!id) return
      const res = await api.executeQuickAction({
        type: 'updateNote',
        id,
        title: state.drafts.noteTitle || 'Untitled',
        content: state.drafts.noteContent,
        noteType: state.drafts.noteType,
      })
      state.noteSaveStatus = res?.ok ? 'Saved' : 'Save failed'
      const el = document.getElementById('note-save-status')
      if (el) el.textContent = state.noteSaveStatus
    }, 700)
  }

  // ── Panel Renderers ───────────────────────────────────────────────────────
  function renderExpandedBody() {
    const panel = state.activePanel
    const snap = state.snapshot

    if (!snap || !snap.authenticated) {
      els.expBody.innerHTML = `
        <div class="compact-row">
          <div class="compact-row-main">
            <div class="compact-row-title">Sign in to LifeFlow</div>
            <div class="compact-row-sub">Your desktop session will sync automatically.</div>
          </div>
          <button id="inline-signin" class="btn-accent" type="button">Sign in</button>
        </div>
      `
      document.getElementById('inline-signin').onclick = () => api.openMainApp('/login')
      return
    }

    const fb = renderFeedbackBanner()

    if (panel === 'today') {
      const ov = snap.overview
      const focus = snap.focus?.dailyFocus
      const desktopMin = focus ? Math.round((focus.studySeconds + focus.productiveSeconds) / 60) : 0
      const priorityTask = (snap.tasks || []).find((t) => !t.completed && t.overdue)
        || (snap.tasks || []).find((t) => !t.completed && t.priority === 'high')
        || (snap.tasks || []).find((t) => !t.completed)
      const topNotif = snap.notifications?.[0] || null
      if (!state.academicCache && typeof api.getAcademicContext === 'function') {
        api.getAcademicContext().then((ctx) => {
          if (ctx?.ok) {
            state.academicCache = ctx
            if (state.activePanel === 'today') renderExpandedBody()
          }
        }).catch(() => {})
      }

      const nowD = new Date()
      const nowMin = nowD.getHours() * 60 + nowD.getMinutes()
      const toMin = (hm) => {
        const m = String(hm || '').match(/^(\d{2}):(\d{2})$/)
        return m ? Number(m[1]) * 60 + Number(m[2]) : NaN
      }
      const rawClasses = Array.isArray(state.academicCache?.todaysClasses) && state.academicCache.todaysClasses.length > 0
        ? state.academicCache.todaysClasses
        : (snap.events || [])
            .filter((e) => e.category === 'class' && e.date === snap.todayYmd && e.startTime)
            .map((e) => ({
              _id: '',
              subjectName: e.title,
              subjectCode: '',
              roomNumber: e.location || '',
              startTime: e.startTime,
              endTime: e.endTime || e.startTime,
            }))
      const upcomingClass = rawClasses
        .filter((c) => Number.isFinite(toMin(c.endTime || c.startTime)) && toMin(c.endTime || c.startTime) > nowMin)
        .sort((a, b) => toMin(a.startTime) - toMin(b.startTime))[0] || null
      const classCountdown = upcomingClass
        ? toMin(upcomingClass.startTime) <= nowMin
          ? `Now · ${toMin(upcomingClass.endTime) - nowMin}m left`
          : `In ${toMin(upcomingClass.startTime) - nowMin}m`
        : ''

      els.expBody.innerHTML = `
        ${fb}
        <div class="mini-grid">
          <div class="mini-stat" data-jump="tasks" style="cursor:pointer">
            <div class="mini-stat-top">
              <div class="mini-stat-val">${ov.tasksRemaining}</div>
              ${ov.overdueTasks ? `<span class="mini-stat-tag warn">${ov.overdueTasks} overdue</span>` : `<span class="mini-stat-tag">${ov.tasksCompleted ?? 0} done</span>`}
            </div>
            <div class="mini-stat-lbl">${ov.tasksCompleted ?? 0} completed · Pending</div>
          </div>
          <div class="mini-stat" data-jump="habits" style="cursor:pointer">
            <div class="mini-stat-top">
              <div class="mini-stat-val">${ov.habitsCompleted}/${ov.habitsTotal}</div>
              <span class="mini-stat-tag">Habits</span>
            </div>
            <div class="mini-stat-lbl">Completed today</div>
          </div>
          <div class="mini-stat" data-jump="focus" style="cursor:pointer">
            <div class="mini-stat-top">
              <div class="mini-stat-val">${snap.focus?.todayStudyMinutes ?? 0}m</div>
              <span class="mini-stat-tag">${desktopMin}m focus</span>
            </div>
            <div class="mini-stat-lbl">Study &amp; focus</div>
          </div>
          <div class="mini-stat" id="today-quick-note" style="cursor:pointer">
            <div class="mini-stat-top">
              <div class="mini-stat-val">${snap.notes.length}</div>
              <span class="mini-stat-tag">+ New</span>
            </div>
            <div class="mini-stat-lbl">Recent notes</div>
          </div>
        </div>
        ${
          upcomingClass
            ? `
          <div class="compact-row priority-row">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(upcomingClass.subjectName || upcomingClass.subjectCode)} · ${escapeHtml(classCountdown)}</div>
              <div class="compact-row-sub">${escapeHtml(upcomingClass.startTime)}${upcomingClass.roomNumber ? ` · Room ${escapeHtml(upcomingClass.roomNumber)}` : ''}</div>
            </div>
            ${
              upcomingClass._id
                ? `<button id="island-mark-present" class="btn-accent" type="button" data-entry="${escapeHtml(upcomingClass._id)}">Mark Present</button>`
                : `<span class="mini-stat-tag">Class</span>`
            }
          </div>`
            : priorityTask
              ? `
          <div class="compact-row priority-row" data-jump="tasks">
            <div class="compact-row-main">
              <div class="compact-row-title">${priorityTask.overdue ? 'Overdue Priority: ' : 'Next Priority: '}${escapeHtml(priorityTask.title)}</div>
              <div class="compact-row-sub">${escapeHtml(priorityTask.dueDate || 'Today')} · ${escapeHtml(priorityTask.priority)} priority</div>
            </div>
            <span class="mini-stat-tag">${priorityTask.overdue ? 'Due' : 'Focus'}</span>
          </div>`
              : topNotif
                ? `
          <div class="compact-row priority-row" data-link="${escapeHtml(topNotif.deepLink || '/app/notifications')}">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(topNotif.title)}</div>
              <div class="compact-row-sub">${escapeHtml(topNotif.message)}</div>
            </div>
          </div>`
                : '<div class="muted-note">All caught up for today</div>'
        }
      `
      document.getElementById('island-mark-present')?.addEventListener('click', async (e) => {
        if (state.inFlight) return
        const entryId = e.currentTarget.getAttribute('data-entry')
        if (!entryId) return
        state.inFlight = true
        try {
          const res = await api.executeQuickAction({
            type: 'markClassPresent',
            timetableEntryId: entryId,
            date: snap.todayYmd,
          })
          setFeedback(Boolean(res?.ok), res?.message || 'Failed')
        } finally {
          state.inFlight = false
        }
      })
      els.expBody.querySelectorAll('[data-jump]').forEach((el) => {
        el.onclick = () => setActivePanel(el.getAttribute('data-jump'))
      })
      document.getElementById('today-quick-note')?.addEventListener('click', () => {
        state.notesSubTab = 'editor'
        state.drafts.noteId = null
        setActivePanel('notes')
      })
    } else if (panel === 'tasks') {
      const cats = ['Food', 'Transport', 'Shopping', 'Bills', 'Other']
      const allTasks = snap.tasks || []
      const pendingTasks = allTasks.filter((t) => !t.completed)
      const completedTasks = allTasks.filter((t) => t.completed)
      const activeSub = state.tasksSubTab === 'list' ? 'pending' : state.tasksSubTab
      const editingTask = state.editingTaskId
        ? allTasks.find((t) => t._id === state.editingTaskId)
        : null
      const shownTasks = activeSub === 'completed' ? completedTasks : pendingTasks

      els.expBody.innerHTML = `
        ${fb}
        <div class="sub-tabs">
          <button class="cat-chip ${activeSub === 'pending' ? 'active' : ''}" data-ttab="pending" type="button">Pending (${pendingTasks.length})</button>
          <button class="cat-chip ${activeSub === 'completed' ? 'active' : ''}" data-ttab="completed" type="button">Done (${completedTasks.length})</button>
          <button class="cat-chip ${activeSub === 'form' ? 'active' : ''}" data-ttab="form" type="button">${editingTask ? 'Edit' : '+ Task'}</button>
          <button class="cat-chip ${activeSub === 'expenses' ? 'active' : ''}" data-ttab="expenses" type="button">+ Expense</button>
        </div>
        ${
          activeSub === 'pending' || activeSub === 'completed'
            ? shownTasks.length
              ? shownTasks
                  .slice(0, 10)
                  .map(
                    (t) => `
            <div class="compact-row">
              <button class="check-circle ${t.completed ? 'done' : ''}" data-task="${escapeHtml(t._id)}" data-done="${t.completed ? '1' : '0'}" type="button">✓</button>
              <div class="compact-row-main" data-edit-task="${escapeHtml(t._id)}">
                <div class="compact-row-title" style="${t.completed ? 'text-decoration:line-through;opacity:0.7;' : ''}">${escapeHtml(t.title)}</div>
                <div class="compact-row-sub">${t.overdue ? 'Overdue · ' : ''}${escapeHtml(t.dueDate || 'Today')} · ${escapeHtml(t.priority)}</div>
              </div>
              ${
                state.confirmDeleteTaskId === t._id
                  ? `<button class="btn-danger" data-del-confirm="${escapeHtml(t._id)}" type="button">Delete?</button>`
                  : `<button class="btn-muted" data-del-ask="${escapeHtml(t._id)}" type="button" title="Delete">×</button>`
              }
            </div>`,
                  )
                  .join('')
              : activeSub === 'completed'
                ? '<div class="muted-note">No completed tasks yet</div>'
                : '<div class="muted-note">No pending tasks 🎉</div>'
            : activeSub === 'form'
              ? `
          <form class="compact-form" id="qt-form" style="flex-direction:column;align-items:stretch;">
            <input id="qt-title" class="compact-input" placeholder="Task title..." value="${escapeHtml(state.drafts.taskTitle)}" required />
            <div class="compact-form">
              <input id="qt-date" class="compact-input" type="date" value="${escapeHtml(state.drafts.taskDueDate || snap.todayYmd)}" />
              <button class="cat-chip ${state.drafts.taskPriority === 'low' ? 'active' : ''}" data-prio="low" type="button">Low</button>
              <button class="cat-chip ${state.drafts.taskPriority === 'medium' ? 'active' : ''}" data-prio="medium" type="button">Med</button>
              <button class="cat-chip ${state.drafts.taskPriority === 'high' ? 'active' : ''}" data-prio="high" type="button">High</button>
              <button class="btn-accent" type="submit">${editingTask ? 'Save' : 'Add'}</button>
            </div>
          </form>
        `
              : `
          <form class="compact-form" id="qe-form">
            <input id="qe-amt" class="compact-input" type="number" min="1" placeholder="₹ Amount" style="max-width:92px" required />
            <input id="qe-desc" class="compact-input" placeholder="Description..." />
            <button class="btn-accent" type="submit">Save</button>
          </form>
          <div class="cat-chips">
            ${cats.map((c) => `<button type="button" class="cat-chip ${state.selectedExpenseCategory === c ? 'active' : ''}" data-cat="${c}">${c}</button>`).join('')}
          </div>
        `
        }
      `
      els.expBody.querySelectorAll('[data-ttab]').forEach((b) => {
        b.onclick = () => {
          state.tasksSubTab = b.getAttribute('data-ttab')
          if (state.tasksSubTab !== 'form') state.editingTaskId = null
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-task]').forEach((b) => {
        b.onclick = async () => {
          if (state.inFlight) return
          const taskId = b.getAttribute('data-task')
          const wasDone = b.getAttribute('data-done') === '1'
          const target = snap.tasks.find((x) => x._id === taskId)
          state.inFlight = true
          if (target) target.completed = !wasDone
          renderExpandedBody()
          try {
            const res = await api.executeQuickAction({
              type: 'toggleTask',
              id: taskId,
              completed: !wasDone,
            })
            if (!res?.ok && target) {
              target.completed = wasDone
              renderExpandedBody()
            }
            setFeedback(Boolean(res?.ok), res?.message || 'Failed')
          } finally {
            state.inFlight = false
          }
        }
      })
      els.expBody.querySelectorAll('[data-edit-task]').forEach((el) => {
        el.onclick = () => {
          const tid = el.getAttribute('data-edit-task')
          const t = snap.tasks.find((x) => x._id === tid)
          if (!t) return
          state.editingTaskId = tid
          state.drafts.taskTitle = t.title
          state.drafts.taskPriority = t.priority || 'medium'
          state.drafts.taskDueDate = t.dueDate || ''
          state.tasksSubTab = 'form'
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-del-ask]').forEach((b) => {
        b.onclick = () => {
          state.confirmDeleteTaskId = b.getAttribute('data-del-ask')
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-del-confirm]').forEach((b) => {
        b.onclick = async () => {
          if (state.inFlight) return
          const id = b.getAttribute('data-del-confirm')
          state.confirmDeleteTaskId = null
          state.inFlight = true
          try {
            const res = await api.executeQuickAction({ type: 'deleteTask', id })
            setFeedback(Boolean(res?.ok), res?.message || 'Failed')
          } finally {
            state.inFlight = false
          }
        }
      })
      document.getElementById('qt-title')?.addEventListener('input', (e) => {
        state.drafts.taskTitle = e.target.value
      })
      document.getElementById('qt-date')?.addEventListener('change', (e) => {
        state.drafts.taskDueDate = e.target.value
      })
      els.expBody.querySelectorAll('[data-prio]').forEach((b) => {
        b.onclick = () => {
          state.drafts.taskPriority = b.getAttribute('data-prio')
          renderExpandedBody()
        }
      })
      document.getElementById('qt-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        if (state.inFlight) return
        const title = state.drafts.taskTitle.trim()
        if (!title) return
        state.inFlight = true
        try {
          const res = state.editingTaskId
            ? await api.executeQuickAction({
                type: 'updateTask',
                id: state.editingTaskId,
                title,
                priority: state.drafts.taskPriority,
                dueDate: state.drafts.taskDueDate || undefined,
              })
            : await api.executeQuickAction({
                type: 'createTask',
                title,
                priority: state.drafts.taskPriority,
                dueDate: state.drafts.taskDueDate || undefined,
              })
          if (res?.ok) {
            state.editingTaskId = null
            state.drafts.taskTitle = ''
            state.tasksSubTab = 'pending'
          }
          setFeedback(Boolean(res?.ok), res?.message || 'Failed')
        } finally {
          state.inFlight = false
        }
      })
      els.expBody.querySelectorAll('[data-cat]').forEach((c) => {
        c.onclick = () => {
          state.selectedExpenseCategory = c.getAttribute('data-cat')
          renderExpandedBody()
        }
      })
      document.getElementById('qe-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const amt = document.getElementById('qe-amt')
        const desc = document.getElementById('qe-desc')
        const res = await api.executeQuickAction({
          type: 'addExpense',
          amount: Number(amt.value),
          category: state.selectedExpenseCategory,
          description: desc.value.trim(),
        })
        if (res?.ok) {
          amt.value = ''
          desc.value = ''
        }
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
    } else if (panel === 'habits') {
      const doneCount = snap.overview.habitsCompleted
      const totalCount = snap.overview.habitsTotal
      const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0
      const editingHabit = state.editingHabitId ? snap.habits.find((h) => h._id === state.editingHabitId) : null
      els.expBody.innerHTML = `
        ${fb}
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        <form class="compact-form" id="qh-form">
          <input id="qh-name" class="compact-input" placeholder="${editingHabit ? 'Edit habit name...' : 'New daily habit...'}" value="${escapeHtml(state.drafts.habitName)}" required />
          <button class="btn-accent" type="submit">${editingHabit ? 'Save' : 'Add'}</button>
          ${editingHabit ? '<button id="qh-cancel" class="btn-muted" type="button">Cancel</button>' : ''}
        </form>
        ${
          snap.habits.length
            ? snap.habits
                .map(
                  (h) => `
          <div class="compact-row">
            <button class="check-circle ${h.completedToday ? 'done' : ''}" data-habit="${escapeHtml(h._id)}" data-done="${h.completedToday ? '1' : '0'}" type="button" title="${h.completedToday ? 'Undo completion' : 'Complete habit'}">✓</button>
            <div class="compact-row-main" data-link="/app/habits">
              <div class="compact-row-title">${escapeHtml(h.icon)} ${escapeHtml(h.name)}${h.reminderEnabled ? ' 🔔' : ''}</div>
              <div class="compact-row-sub">${h.streak > 0 ? `${h.streak}d streak · ` : ''}${h.weeklyCompleted}/7 this week</div>
            </div>
            <button class="btn-muted" data-edit-habit="${escapeHtml(h._id)}" type="button" title="Edit habit">✎</button>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No active habits</div>'
        }
      `
      document.getElementById('qh-name')?.addEventListener('input', (e) => {
        state.drafts.habitName = e.target.value
      })
      document.getElementById('qh-cancel')?.addEventListener('click', () => {
        state.editingHabitId = null
        state.drafts.habitName = ''
        renderExpandedBody()
      })
      document.getElementById('qh-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const name = state.drafts.habitName.trim()
        if (!name) return
        const res = state.editingHabitId
          ? await api.executeQuickAction({ type: 'updateHabit', id: state.editingHabitId, name })
          : await api.executeQuickAction({ type: 'createHabit', name, frequency: 'daily' })
        if (res?.ok) {
          state.editingHabitId = null
          state.drafts.habitName = ''
        }
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
      els.expBody.querySelectorAll('[data-edit-habit]').forEach((b) => {
        b.onclick = () => {
          const hid = b.getAttribute('data-edit-habit')
          const h = snap.habits.find((x) => x._id === hid)
          if (!h) return
          state.editingHabitId = hid
          state.drafts.habitName = h.name
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-habit]').forEach((b) => {
        b.onclick = async () => {
          const habitId = b.getAttribute('data-habit')
          const wasDone = b.getAttribute('data-done') === '1'
          const res = await api.executeQuickAction({
            type: wasDone ? 'undoHabit' : 'completeHabit',
            habitId,
          })
          setFeedback(Boolean(res?.ok), res?.message || 'Failed')
        }
      })
    } else if (panel === 'notes') {
      const q = state.drafts.noteSearch.toLowerCase()
      const filtered = snap.notes.filter(
        (n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q),
      )

      els.expBody.innerHTML = `
        ${fb}
        <div class="sub-tabs">
          <button class="cat-chip ${state.notesSubTab === 'list' ? 'active' : ''}" data-ntab="list" type="button">Recent (${snap.notes.length})</button>
          <button class="cat-chip ${state.notesSubTab === 'editor' ? 'active' : ''}" data-ntab="editor" type="button">${state.drafts.noteId ? 'Editing' : '+ New Note'}</button>
          ${state.noteSaveStatus ? `<span id="note-save-status" class="compact-row-sub" style="margin-left:auto;align-self:center;">${escapeHtml(state.noteSaveStatus)}</span>` : `<span id="note-save-status" class="compact-row-sub" style="margin-left:auto;align-self:center;"></span>`}
        </div>
        ${
          state.notesSubTab === 'list'
            ? `
          <input id="qn-search" class="compact-input" placeholder="Search notes..." value="${escapeHtml(state.drafts.noteSearch)}" />
          ${
            filtered.length
              ? filtered
                  .slice(0, 6)
                  .map(
                    (n) => `
            <div class="compact-row">
              <div class="compact-row-main" data-open-note="${escapeHtml(n._id)}">
                <div class="compact-row-title">${n.pinned ? '📌 ' : ''}${escapeHtml(n.title)}</div>
                <div class="compact-row-sub">${escapeHtml(n.content || (n.noteType === 'checklist' ? 'Checklist' : 'Empty note'))}</div>
              </div>
              <button class="btn-muted" data-pin-note="${escapeHtml(n._id)}" data-pinned="${n.pinned ? '1' : '0'}" type="button" title="Pin / Unpin">${n.pinned ? 'Unpin' : 'Pin'}</button>
            </div>`,
                  )
                  .join('')
              : '<div class="muted-note">No matching notes</div>'
          }
        `
            : `
          <form class="compact-form" id="qn-editor-form" style="flex-direction:column;align-items:stretch;">
            <div class="compact-form">
              <input id="qn-title" class="compact-input" placeholder="Note title..." value="${escapeHtml(state.drafts.noteTitle)}" required />
              <button class="cat-chip ${state.drafts.noteType === 'checklist' ? 'active' : ''}" id="qn-type-btn" type="button" title="Toggle checklist format">List</button>
              ${!state.drafts.noteId ? `<button class="btn-accent" type="submit">Save</button>` : ''}
            </div>
            <textarea id="qn-body" class="compact-input" rows="4" placeholder="${state.drafts.noteType === 'checklist' ? 'One checklist item per line...' : 'Write note content...'}" style="resize:none;">${escapeHtml(state.drafts.noteContent)}</textarea>
          </form>
        `
        }
      `
      els.expBody.querySelectorAll('[data-ntab]').forEach((b) => {
        b.onclick = () => {
          state.notesSubTab = b.getAttribute('data-ntab')
          if (state.notesSubTab === 'editor' && state.drafts.noteId === null) {
            state.noteSaveStatus = ''
          }
          renderExpandedBody()
        }
      })
      document.getElementById('qn-search')?.addEventListener('input', (e) => {
        state.drafts.noteSearch = e.target.value
        renderExpandedBody()
        const ref = document.getElementById('qn-search')
        if (ref) {
          ref.focus()
          ref.setSelectionRange(ref.value.length, ref.value.length)
        }
      })
      els.expBody.querySelectorAll('[data-open-note]').forEach((el) => {
        el.onclick = () => {
          const nid = el.getAttribute('data-open-note')
          const n = snap.notes.find((x) => x._id === nid)
          if (!n) return
          state.drafts.noteId = n._id
          state.drafts.noteTitle = n.title
          state.drafts.noteType = n.noteType || 'plain'
          state.drafts.noteContent = n.content || ''
          state.noteSaveStatus = 'Saved'
          state.notesSubTab = 'editor'
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-pin-note]').forEach((b) => {
        b.onclick = async () => {
          const id = b.getAttribute('data-pin-note')
          const wasPinned = b.getAttribute('data-pinned') === '1'
          const res = await api.executeQuickAction({ type: 'updateNote', id, pinned: !wasPinned })
          setFeedback(Boolean(res?.ok), res?.message || 'Failed')
        }
      })
      document.getElementById('qn-title')?.addEventListener('input', (e) => {
        state.drafts.noteTitle = e.target.value
        scheduleNoteAutoSave()
      })
      document.getElementById('qn-body')?.addEventListener('input', (e) => {
        state.drafts.noteContent = e.target.value
        scheduleNoteAutoSave()
      })
      document.getElementById('qn-type-btn')?.addEventListener('click', () => {
        state.drafts.noteType = state.drafts.noteType === 'checklist' ? 'plain' : 'checklist'
        scheduleNoteAutoSave()
        renderExpandedBody()
      })
      document.getElementById('qn-editor-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const title = state.drafts.noteTitle.trim()
        if (!title) return
        const content = state.drafts.noteContent
        const checklist =
          state.drafts.noteType === 'checklist'
            ? content
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .map((text, idx) => ({ id: `c_${idx}_${Date.now()}`, text, checked: false }))
            : undefined
        const res = await api.executeQuickAction({
          type: 'createNote',
          title,
          content,
          noteType: state.drafts.noteType,
          checklist,
        })
        if (res?.ok) {
          state.drafts.noteTitle = ''
          state.drafts.noteContent = ''
          state.drafts.noteId = null
          state.notesSubTab = 'list'
        }
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
    } else if (panel === 'focus') {
      const timer = state.timerView ?? snap.focus?.timer
      const fset = snap.focus?.focusSettings ?? {
        desktopFocusEnabled: false,
        websiteTrackingEnabled: false,
        trackingPaused: false,
        excludedApps: [],
      }
      const df = snap.focus?.dailyFocus
      const subjects = state.academicCache?.subjects ?? []
      const diEnabled = state.desktopIntelligenceEnabled !== false
      if (!diEnabled && (state.focusSubTab === 'monitor' || state.focusSubTab === 'privacy')) {
        state.focusSubTab = 'timer'
      }

      els.expBody.innerHTML = `
        ${fb}
        <div class="sub-tabs">
          <button class="cat-chip ${state.focusSubTab === 'timer' ? 'active' : ''}" data-ftab="timer" type="button">Study Timer</button>
          ${diEnabled ? `<button class="cat-chip ${state.focusSubTab === 'monitor' ? 'active' : ''}" data-ftab="monitor" type="button">Desktop Focus</button>` : ''}
          ${diEnabled ? `<button class="cat-chip ${state.focusSubTab === 'privacy' ? 'active' : ''}" data-ftab="privacy" type="button">Privacy</button>` : ''}
        </div>
        ${
          state.focusSubTab === 'timer'
            ? timer && timer.status !== 'idle'
              ? `
            <div class="compact-row">
              <div>
                <div class="timer-readout" id="live-timer-readout">${fmtMmSs(timer.elapsedSeconds)}</div>
                <div class="compact-row-sub" id="live-timer-sub">${escapeHtml(timer.subjectName)} · ${fmtMmSs(timer.remainingSeconds)} left</div>
              </div>
              <div class="compact-form">
                ${
                  timer.status === 'running'
                    ? `<button id="t-pause" class="btn-muted" type="button">Pause</button>`
                    : `<button id="t-resume" class="btn-accent" type="button">Resume</button>`
                }
                <button id="t-finish" class="btn-accent" type="button">Finish</button>
              </div>
            </div>
            <div class="progress-track"><div class="progress-fill" id="live-timer-bar" style="width:${timer.progressPercent}%"></div></div>
            <input id="t-notes" class="compact-input" placeholder="Session notes (saved on finish)..." value="${escapeHtml(timer.notes || '')}" />
          `
              : `
            <div class="cat-chips">
              ${
                subjects.length
                  ? subjects
                      .slice(0, 5)
                      .map(
                        (s, idx) =>
                          `<button type="button" class="cat-chip ${state.selectedSubjectIdx === idx ? 'active' : ''}" data-subidx="${idx}">${escapeHtml(s.code || s.name)}</button>`,
                      )
                      .join('')
                  : '<span class="compact-row-sub">General Study</span>'
              }
            </div>
            <form class="compact-form" id="t-start-form">
              <input id="t-goal" class="compact-input" type="number" min="5" max="240" value="25" style="max-width:60px" title="Target minutes" />
              <input id="t-topic" class="compact-input" placeholder="Topic (optional)..." />
              <button class="btn-accent" type="submit">Start</button>
            </form>
            <div class="compact-row">
              <div class="compact-row-main">
                <div class="compact-row-title">${state.breakRunning ? `Break: ${fmtMmSs(state.breakSeconds)}` : `Today's Focus: ${snap.focus?.todayStudyMinutes ?? 0}m`}</div>
                <div class="compact-row-sub">${state.breakRunning ? 'Rest your eyes — timer counting down' : 'Take a 5m break between focus blocks'}</div>
              </div>
              <button id="t-break-btn" class="btn-muted" type="button">${state.breakRunning ? 'Stop Break' : '5m Break'}</button>
            </div>
          `
            : state.focusSubTab === 'monitor'
              ? `
            <div class="mini-grid">
              <div class="mini-stat">
                <div class="mini-stat-val">${Math.round((df?.studySeconds || 0) / 60)}m</div>
                <div class="mini-stat-lbl">Desktop study apps</div>
              </div>
              <div class="mini-stat">
                <div class="mini-stat-val">${Math.round((df?.websiteStudySeconds || 0) / 60)}m</div>
                <div class="mini-stat-lbl">LifeFlow web study</div>
              </div>
              <div class="mini-stat">
                <div class="mini-stat-val">${Math.round((df?.distractedSeconds || 0) / 60)}m</div>
                <div class="mini-stat-lbl">Distracted</div>
              </div>
              <div class="mini-stat">
                <div class="mini-stat-val">${Math.round((df?.idleSeconds || 0) / 60)}m</div>
                <div class="mini-stat-lbl">Idle time</div>
              </div>
            </div>
            <div class="compact-row-sub">${state.desktopIntelligenceEnabled === false ? 'Desktop Intelligence has been disabled by your administrator.' : `Active app: ${escapeHtml(df?.lastSampleApp || (df?.isIdle ? 'Idle' : 'Not tracking'))}`}</div>
          `
              : `
            ${state.desktopIntelligenceEnabled === false ? '<div class="compact-row-sub" style="color:#dc2626;margin-bottom:6px;">Desktop Intelligence has been disabled by your administrator.</div>' : ''}
            <label class="toggle-row">
              <span>Desktop focus monitoring (opt-in)</span>
              <input id="f-opt-desktop" type="checkbox" ${fset.desktopFocusEnabled ? 'checked' : ''} ${state.desktopIntelligenceEnabled === false ? 'disabled' : ''} />
            </label>
            <label class="toggle-row">
              <span>LifeFlow website tracking</span>
              <input id="f-opt-web" type="checkbox" ${fset.websiteTrackingEnabled ? 'checked' : ''} ${state.desktopIntelligenceEnabled === false ? 'disabled' : ''} />
            </label>
            <label class="toggle-row">
              <span>Pause all monitoring</span>
              <input id="f-opt-pause" type="checkbox" ${fset.trackingPaused ? 'checked' : ''} ${state.desktopIntelligenceEnabled === false ? 'disabled' : ''} />
            </label>
            <form class="compact-form" id="f-excl-form">
              <input id="f-excl-inp" class="compact-input" placeholder="Excluded apps (comma-sep)..." value="${escapeHtml((fset.excludedApps || []).join(', '))}" ${state.desktopIntelligenceEnabled === false ? 'disabled' : ''} />
              <button class="btn-muted" type="submit" ${state.desktopIntelligenceEnabled === false ? 'disabled' : ''}>Save</button>
              <button id="f-clear-btn" class="btn-danger" type="button">Clear</button>
            </form>
          `
        }
      `
      els.expBody.querySelectorAll('[data-ftab]').forEach((b) => {
        b.onclick = () => {
          state.focusSubTab = b.getAttribute('data-ftab')
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-subidx]').forEach((b) => {
        b.onclick = () => {
          state.selectedSubjectIdx = Number(b.getAttribute('data-subidx'))
          renderExpandedBody()
        }
      })
      document.getElementById('t-start-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const sub = subjects[state.selectedSubjectIdx]
        const plannedMinutes = Number(document.getElementById('t-goal').value) || 25
        const topic = document.getElementById('t-topic').value.trim()
        const res = await api.timerAction({
          type: 'start',
          subjectId: sub?._id || null,
          subjectName: sub?.name || 'General Study',
          plannedMinutes,
          topic,
        })
        if (res?.timer) state.timerView = res.timer
        renderPill()
        renderExpandedBody()
      })
      document.getElementById('t-break-btn')?.addEventListener('click', () => {
        if (state.breakRunning) {
          state.breakRunning = false
          state.breakSeconds = 0
          if (state.breakTimer) clearInterval(state.breakTimer)
          state.breakTimer = null
        } else {
          state.breakRunning = true
          state.breakSeconds = 300
          if (state.breakTimer) clearInterval(state.breakTimer)
          state.breakTimer = setInterval(() => {
            if (!state.breakRunning) return
            state.breakSeconds = Math.max(0, state.breakSeconds - 1)
            if (state.breakSeconds <= 0) {
              state.breakRunning = false
              clearInterval(state.breakTimer)
              state.breakTimer = null
              showActivity('Break complete — ready to focus', { durationMs: 4000 })
            }
            if (state.expanded && state.activePanel === 'focus') renderExpandedBody()
          }, 1000)
        }
        renderExpandedBody()
      })
      document.getElementById('t-pause')?.addEventListener('click', async () => {
        const res = await api.timerAction({ type: 'pause' })
        if (res?.timer) state.timerView = res.timer
        renderExpandedBody()
      })
      document.getElementById('t-resume')?.addEventListener('click', async () => {
        const res = await api.timerAction({ type: 'resume' })
        if (res?.timer) state.timerView = res.timer
        renderExpandedBody()
      })
      document.getElementById('t-finish')?.addEventListener('click', async () => {
        const notes = document.getElementById('t-notes')?.value || ''
        const res = await api.timerAction({ type: 'finish', notes })
        state.timerView = null
        setFeedback(Boolean(res?.ok), res?.message || 'Finished')
      })
      document.getElementById('t-notes')?.addEventListener('change', (e) => {
        void api.timerAction({ type: 'updateNotes', notes: e.target.value })
      })
      document.getElementById('f-opt-desktop')?.addEventListener('change', (e) => {
        void api.updateFocusSettings({ desktopFocusEnabled: e.target.checked })
      })
      document.getElementById('f-opt-web')?.addEventListener('change', (e) => {
        void api.updateFocusSettings({ websiteTrackingEnabled: e.target.checked })
      })
      document.getElementById('f-opt-pause')?.addEventListener('change', (e) => {
        void api.updateFocusSettings({ trackingPaused: e.target.checked })
      })
      document.getElementById('f-excl-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const raw = document.getElementById('f-excl-inp').value
        const list = raw.split(',').map((s) => s.trim()).filter(Boolean)
        await api.updateFocusSettings({ excludedApps: list })
        setFeedback(true, 'Excluded apps updated.')
      })
      document.getElementById('f-clear-btn')?.addEventListener('click', async () => {
        const res = await api.clearFocusHistory()
        setFeedback(Boolean(res?.ok), res?.message || 'Cleared.')
      })
    } else if (panel === 'study') {
      const ac = state.academicCache
      const semesters = ac?.semesters ?? []
      const activeSem = semesters.find((s) => s.isActive) || semesters[0]
      const assignments = (ac?.assignments ?? []).filter((a) => a.status !== 'submitted' && a.status !== 'evaluated')
      const exams = ac?.exams ?? []
      const subjects = ac?.subjects ?? []
      const studyToday = snap.focus?.todayStudyMinutes ?? 0
      const df = snap.focus?.dailyFocus
      const focusMin = df ? Math.round((df.studySeconds + df.productiveSeconds) / 60) : 0
      const activeMin = df ? Math.round((df.totalActiveSeconds || 0) / 60) : 0
      const idleMin = df ? Math.round((df.idleSeconds || 0) / 60) : 0
      const monEnabled = Boolean(snap.focus?.focusSettings?.desktopFocusEnabled) && state.desktopIntelligenceEnabled !== false

      els.expBody.innerHTML = `
        ${fb}
        <div class="sub-tabs">
          <button class="cat-chip ${state.studySubTab === 'analytics' ? 'active' : ''}" data-stab="analytics" type="button">Analytics</button>
          <button class="cat-chip ${state.studySubTab === 'overview' ? 'active' : ''}" data-stab="overview" type="button">Deadlines</button>
          <button class="cat-chip ${state.studySubTab === 'assign' ? 'active' : ''}" data-stab="assign" type="button">+ Assign</button>
          <button class="cat-chip ${state.studySubTab === 'exam' ? 'active' : ''}" data-stab="exam" type="button">+ Exam</button>
          <button class="cat-chip ${state.studySubTab === 'subject' ? 'active' : ''}" data-stab="subject" type="button">+ Subject</button>
          <button class="cat-chip ${state.studySubTab === 'goal' ? 'active' : ''}" data-stab="goal" type="button">Goal</button>
        </div>
        ${
          state.studySubTab === 'analytics'
            ? (() => {
                const weeklyMin = snap.focus?.weeklyStudyMinutes ?? 0
                const goalMin = snap.focus?.dailyGoalMinutes ?? 120
                const goalPct = Math.min(100, Math.round((studyToday / Math.max(1, goalMin)) * 100))
                const breakdown = snap.focus?.subjectBreakdown ?? []
                return `
          <div class="mini-grid">
            <div class="mini-stat">
              <div class="mini-stat-top">
                <div class="mini-stat-val">${studyToday}m</div>
                <span class="mini-stat-tag">${focusMin}m focus</span>
              </div>
              <div class="mini-stat-lbl">Today · ${goalPct}% of ${goalMin}m goal</div>
            </div>
            <div class="mini-stat">
              <div class="mini-stat-top">
                <div class="mini-stat-val">${weeklyMin}m</div>
                <span class="mini-stat-tag">${subjects.length} subj</span>
              </div>
              <div class="mini-stat-lbl">Weekly study · ${assignments.length} due</div>
            </div>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${goalPct}%"></div></div>
          ${
            breakdown.length
              ? `<div class="cat-chips">${breakdown.map((b) => `<span class="cat-chip">${escapeHtml(b.subjectName)}: ${b.minutes}m</span>`).join('')}</div>`
              : ''
          }
          ${
            state.desktopIntelligenceEnabled === false
              ? ''
              : monEnabled
                ? `<div class="compact-row"><div class="compact-row-main"><div class="compact-row-title">Desktop Activity: ${activeMin}m active · ${idleMin}m idle</div><div class="compact-row-sub">App usage is tracked separately and does not prove studying alone.</div></div></div>`
                : `<div class="compact-row"><div class="compact-row-main"><div class="compact-row-title">Desktop monitoring is off</div><div class="compact-row-sub">Enable in Focus → Desktop Focus to compare active vs idle time.</div></div></div>`
          }
          <div class="compact-form">
            <button id="study-ai-btn" class="btn-accent" style="flex:1" type="button">✦ AI Study Analysis</button>
            <button class="btn-muted" data-link="/app/academic?tab=study" type="button">Open Analytics</button>
          </div>
        `
              })()
            : state.studySubTab === 'overview'
            ? (() => {
                const upcomingExams = exams
                  .filter((e) => !e.completed && e.status !== 'cancelled' && (!e.examDate || String(e.examDate).slice(0, 10) >= snap.todayYmd))
                  .sort((a, b) => String(a.examDate || '9999').localeCompare(String(b.examDate || '9999')))
                const assignHtml = assignments
                  .slice(0, 3)
                  .map(
                    (a) => `
            <div class="compact-row">
              <button class="check-circle" data-complete-assign="${escapeHtml(a._id)}" type="button">✓</button>
              <div class="compact-row-main" data-link="/app/academic?tab=assignments">
                <div class="compact-row-title">${escapeHtml(a.title)}</div>
                <div class="compact-row-sub">${escapeHtml(a.dueDate || 'No due date')} · ${escapeHtml(a.effectiveStatus || a.status)}</div>
              </div>
            </div>`,
                  )
                  .join('')
                const examHtml = upcomingExams
                  .slice(0, 3)
                  .map(
                    (ex) => `
            <div class="compact-row" data-link="/app/academic?tab=exams" style="cursor:pointer">
              <div class="compact-row-main">
                <div class="compact-row-title">📝 ${escapeHtml(ex.subjectCode ? `${ex.subjectCode} · ` : '')}${escapeHtml(ex.subjectName || ex.title || 'Exam')}</div>
                <div class="compact-row-sub">${escapeHtml(String(ex.examDate || '').slice(0, 10))}${ex.startTime ? ` · ${escapeHtml(ex.startTime)}` : ''}${ex.roomNumber ? ` · Room ${escapeHtml(ex.roomNumber)}` : ''}</div>
              </div>
              <span class="mini-stat-tag">Exam</span>
            </div>`,
                  )
                  .join('')
                if (!assignHtml && !examHtml) {
                  return `<div class="muted-note">No pending assignments or upcoming exams</div><button class="btn-muted" data-link="/app/academic?tab=exams" type="button" style="margin-top:6px">Open Exam Prep</button>`
                }
                return `${assignHtml}${examHtml}`
              })()
            : state.studySubTab === 'assign'
              ? `
            <form class="compact-form" id="sa-form">
              <input id="sa-title" class="compact-input" placeholder="Assignment title..." required />
              <input id="sa-due" class="compact-input" type="date" style="max-width:120px" />
              <button class="btn-accent" type="submit">Add</button>
            </form>
          `
              : state.studySubTab === 'exam'
                ? `
            <form class="compact-form" id="se-form">
              <input id="se-name" class="compact-input" placeholder="Exam name..." required />
              <input id="se-date" class="compact-input" type="date" style="max-width:120px" required />
              <button class="btn-accent" type="submit">Add</button>
            </form>
          `
                : state.studySubTab === 'subject'
                  ? `
            <form class="compact-form" id="ss-form">
              <input id="ss-name" class="compact-input" placeholder="Subject name..." required />
              <input id="ss-code" class="compact-input" placeholder="Code" style="max-width:72px" required />
              <button class="btn-accent" type="submit">Add</button>
            </form>
          `
                  : `
            <form class="compact-form" id="sg-form">
              <input id="sg-mins" class="compact-input" type="number" min="15" max="720" value="120" />
              <button class="btn-accent" type="submit">Set Daily Goal (min)</button>
            </form>
          `
        }
      `
      els.expBody.querySelectorAll('[data-stab]').forEach((b) => {
        b.onclick = () => {
          state.studySubTab = b.getAttribute('data-stab')
          renderExpandedBody()
        }
      })
      document.getElementById('study-ai-btn')?.addEventListener('click', () => {
        void runStudyAnalyst('Analyse my study progress today and this week.', 'weekly')
      })
      els.expBody.querySelectorAll('[data-complete-assign]').forEach((b) => {
        b.onclick = async () => {
          const res = await api.academicAction({ type: 'completeAssignment', id: b.getAttribute('data-complete-assign') })
          if (res?.ok) await ensureAcademicLoaded(true)
          setFeedback(Boolean(res?.ok), res?.message || 'Failed')
        }
      })
      document.getElementById('sa-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        if (!activeSem?._id) return setFeedback(false, 'Create an active semester in Academic Hub first.')
        const res = await api.academicAction({
          type: 'addAssignment',
          semesterId: activeSem._id,
          title: document.getElementById('sa-title').value,
          dueDate: document.getElementById('sa-due').value || undefined,
        })
        if (res?.ok) await ensureAcademicLoaded(true)
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
      document.getElementById('se-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        if (!activeSem?._id) return setFeedback(false, 'Create an active semester in Academic Hub first.')
        const res = await api.academicAction({
          type: 'addExam',
          semesterId: activeSem._id,
          examName: document.getElementById('se-name').value,
          date: document.getElementById('se-date').value,
        })
        if (res?.ok) await ensureAcademicLoaded(true)
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
      document.getElementById('ss-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        if (!activeSem?._id) return setFeedback(false, 'Create an active semester in Academic Hub first.')
        const res = await api.academicAction({
          type: 'addSubject',
          semesterId: activeSem._id,
          name: document.getElementById('ss-name').value,
          code: document.getElementById('ss-code').value,
        })
        if (res?.ok) await ensureAcademicLoaded(true)
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
      document.getElementById('sg-form')?.addEventListener('submit', async (e) => {
        e.preventDefault()
        const res = await api.academicAction({
          type: 'updateStudyGoal',
          dailyStudyGoalMinutes: Number(document.getElementById('sg-mins').value),
        })
        setFeedback(Boolean(res?.ok), res?.message || 'Failed')
      })
    } else if (panel === 'ai') {
      const ar = state.analystResult
      const res = state.aiResult
      let contentHtml = `
        <div class="ai-prompts" style="margin-top:0;margin-bottom:4px;">
          <button class="prompt-chip" data-analyst="How much did I study today?" data-aperiod="daily" type="button">Study today</button>
          <button class="prompt-chip" data-analyst="Which subjects need attention?" data-aperiod="weekly" type="button">Weak subjects</button>
          <button class="prompt-chip" data-aiq="Show my incomplete tasks" type="button">Incomplete tasks</button>
          <button class="prompt-chip" data-aiq="Which habits have I missed?" type="button">Missed habits</button>
        </div>
      `
      if (ar?.loading || res?.loading) {
        contentHtml += `<div class="ai-preview" style="color:var(--accent)">✦ Analysing real LifeFlow records...</div>`
      } else if (ar?.ok && ar.compact) {
        contentHtml += `
          <div class="ai-preview">
            <div><strong>${escapeHtml(ar.compact.oneLiner)}</strong></div>
            <div style="margin-top:4px;color:var(--text-secondary)">${escapeHtml(ar.compact.mainAchievement)} · ${escapeHtml(ar.compact.suggestion)}</div>
            <div style="margin-top:6px;">
              <button class="btn-muted" data-link="/app/academic" type="button">Open full report in Study Analytics</button>
            </div>
          </div>
        `
      } else if (res?.error || ar?.error) {
        contentHtml += `<div class="ai-preview" style="color:var(--danger)">${escapeHtml(res?.error || ar?.error)}</div>`
      } else if (res) {
        const text = res.answer || res.message || res.configurationMessage || 'Done.'
        contentHtml += `<div class="ai-preview">${escapeHtml(text).replace(/\n/g, '<br/>')}</div>`
        if (res.pendingAction?.id) {
          const pa = res.pendingAction
          contentHtml += `
            <div class="compact-row" style="border-color:var(--warning)">
              <div class="compact-row-main">
                <div class="compact-row-title" style="color:var(--warning)">Confirm action</div>
                <div class="compact-row-sub">${escapeHtml(pa.summary || '')}</div>
              </div>
              <button class="btn-accent" data-pa="${escapeHtml(pa.id)}" data-dec="confirm" type="button">Confirm</button>
              <button class="btn-danger" data-pa="${escapeHtml(pa.id)}" data-dec="cancel" type="button">Cancel</button>
            </div>
          `
        }
        if (res.featurePermissionRequest?.featureKey) {
          const fp = res.featurePermissionRequest
          contentHtml += `
            <div class="compact-form">
              <button class="btn-accent" data-fp="${escapeHtml(fp.featureKey)}" data-scope="request" type="button">Allow Once</button>
              <button class="btn-muted" data-fp="${escapeHtml(fp.featureKey)}" data-scope="conversation" type="button">Allow Session</button>
              <button class="btn-danger" data-fp="${escapeHtml(fp.featureKey)}" data-scope="deny" type="button">Deny</button>
            </div>
          `
        }
      } else {
        contentHtml += `<div class="muted-note">Ask LifeFlow AI to create tasks, notes, habits, or analyse your study.</div>`
      }
      els.expBody.innerHTML = contentHtml

      els.expBody.querySelectorAll('[data-analyst]').forEach((b) => {
        b.onclick = () => {
          state.aiResult = null
          void runStudyAnalyst(b.getAttribute('data-analyst'), b.getAttribute('data-aperiod'))
        }
      })
      els.expBody.querySelectorAll('[data-aiq]').forEach((b) => {
        b.onclick = () => {
          state.analystResult = null
          const q = b.getAttribute('data-aiq')
          els.aiInput.value = q
          void runAi(q)
        }
      })
      els.expBody.querySelectorAll('[data-pa]').forEach((b) => {
        b.onclick = async () => {
          state.aiBusy = true
          state.aiResult = { loading: true }
          renderExpandedBody()
          state.aiResult = await api.sendAiCommand({
            confirmPendingActionId: b.getAttribute('data-pa'),
            decision: b.getAttribute('data-dec'),
          })
          state.aiBusy = false
          renderExpandedBody()
        }
      })
      els.expBody.querySelectorAll('[data-fp]').forEach((b) => {
        b.onclick = async () => {
          const scope = b.getAttribute('data-scope')
          state.aiBusy = true
          state.aiResult = { loading: true }
          renderExpandedBody()
          state.aiResult = await api.sendAiCommand({
            featurePermissionDecision: {
              decision: scope === 'deny' ? 'deny' : 'allow',
              featureKey: b.getAttribute('data-fp'),
              scope: scope === 'deny' ? 'request' : scope,
              originalQuestion: state.lastQuestion,
            },
          })
          state.aiBusy = false
          renderExpandedBody()
        }
      })
    }

    els.expBody.querySelectorAll('[data-link]').forEach((row) => {
      row.onclick = () => api.openMainApp(row.getAttribute('data-link'))
    })
  }

  // ── Event Bindings ────────────────────────────────────────────────────────
  els.expCollapseBtn.onclick = () => void api.setExpanded(false)
  els.expOpenBtn.onclick = () => void api.openMainApp('/app')
  els.expSigninBtn.onclick = () => void api.openMainApp('/login')
  els.voiceBtn.onclick = () => void toggleVoice()
  els.aiSendBtn.onclick = () => {
    state.analystResult = null
    void runAi(els.aiInput.value)
  }

  els.aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      state.analystResult = null
      void runAi(els.aiInput.value)
    }
  })

  document.querySelectorAll('.qa-btn').forEach((btn) => {
    btn.onclick = () => setActivePanel(btn.getAttribute('data-panel'))
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.expanded) void api.setExpanded(false)
  })

  // ── Main Process Subscriptions ────────────────────────────────────────────
  api.onStateUpdated((payload) => {
    if (!payload) return
    state.snapshot = payload.snapshot
    state.settings = payload.settings
    state.desktopIntelligenceEnabled = payload.desktopIntelligenceEnabled !== false
    state.timerView = payload.snapshot?.focus?.timer ?? state.timerView
    applyTheme(payload.resolvedTheme || payload.snapshot?.theme || 'light')
    const vis = Array.isArray(payload.settings?.visibleSections)
      ? payload.settings.visibleSections
      : ['today', 'focus', 'tasks', 'habits', 'notes', 'study', 'ai']
    document.querySelectorAll('.qa-btn[data-panel]').forEach((btn) => {
      const p = btn.getAttribute('data-panel')
      btn.classList.toggle('hidden', !vis.includes(p))
    })
    renderPill()
    if (state.expanded) {
      renderExpandedHeader()
      if (state.activePanel !== 'ai') renderExpandedBody()
    }
  })

  api.onTimerTick((timerView) => {
    state.timerView = timerView
    renderPill()
    const readout = document.getElementById('live-timer-readout')
    const sub = document.getElementById('live-timer-sub')
    const bar = document.getElementById('live-timer-bar')
    if (readout && timerView) {
      readout.textContent = fmtMmSs(timerView.elapsedSeconds)
      if (sub) sub.textContent = `${timerView.subjectName} · ${fmtMmSs(timerView.remainingSeconds)} left`
      if (bar) bar.style.width = `${timerView.progressPercent}%`
    }
  })

  api.onModeChanged((payload) => {
    applyMode(Boolean(payload?.expanded), payload?.mode)
    if (payload?.expanded) setTimeout(() => els.aiInput.focus(), 50)
  })

  api.onNotificationPush((payload) => {
    if (!payload) return
    showActivity(payload.title || 'New reminder', {
      wave: true,
      deepLink: payload.deepLink || '/app/notifications',
      openOnClick: true,
      durationMs: 5000,
    })
  })

  api.onShortcutAction((payload) => {
    if (payload?.action === 'focus-ai') {
      setActivePanel('ai')
      setTimeout(() => els.aiInput.focus(), 50)
    } else if (payload?.action === 'quick-note') {
      state.notesSubTab = 'editor'
      setActivePanel('notes')
    } else if (payload?.action === 'quick-task') {
      state.tasksSubTab = 'form'
      setActivePanel('tasks')
    }
  })

  void api.getSnapshot().then((payload) => {
    if (!payload) return
    state.snapshot = payload.snapshot
    state.settings = payload.settings
    state.desktopIntelligenceEnabled = payload.desktopIntelligenceEnabled !== false
    state.timerView = payload.snapshot?.focus?.timer ?? null
    document.querySelectorAll('.qa-btn').forEach((btn) => {
      const active = btn.getAttribute('data-panel') === state.activePanel
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-selected', active ? 'true' : 'false')
    })
    applyTheme(payload.resolvedTheme || payload.snapshot?.theme || 'light')
    applyMode(Boolean(payload.expanded))
  })
})()
