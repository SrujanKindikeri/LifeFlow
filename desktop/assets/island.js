;(function () {
  const api = window.lifeflowIsland
  if (!api) return

  let state = {
    snapshot: null,
    resolvedTheme: 'light',
    settings: null,
    expanded: false,
    activeView: 'today',
    activeQuickForm: null,
    noteQuery: '',
    activity: null,
    activityTimer: null,
    activityHover: false,
    dragging: false,
    aiBusy: false,
    aiResult: null,
    lastQuestion: '',
    selectedExpenseCategory: 'Food',
    actionFeedback: null,
    feedbackTimer: null,
    recording: false,
    recognition: null,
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
    expGreeting: document.getElementById('exp-greeting'),
    expDatetime: document.getElementById('exp-datetime'),
    expSigninBtn: document.getElementById('exp-signin-btn'),
    expSettingsShortcut: document.getElementById('exp-settings-shortcut'),
    expOpenBtn: document.getElementById('exp-open-btn'),
    expCollapseBtn: document.getElementById('exp-collapse-btn'),
    aiInput: document.getElementById('ai-input'),
    voiceBtn: document.getElementById('voice-btn'),
    aiSendBtn: document.getElementById('ai-send-btn'),
    voiceHint: document.getElementById('voice-hint'),
    aiResponseSlot: document.getElementById('ai-response-slot'),
    quickDrawer: document.getElementById('quick-drawer'),
    viewBody: document.getElementById('view-body'),
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light'
    state.resolvedTheme = resolved
    document.documentElement.setAttribute('data-theme', resolved)
  }

  function getGreeting() {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 17) return 'Good afternoon'
    return 'Good evening'
  }

  function updateHeader() {
    const now = new Date()
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    const snap = state.snapshot
    const first = snap?.user?.name ? `, ${snap.user.name.split(' ')[0]}` : ''
    els.expGreeting.textContent = `${getGreeting()}${first}`
    const offlineSuffix = snap?.sync?.online === false ? ' · Offline' : ''
    els.expDatetime.textContent = `${dateStr} · ${timeStr}${offlineSuffix}`

    if (!snap || !snap.authenticated) {
      els.expSigninBtn.classList.remove('hidden')
    } else {
      els.expSigninBtn.classList.add('hidden')
    }
  }

  function setFeedback(ok, message) {
    if (state.feedbackTimer) clearTimeout(state.feedbackTimer)
    state.actionFeedback = { ok: Boolean(ok), message: String(message || '') }
    renderView()
    state.feedbackTimer = setTimeout(() => {
      state.actionFeedback = null
      if (state.expanded) renderView()
    }, 4000)
  }

  // ── Click-through outside visible interactive region ───────────────────────
  els.pill.addEventListener('mouseenter', () => {
    api.setMouseIgnore(false)
    if (state.activity) state.activityHover = true
  })
  els.pill.addEventListener('mouseleave', () => {
    if (!state.expanded && !state.dragging) {
      api.setMouseIgnore(true)
    }
    state.activityHover = false
  })
  els.expanded.addEventListener('mouseenter', () => {
    api.setMouseIgnore(false)
  })

  // ── Dragging Support ──────────────────────────────────────────────────────
  function setupDrag(el, onClickIfNotDragged) {
    if (!el) return
    let moved = false
    let lastX = 0
    let lastY = 0

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      if (e.target.closest('button, input, textarea')) return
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
      try {
        el.releasePointerCapture(e.pointerId)
      } catch {}
      if (moved) {
        void api.commitPosition()
      } else if (onClickIfNotDragged) {
        onClickIfNotDragged()
      }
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

  // ── Status & Compact/Activity Pill Rendering ──────────────────────────────
  function renderPill() {
    const snap = state.snapshot
    const isOnline = snap?.sync?.online !== false
    const isSyncing = snap?.sync?.phase === 'pushing' || snap?.sync?.phase === 'pulling' || state.aiBusy

    for (const dot of [els.pillDot, els.expDot]) {
      dot.classList.remove('online', 'offline', 'syncing')
      if (isSyncing) dot.classList.add('syncing')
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

  // ── Mode Switching ────────────────────────────────────────────────────────
  function applyMode(expanded, mode) {
    state.expanded = Boolean(expanded)
    if (state.expanded) {
      clearActivity()
      api.setMouseIgnore(false)
      els.pill.classList.add('hidden')
      els.expanded.classList.remove('hidden')
      if (mode === 'quick-note') openQuickDrawer('note')
      else if (mode === 'quick-task') openQuickDrawer('task')
      updateHeader()
      renderAiSlot()
      renderView()
    } else {
      els.expanded.classList.add('hidden')
      els.pill.classList.remove('hidden')
      renderPill()
      api.setMouseIgnore(true)
    }
  }

  function setActiveView(view) {
    state.activeView = view
    state.actionFeedback = null
    document.querySelectorAll('.nav-icon-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view)
    })
    renderView()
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
      setVoiceHint('Voice input unavailable on this device. Type your command instead.', true)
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
      } else {
        setVoiceHint('')
      }
    }
    rec.start()
  }

  // ── AI Execution & Contextual Response Slot ───────────────────────────────
  function renderAiSlot() {
    const res = state.aiResult
    if (!res) {
      els.aiResponseSlot.classList.add('hidden')
      els.aiResponseSlot.innerHTML = ''
      return
    }
    els.aiResponseSlot.classList.remove('hidden')

    if (res.loading) {
      els.aiResponseSlot.innerHTML = `<span style="color:var(--accent)">✦ Thinking with LifeFlow AI...</span>`
      return
    }
    if (res.error) {
      els.aiResponseSlot.innerHTML = `
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
          <span style="color:var(--danger)">${escapeHtml(res.error)}</span>
          <button id="ai-dismiss-btn" class="exp-icon-btn" style="width:20px;height:20px;flex-shrink:0" type="button">×</button>
        </div>`
      document.getElementById('ai-dismiss-btn').onclick = () => {
        state.aiResult = null
        renderAiSlot()
      }
      return
    }

    const text = res.answer || res.message || res.configurationMessage || 'Done.'
    let html = `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start;">
        <div>${escapeHtml(text).replace(/\n/g, '<br/>')}</div>
        <button id="ai-dismiss-btn" class="exp-icon-btn" style="width:20px;height:20px;flex-shrink:0" type="button">×</button>
      </div>
    `

    if (res.pendingAction?.id) {
      const pa = res.pendingAction
      html += `
        <div class="compact-form" style="margin-top:6px;">
          <span style="flex:1;font-size:10.5px;color:var(--warning);font-weight:600;">${escapeHtml(pa.summary || 'Confirm action')}</span>
          <button class="btn-accent" data-pa="${escapeHtml(pa.id)}" data-dec="confirm" type="button">Confirm</button>
          <button class="btn-danger" data-pa="${escapeHtml(pa.id)}" data-dec="cancel" type="button">Cancel</button>
        </div>
      `
    }

    if (res.featurePermissionRequest?.featureKey) {
      const fp = res.featurePermissionRequest
      html += `
        <div class="compact-form" style="margin-top:6px;">
          <button class="btn-accent" data-fp="${escapeHtml(fp.featureKey)}" data-scope="request" type="button">Allow Once</button>
          <button class="btn-muted" data-fp="${escapeHtml(fp.featureKey)}" data-scope="conversation" type="button">Allow Session</button>
          <button class="btn-danger" data-fp="${escapeHtml(fp.featureKey)}" data-scope="deny" type="button">Deny</button>
        </div>
      `
    }

    els.aiResponseSlot.innerHTML = html

    document.getElementById('ai-dismiss-btn').onclick = () => {
      state.aiResult = null
      renderAiSlot()
    }

    els.aiResponseSlot.querySelectorAll('[data-pa]').forEach((b) => {
      b.onclick = async () => {
        state.aiBusy = true
        state.aiResult = { loading: true }
        renderAiSlot()
        state.aiResult = await api.sendAiCommand({
          confirmPendingActionId: b.getAttribute('data-pa'),
          decision: b.getAttribute('data-dec'),
        })
        state.aiBusy = false
        renderAiSlot()
      }
    })

    els.aiResponseSlot.querySelectorAll('[data-fp]').forEach((b) => {
      b.onclick = async () => {
        const scope = b.getAttribute('data-scope')
        state.aiBusy = true
        state.aiResult = { loading: true }
        renderAiSlot()
        state.aiResult = await api.sendAiCommand({
          featurePermissionDecision: {
            decision: scope === 'deny' ? 'deny' : 'allow',
            featureKey: b.getAttribute('data-fp'),
            scope: scope === 'deny' ? 'request' : scope,
            originalQuestion: state.lastQuestion,
          },
        })
        state.aiBusy = false
        renderAiSlot()
      }
    })
  }

  async function runAi(questionText, summaryOnly = false) {
    const q = (questionText || '').trim()
    if (!q && !summaryOnly) return
    state.lastQuestion = q
    state.aiBusy = true
    state.aiResult = { loading: true }
    renderPill()
    renderAiSlot()

    const reply = await api.sendAiCommand({ question: q, summaryOnly, period: 'daily' })
    state.aiBusy = false
    state.aiResult = reply
    renderPill()
    renderAiSlot()
  }

  // ── Quick-Create Inline Drawer ────────────────────────────────────────────
  function openQuickDrawer(kind) {
    if (!kind || state.activeQuickForm === kind) {
      state.activeQuickForm = null
      els.quickDrawer.classList.add('hidden')
      els.quickDrawer.innerHTML = ''
      document.querySelectorAll('.qa-chip').forEach((c) => c.classList.remove('active'))
      return
    }
    state.activeQuickForm = kind
    document.querySelectorAll('.qa-chip').forEach((c) => {
      c.classList.toggle('active', c.getAttribute('data-quick-form') === kind)
    })
    els.quickDrawer.classList.remove('hidden')

    if (kind === 'task') {
      els.quickDrawer.innerHTML = `
        <form class="compact-form" id="qd-form">
          <input id="qd-val" class="compact-input" placeholder="Task title..." required />
          <button class="btn-accent" type="submit">Add</button>
          <button class="btn-muted" id="qd-close" type="button">×</button>
        </form>
      `
      document.getElementById('qd-form').onsubmit = async (e) => {
        e.preventDefault()
        const title = document.getElementById('qd-val').value.trim()
        if (!title) return
        const res = await api.executeQuickAction({ type: 'createTask', title })
        if (res?.ok) openQuickDrawer(null)
        setFeedback(Boolean(res?.ok), res?.message || 'Unable to create task.')
      }
    } else if (kind === 'note') {
      els.quickDrawer.innerHTML = `
        <form class="compact-form" id="qd-form">
          <input id="qd-val" class="compact-input" placeholder="Note title..." required />
          <button class="btn-accent" type="submit">Save</button>
          <button class="btn-muted" id="qd-close" type="button">×</button>
        </form>
      `
      document.getElementById('qd-form').onsubmit = async (e) => {
        e.preventDefault()
        const title = document.getElementById('qd-val').value.trim()
        if (!title) return
        const res = await api.executeQuickAction({ type: 'createNote', title, content: '' })
        if (res?.ok) openQuickDrawer(null)
        setFeedback(Boolean(res?.ok), res?.message || 'Unable to save note.')
      }
    } else if (kind === 'habit') {
      els.quickDrawer.innerHTML = `
        <form class="compact-form" id="qd-form">
          <input id="qd-val" class="compact-input" placeholder="Daily habit name..." required />
          <button class="btn-accent" type="submit">Create</button>
          <button class="btn-muted" id="qd-close" type="button">×</button>
        </form>
      `
      document.getElementById('qd-form').onsubmit = async (e) => {
        e.preventDefault()
        const name = document.getElementById('qd-val').value.trim()
        if (!name) return
        const res = await api.executeQuickAction({ type: 'createHabit', name, frequency: 'daily' })
        if (res?.ok) openQuickDrawer(null)
        setFeedback(Boolean(res?.ok), res?.message || 'Unable to create habit.')
      }
    } else if (kind === 'expense') {
      const cats = ['Food', 'Transport', 'Shopping', 'Bills', 'Other']
      els.quickDrawer.innerHTML = `
        <form class="compact-form" id="qd-form">
          <input id="qd-amt" class="compact-input" type="number" min="1" placeholder="₹ Amount" style="max-width:92px" required />
          <input id="qd-desc" class="compact-input" placeholder="Description..." />
          <button class="btn-accent" type="submit">Save</button>
          <button class="btn-muted" id="qd-close" type="button">×</button>
        </form>
        <div class="cat-chips">
          ${cats
            .map(
              (c) => `<button type="button" class="cat-chip ${state.selectedExpenseCategory === c ? 'active' : ''}" data-cat="${c}">${c}</button>`,
            )
            .join('')}
        </div>
      `
      els.quickDrawer.querySelectorAll('[data-cat]').forEach((chip) => {
        chip.onclick = () => {
          state.selectedExpenseCategory = chip.getAttribute('data-cat')
          els.quickDrawer.querySelectorAll('[data-cat]').forEach((c) => {
            c.classList.toggle('active', c.getAttribute('data-cat') === state.selectedExpenseCategory)
          })
        }
      })
      document.getElementById('qd-form').onsubmit = async (e) => {
        e.preventDefault()
        const amount = Number(document.getElementById('qd-amt').value)
        const description = document.getElementById('qd-desc').value.trim()
        const res = await api.executeQuickAction({
          type: 'addExpense',
          amount,
          category: state.selectedExpenseCategory,
          description,
        })
        if (res?.ok) openQuickDrawer(null)
        setFeedback(Boolean(res?.ok), res?.message || 'Unable to save expense.')
      }
    }

    document.getElementById('qd-close')?.addEventListener('click', () => openQuickDrawer(null))
    const firstInput = els.quickDrawer.querySelector('input')
    if (firstInput) setTimeout(() => firstInput.focus(), 30)
  }

  // ── Contextual View Renderer ──────────────────────────────────────────────
  function renderFeedbackBanner() {
    if (!state.actionFeedback?.message) return ''
    const cls = state.actionFeedback.ok ? 'ok' : 'err'
    return `<div class="feedback-banner ${cls}">${escapeHtml(state.actionFeedback.message)}</div>`
  }

  function renderView() {
    const view = state.activeView
    const snap = state.snapshot
    const settings = state.settings
    const fb = renderFeedbackBanner()

    if (view === 'settings') {
      if (!settings) return
      els.viewBody.innerHTML = `
        ${fb}
        <div class="section-label">Behavior & Startup</div>
        <label class="setting-row">
          <span>Start with Windows (Background)</span>
          <input type="checkbox" id="set-startup" ${settings.launchAtStartup ? 'checked' : ''} />
        </label>
        <label class="setting-row">
          <span>Always on Top</span>
          <input type="checkbox" id="set-aot" ${settings.alwaysOnTop ? 'checked' : ''} />
        </label>
        <label class="setting-row">
          <span>Snap to Screen Edges</span>
          <input type="checkbox" id="set-snap" ${settings.snapToEdge ? 'checked' : ''} />
        </label>
        <label class="setting-row">
          <span>Hide Sensitive Previews</span>
          <input type="checkbox" id="set-privacy" ${settings.hideSensitivePreviews ? 'checked' : ''} />
        </label>
        <div class="setting-row">
          <span>Island Position</span>
          <button id="set-center-btn" class="btn-muted" type="button">Center Top</button>
        </div>
        <div class="section-label">Global Shortcuts</div>
        <div class="setting-row">
          <span>Expand / Collapse</span>
          <input class="shortcut-input" data-sc="toggleExpand" value="${escapeHtml(settings.shortcuts.toggleExpand)}" />
        </div>
        <div class="setting-row">
          <span>Show / Hide</span>
          <input class="shortcut-input" data-sc="toggleVisible" value="${escapeHtml(settings.shortcuts.toggleVisible)}" />
        </div>
        <div class="setting-row">
          <span>Focus AI</span>
          <input class="shortcut-input" data-sc="focusAi" value="${escapeHtml(settings.shortcuts.focusAi)}" />
        </div>
      `
      document.getElementById('set-startup').onchange = (e) => api.updateSettings({ launchAtStartup: e.target.checked })
      document.getElementById('set-aot').onchange = (e) => api.updateSettings({ alwaysOnTop: e.target.checked })
      document.getElementById('set-snap').onchange = (e) => api.updateSettings({ snapToEdge: e.target.checked })
      document.getElementById('set-privacy').onchange = (e) => api.updateSettings({ hideSensitivePreviews: e.target.checked })
      document.getElementById('set-center-btn').onclick = () => api.centerPosition()
      els.viewBody.querySelectorAll('[data-sc]').forEach((inp) => {
        inp.addEventListener('change', (e) => {
          api.updateSettings({ shortcuts: { [inp.getAttribute('data-sc')]: e.target.value.trim() } })
        })
      })
      return
    }

    if (!snap || !snap.authenticated) {
      els.viewBody.innerHTML = `
        ${fb}
        <div class="compact-row">
          <div class="compact-row-main">
            <div class="compact-row-title">Sign in to LifeFlow</div>
            <div class="compact-row-sub">Your desktop session is reused automatically once signed in.</div>
          </div>
          <button id="inline-signin" class="btn-accent" type="button">Sign in</button>
        </div>
      `
      document.getElementById('inline-signin').onclick = () => api.openMainApp('/login')
      return
    }

    if (view === 'today') {
      const ov = snap.overview
      const upcoming = snap.events.slice(0, 3)
      const notifs = snap.notifications.slice(0, 3)
      els.viewBody.innerHTML = `
        ${fb}
        <div class="stat-grid">
          <div class="stat-card">
            <div class="stat-value">${ov.tasksRemaining}</div>
            <div class="stat-label">Tasks left${ov.overdueTasks ? ` (${ov.overdueTasks} overdue)` : ''}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">${ov.habitsCompleted}/${ov.habitsTotal}</div>
            <div class="stat-label">Habits completed</div>
          </div>
        </div>
        <div class="section-label">Upcoming Reminders</div>
        ${
          upcoming.length
            ? upcoming
                .map(
                  (ev) => `
          <div class="compact-row" data-link="/app/calendar">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(ev.title)}</div>
              <div class="compact-row-sub">${escapeHtml(ev.date)}${ev.startTime ? ` · ${escapeHtml(ev.startTime)}` : ' · All day'}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No upcoming events</div>'
        }
        <div class="section-label">Recent Activity</div>
        ${
          notifs.length
            ? notifs
                .map(
                  (n) => `
          <div class="compact-row" data-link="${escapeHtml(n.deepLink || '/app/notifications')}">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(n.title)}</div>
              <div class="compact-row-sub">${escapeHtml(n.message)}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">All caught up</div>'
        }
      `
    } else if (view === 'tasks') {
      const items = snap.tasks.slice(0, 8)
      els.viewBody.innerHTML = `
        ${fb}
        ${
          items.length
            ? items
                .map(
                  (t) => `
          <div class="compact-row">
            <button class="check-circle ${t.completed ? 'done' : ''}" data-task="${escapeHtml(t._id)}" type="button">✓</button>
            <div class="compact-row-main" data-link="/app/tasks">
              <div class="compact-row-title">${escapeHtml(t.title)}</div>
              <div class="compact-row-sub ${t.overdue ? 'overdue' : ''}">${t.overdue ? 'Overdue · ' : ''}${escapeHtml(t.dueDate || 'Today')} · ${escapeHtml(t.priority)}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No pending tasks</div>'
        }
      `
      els.viewBody.querySelectorAll('[data-task]').forEach((b) => {
        b.onclick = async () => {
          const res = await api.executeQuickAction({
            type: 'toggleTask',
            id: b.getAttribute('data-task'),
            completed: true,
          })
          setFeedback(Boolean(res?.ok), res?.message || 'Unable to update task.')
        }
      })
    } else if (view === 'habits') {
      const items = snap.habits.slice(0, 8)
      els.viewBody.innerHTML = `
        ${fb}
        ${
          items.length
            ? items
                .map(
                  (h) => `
          <div class="compact-row">
            <button class="check-circle ${h.completedToday ? 'done' : ''}" data-habit="${escapeHtml(h._id)}" type="button">✓</button>
            <div class="compact-row-main" data-link="/app/habits">
              <div class="compact-row-title">${escapeHtml(h.icon)} ${escapeHtml(h.name)}</div>
              <div class="compact-row-sub">${h.completedToday ? 'Completed today' : 'Pending'}${h.streak > 0 ? ` · ${h.streak}d streak` : ''}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No active habits</div>'
        }
      `
      els.viewBody.querySelectorAll('[data-habit]').forEach((b) => {
        b.onclick = async () => {
          const res = await api.executeQuickAction({
            type: 'completeHabit',
            habitId: b.getAttribute('data-habit'),
          })
          setFeedback(Boolean(res?.ok), res?.message || 'Unable to log habit.')
        }
      })
    } else if (view === 'notes') {
      const q = state.noteQuery.toLowerCase()
      const items = snap.notes
        .filter((n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
        .slice(0, 8)
      els.viewBody.innerHTML = `
        ${fb}
        <input id="note-search" class="compact-input" placeholder="Search notes..." value="${escapeHtml(state.noteQuery)}" />
        ${
          items.length
            ? items
                .map(
                  (n) => `
          <div class="compact-row" data-link="/app/notes">
            <div class="compact-row-main">
              <div class="compact-row-title">${n.pinned ? '📌 ' : ''}${escapeHtml(n.title)}</div>
              <div class="compact-row-sub">${escapeHtml(n.content || 'Empty note')}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No matching notes</div>'
        }
      `
      const searchInp = document.getElementById('note-search')
      searchInp?.addEventListener('input', (e) => {
        state.noteQuery = e.target.value
        renderView()
        const refocused = document.getElementById('note-search')
        if (refocused) {
          refocused.focus()
          refocused.setSelectionRange(refocused.value.length, refocused.value.length)
        }
      })
    } else if (view === 'plan') {
      els.viewBody.innerHTML = `
        ${fb}
        <div class="section-label">Calendar</div>
        ${
          snap.events.length
            ? snap.events
                .slice(0, 4)
                .map(
                  (ev) => `
          <div class="compact-row" data-link="/app/calendar">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(ev.title)}</div>
              <div class="compact-row-sub">${escapeHtml(ev.date)}${ev.startTime ? ` · ${escapeHtml(ev.startTime)}` : ' · All day'}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No upcoming events</div>'
        }
        <div class="section-label">Active Projects</div>
        ${
          snap.projects.length
            ? snap.projects
                .slice(0, 4)
                .map(
                  (p) => `
          <div class="compact-row" data-link="/app/projects">
            <div class="compact-row-main">
              <div class="compact-row-title">${escapeHtml(p.title)}</div>
              <div class="compact-row-sub">${p.completedTaskCount}/${p.taskCount} tasks${p.dueDate ? ` · Due ${escapeHtml(p.dueDate)}` : ''}</div>
            </div>
          </div>`,
                )
                .join('')
            : '<div class="muted-note">No active projects</div>'
        }
      `
    }

    els.viewBody.querySelectorAll('[data-link]').forEach((row) => {
      row.onclick = () => api.openMainApp(row.getAttribute('data-link'))
    })
  }

  // ── Event Bindings ────────────────────────────────────────────────────────
  els.expCollapseBtn.onclick = () => void api.setExpanded(false)
  els.expOpenBtn.onclick = () => void api.openMainApp('/app')
  els.expSigninBtn.onclick = () => void api.openMainApp('/login')
  els.expSettingsShortcut.onclick = () => setActiveView(state.activeView === 'settings' ? 'today' : 'settings')
  els.voiceBtn.onclick = () => void toggleVoice()
  els.aiSendBtn.onclick = () => void runAi(els.aiInput.value)

  els.aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void runAi(els.aiInput.value)
    }
  })

  document.querySelectorAll('.prompt-chip').forEach((btn) => {
    btn.onclick = () => {
      const prompt = btn.getAttribute('data-prompt')
      const summary = btn.getAttribute('data-summary') === '1'
      els.aiInput.value = prompt
      void runAi(prompt, summary)
    }
  })

  document.querySelectorAll('.qa-chip').forEach((btn) => {
    btn.onclick = () => openQuickDrawer(btn.getAttribute('data-quick-form'))
  })

  document.querySelectorAll('.nav-icon-btn').forEach((btn) => {
    btn.onclick = () => setActiveView(btn.getAttribute('data-view'))
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.expanded) {
      void api.setExpanded(false)
    }
  })

  // ── Main Process Subscriptions ────────────────────────────────────────────
  api.onStateUpdated((payload) => {
    if (!payload) return
    state.snapshot = payload.snapshot
    state.settings = payload.settings
    applyTheme(payload.resolvedTheme || payload.snapshot?.theme || 'light')
    renderPill()
    if (state.expanded) {
      updateHeader()
      renderView()
    }
  })

  api.onModeChanged((payload) => {
    applyMode(Boolean(payload?.expanded), payload?.mode)
    if (payload?.expanded) {
      setTimeout(() => els.aiInput.focus(), 50)
    }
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
      setTimeout(() => els.aiInput.focus(), 50)
    } else if (payload?.action === 'quick-note') {
      openQuickDrawer('note')
    } else if (payload?.action === 'quick-task') {
      openQuickDrawer('task')
    }
  })

  // Initial load + 30s header clock
  void api.getSnapshot().then((payload) => {
    if (!payload) return
    state.snapshot = payload.snapshot
    state.settings = payload.settings
    applyTheme(payload.resolvedTheme || payload.snapshot?.theme || 'light')
    applyMode(Boolean(payload.expanded))
  })
  setInterval(() => {
    if (state.expanded) updateHeader()
  }, 30_000)
})()
