;(function () {
  const api = window.lifeflowIsland
  if (!api) return

  let state = {
    snapshot: null,
    settings: null,
    expanded: false,
    activeTab: 'today',
    noteSearchQuery: '',
    aiBusy: false,
    aiResult: null,
    lastQuestion: '',
    pendingToast: null,
    toastTimer: null,
    recording: false,
    recognition: null,
    activeForm: null,
  }

  const els = {
    compactPill: document.getElementById('compact-pill'),
    expandedCard: document.getElementById('expanded-card'),
    pillDragZone: document.getElementById('pill-drag-zone'),
    expandedDragZone: document.getElementById('expanded-drag-zone'),
    compactTitle: document.getElementById('compact-title'),
    compactMeta: document.getElementById('compact-meta'),
    compactStatusDot: document.getElementById('compact-status-dot'),
    expandedStatusDot: document.getElementById('expanded-status-dot'),
    compactNotifBadge: document.getElementById('compact-notif-badge'),
    compactActions: document.getElementById('compact-actions'),
    compactAiBtn: document.getElementById('compact-ai-btn'),
    compactMicBtn: document.getElementById('compact-mic-btn'),
    toastContent: document.getElementById('toast-content'),
    toastTitle: document.getElementById('toast-title'),
    toastBody: document.getElementById('toast-body'),
    toastOpenBtn: document.getElementById('toast-open-btn'),
    toastDismissBtn: document.getElementById('toast-dismiss-btn'),
    greetingText: document.getElementById('greeting-text'),
    datetimeText: document.getElementById('datetime-text'),
    privacyToggleBtn: document.getElementById('privacy-toggle-btn'),
    syncNowBtn: document.getElementById('sync-now-btn'),
    openMainBtn: document.getElementById('open-main-btn'),
    hideIslandBtn: document.getElementById('hide-island-btn'),
    collapseBtn: document.getElementById('collapse-btn'),
    aiInput: document.getElementById('ai-input'),
    voiceBtn: document.getElementById('voice-btn'),
    aiSendBtn: document.getElementById('ai-send-btn'),
    voiceStatus: document.getElementById('voice-status'),
    aiResponseBox: document.getElementById('ai-response-box'),
    quickFormDrawer: document.getElementById('quick-form-drawer'),
    tabContent: document.getElementById('tab-content'),
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function getGreeting() {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 17) return 'Good afternoon'
    return 'Good evening'
  }

  function updateClock() {
    const now = new Date()
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const dateStr = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
    const name = state.snapshot?.user?.name ? `, ${state.snapshot.user.name.split(' ')[0]}` : ''
    els.greetingText.textContent = `${getGreeting()}${name}`
    const syncLabel = state.snapshot?.sync?.online === false ? ' · Offline' : ''
    els.datetimeText.textContent = `${dateStr} · ${timeStr}${syncLabel}`
  }

  // ── Dragging Support ──────────────────────────────────────────────────────
  function setupDrag(el, onClickIfNotDragged) {
    if (!el) return
    let dragging = false
    let moved = false
    let lastX = 0
    let lastY = 0

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      if (e.target.closest('button, input, select, textarea')) return
      dragging = true
      moved = false
      lastX = e.screenX
      lastY = e.screenY
      el.setPointerCapture(e.pointerId)
    })

    el.addEventListener('pointermove', (e) => {
      if (!dragging) return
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
      if (!dragging) return
      dragging = false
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

  setupDrag(els.pillDragZone, () => {
    void api.setExpanded(true)
  })
  setupDrag(els.expandedDragZone, null)

  // ── Mode & Toast Rendering ────────────────────────────────────────────────
  function applyMode(expanded) {
    state.expanded = Boolean(expanded)
    if (state.expanded) {
      dismissToast(false)
      els.compactPill.classList.add('hidden')
      els.expandedCard.classList.remove('hidden')
      updateClock()
      renderTabContent()
    } else {
      els.expandedCard.classList.add('hidden')
      els.compactPill.classList.remove('hidden')
    }
  }

  function showToast(payload) {
    if (state.expanded) return
    state.pendingToast = payload
    els.pillDragZone.classList.add('hidden')
    els.compactActions.classList.add('hidden')
    els.toastContent.classList.remove('hidden')
    els.toastTitle.textContent = payload.title || 'LifeFlow Reminder'
    els.toastBody.textContent = payload.message || ''

    if (state.toastTimer) clearTimeout(state.toastTimer)
    state.toastTimer = setTimeout(() => dismissToast(true), 7000)
  }

  function dismissToast(notifyMain) {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer)
      state.toastTimer = null
    }
    state.pendingToast = null
    els.toastContent.classList.add('hidden')
    els.pillDragZone.classList.remove('hidden')
    els.compactActions.classList.remove('hidden')
    if (notifyMain) {
      void api.setToastMode(false)
    }
  }

  els.toastOpenBtn.addEventListener('click', () => {
    const deepLink = state.pendingToast?.deepLink || '/app/notifications'
    dismissToast(true)
    void api.openMainApp(deepLink)
  })
  els.toastDismissBtn.addEventListener('click', () => dismissToast(true))

  // ── Compact Pill Summary ──────────────────────────────────────────────────
  function renderCompactPill() {
    const snap = state.snapshot
    const isOnline = snap?.sync?.online !== false
    const isSyncing = snap?.sync?.phase === 'pushing' || snap?.sync?.phase === 'pulling'

    for (const dot of [els.compactStatusDot, els.expandedStatusDot]) {
      dot.classList.remove('online', 'offline', 'syncing')
      if (isSyncing || state.aiBusy) dot.classList.add('syncing')
      else if (!isOnline) dot.classList.add('offline')
      else dot.classList.add('online')
    }

    if (!snap || !snap.authenticated) {
      els.compactTitle.textContent = 'LifeFlow'
      els.compactMeta.textContent = 'Sign in to sync'
      els.compactNotifBadge.classList.add('hidden')
      return
    }

    const tasksLeft = snap.overview.tasksRemaining
    const habitsDone = snap.overview.habitsCompleted
    const habitsTotal = snap.overview.habitsTotal
    els.compactTitle.textContent = 'LifeFlow'
    els.compactMeta.textContent =
      tasksLeft > 0
        ? `${tasksLeft} task${tasksLeft === 1 ? '' : 's'} · ${habitsDone}/${habitsTotal} habits`
        : `${habitsDone}/${habitsTotal} habits done`

    const unread = snap.overview.unreadNotificationsCount
    if (unread > 0) {
      els.compactNotifBadge.textContent = String(unread > 99 ? '99+' : unread)
      els.compactNotifBadge.classList.remove('hidden')
    } else {
      els.compactNotifBadge.classList.add('hidden')
    }
  }

  // ── Voice Input (Optional, User-Triggered) ────────────────────────────────
  function setVoiceStatus(text, isError = false) {
    if (!text) {
      els.voiceStatus.classList.add('hidden')
      els.voiceStatus.textContent = ''
      return
    }
    els.voiceStatus.textContent = text
    els.voiceStatus.style.color = isError ? 'var(--danger)' : 'var(--accent)'
    els.voiceStatus.classList.remove('hidden')
  }

  async function toggleVoiceRecording() {
    if (state.recording && state.recognition) {
      state.recognition.stop()
      return
    }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!SpeechRec) {
      setVoiceStatus('Speech recognition is unavailable on this system. Type your command instead.', true)
      return
    }

    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((t) => t.stop())
      }
    } catch {
      setVoiceStatus('Microphone access denied. Enable microphone permission in Windows Privacy settings.', true)
      return
    }

    const rec = new SpeechRec()
    rec.lang = 'en-US'
    rec.interimResults = true
    rec.maxAlternatives = 1

    state.recognition = rec
    state.recording = true
    els.voiceBtn.classList.add('recording')
    els.compactMicBtn.classList.add('recording')
    setVoiceStatus('Listening... Speak now (click mic to stop)')

    rec.onresult = (event) => {
      let transcript = ''
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript
      }
      els.aiInput.value = transcript.trim()
    }

    rec.onerror = (event) => {
      state.recording = false
      els.voiceBtn.classList.remove('recording')
      els.compactMicBtn.classList.remove('recording')
      setVoiceStatus(`Voice error: ${event.error || 'Could not capture audio.'}`, true)
    }

    rec.onend = () => {
      state.recording = false
      state.recognition = null
      els.voiceBtn.classList.remove('recording')
      els.compactMicBtn.classList.remove('recording')
      if (els.aiInput.value.trim()) {
        setVoiceStatus('Review transcription above, then press Enter or Send.')
        els.aiInput.focus()
      } else {
        setVoiceStatus('')
      }
    }

    rec.start()
  }

  // ── AI Command Center ─────────────────────────────────────────────────────
  function renderAiResponse() {
    const res = state.aiResult
    if (!res) {
      els.aiResponseBox.classList.add('hidden')
      els.aiResponseBox.innerHTML = ''
      return
    }
    els.aiResponseBox.classList.remove('hidden')

    if (res.loading) {
      els.aiResponseBox.innerHTML = `<span style="color:var(--accent)">Thinking with LifeFlow AI...</span>`
      return
    }

    if (res.error) {
      els.aiResponseBox.innerHTML = `<span style="color:var(--danger)">${escapeHtml(res.error)}</span>`
      return
    }

    const answer = res.answer || res.message || res.configurationMessage || 'Done.'
    let html = `<div>${escapeHtml(answer).replace(/\n/g, '<br/>')}</div>`

    if (res.pendingAction && res.pendingAction.id) {
      const pa = res.pendingAction
      html += `
        <div style="margin-top:6px;padding:6px 8px;border-radius:8px;background:rgba(251,191,36,0.12);border:1px solid rgba(251,191,36,0.3)">
          <div style="font-weight:600;color:var(--warning);font-size:11px;">Confirmation Required</div>
          <div style="font-size:11px;margin-top:2px;">${escapeHtml(pa.summary || '')}</div>
          <div class="ai-action-row">
            <button class="btn-primary-sm" data-confirm-pa="${escapeHtml(pa.id)}" data-decision="confirm" type="button">Confirm</button>
            <button class="btn-danger-sm" data-confirm-pa="${escapeHtml(pa.id)}" data-decision="cancel" type="button">Cancel</button>
          </div>
        </div>
      `
    }

    if (res.featurePermissionRequest && res.featurePermissionRequest.featureKey) {
      const fp = res.featurePermissionRequest
      html += `
        <div class="ai-action-row">
          <button class="btn-primary-sm" data-grant-fp="${escapeHtml(fp.featureKey)}" data-scope="request" type="button">Allow Once</button>
          <button class="btn-ghost-sm" data-grant-fp="${escapeHtml(fp.featureKey)}" data-scope="conversation" type="button">Allow Session</button>
          <button class="btn-danger-sm" data-grant-fp="${escapeHtml(fp.featureKey)}" data-scope="deny" type="button">Deny</button>
        </div>
      `
    }

    els.aiResponseBox.innerHTML = html

    els.aiResponseBox.querySelectorAll('[data-confirm-pa]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-confirm-pa')
        const decision = btn.getAttribute('data-decision')
        state.aiBusy = true
        state.aiResult = { loading: true }
        renderAiResponse()
        const reply = await api.sendAiCommand({ confirmPendingActionId: id, decision })
        state.aiBusy = false
        state.aiResult = reply
        renderAiResponse()
      })
    })

    els.aiResponseBox.querySelectorAll('[data-grant-fp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const featureKey = btn.getAttribute('data-grant-fp')
        const scope = btn.getAttribute('data-scope')
        state.aiBusy = true
        state.aiResult = { loading: true }
        renderAiResponse()
        const reply = await api.sendAiCommand({
          featurePermissionDecision: {
            decision: scope === 'deny' ? 'deny' : 'allow',
            featureKey,
            scope: scope === 'deny' ? 'request' : scope,
            originalQuestion: state.lastQuestion,
          },
        })
        state.aiBusy = false
        state.aiResult = reply
        renderAiResponse()
      })
    })
  }

  async function submitAiQuestion(questionText, summaryOnly = false) {
    const q = (questionText || '').trim()
    if (!q && !summaryOnly) return
    state.lastQuestion = q
    state.aiBusy = true
    state.aiResult = { loading: true }
    renderCompactPill()
    renderAiResponse()

    const reply = await api.sendAiCommand({
      question: q,
      summaryOnly,
      period: 'daily',
    })

    state.aiBusy = false
    state.aiResult = reply
    renderCompactPill()
    renderAiResponse()
  }

  // ── Quick-Create Inline Forms ─────────────────────────────────────────────
  function openQuickForm(kind) {
    if (!kind || state.activeForm === kind) {
      state.activeForm = null
      els.quickFormDrawer.classList.add('hidden')
      els.quickFormDrawer.innerHTML = ''
      return
    }
    state.activeForm = kind
    els.quickFormDrawer.classList.remove('hidden')

    if (kind === 'note') {
      els.quickFormDrawer.innerHTML = `
        <div class="form-row">
          <input id="qf-title" class="form-input" placeholder="Note title..." />
          <button id="qf-save" class="btn-primary-sm" type="button">Save</button>
          <button id="qf-cancel" class="btn-ghost-sm" type="button">×</button>
        </div>
        <input id="qf-body" class="form-input" placeholder="Note content (optional)..." />
      `
      document.getElementById('qf-save').onclick = async () => {
        const title = document.getElementById('qf-title').value.trim()
        const content = document.getElementById('qf-body').value.trim()
        const res = await api.executeQuickAction({ type: 'createNote', title, content })
        state.aiResult = { message: res.message, error: res.ok ? null : res.message }
        renderAiResponse()
        if (res.ok) openQuickForm(null)
      }
    } else if (kind === 'task') {
      const today = state.snapshot?.todayYmd || ''
      els.quickFormDrawer.innerHTML = `
        <div class="form-row">
          <input id="qf-title" class="form-input" placeholder="Task title..." />
          <select id="qf-priority" class="form-select" style="max-width:95px">
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div class="form-row">
          <input id="qf-date" class="form-input" type="date" value="${escapeHtml(today)}" />
          <button id="qf-save" class="btn-primary-sm" type="button">Add Task</button>
          <button id="qf-cancel" class="btn-ghost-sm" type="button">×</button>
        </div>
      `
      document.getElementById('qf-save').onclick = async () => {
        const title = document.getElementById('qf-title').value.trim()
        const priority = document.getElementById('qf-priority').value
        const dueDate = document.getElementById('qf-date').value
        const res = await api.executeQuickAction({ type: 'createTask', title, priority, dueDate })
        state.aiResult = { message: res.message, error: res.ok ? null : res.message }
        renderAiResponse()
        if (res.ok) openQuickForm(null)
      }
    } else if (kind === 'expense') {
      els.quickFormDrawer.innerHTML = `
        <div class="form-row">
          <input id="qf-amount" class="form-input" type="number" min="1" placeholder="Amount (₹)" style="max-width:110px" />
          <select id="qf-cat" class="form-select">
            <option value="Food">Food</option>
            <option value="Transport">Transport</option>
            <option value="Shopping">Shopping</option>
            <option value="Bills">Bills</option>
            <option value="Health">Health</option>
            <option value="Entertainment">Entertainment</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div class="form-row">
          <input id="qf-desc" class="form-input" placeholder="Description (optional)..." />
          <button id="qf-save" class="btn-primary-sm" type="button">Save</button>
          <button id="qf-cancel" class="btn-ghost-sm" type="button">×</button>
        </div>
      `
      document.getElementById('qf-save').onclick = async () => {
        const amount = Number(document.getElementById('qf-amount').value)
        const category = document.getElementById('qf-cat').value
        const description = document.getElementById('qf-desc').value.trim()
        const res = await api.executeQuickAction({ type: 'addExpense', amount, category, description })
        state.aiResult = { message: res.message, error: res.ok ? null : res.message }
        renderAiResponse()
        if (res.ok) openQuickForm(null)
      }
    } else if (kind === 'habit') {
      els.quickFormDrawer.innerHTML = `
        <div class="form-row">
          <input id="qf-name" class="form-input" placeholder="Habit name (e.g. Daily Reading)..." />
          <select id="qf-freq" class="form-select" style="max-width:95px">
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
          <button id="qf-save" class="btn-primary-sm" type="button">Create</button>
          <button id="qf-cancel" class="btn-ghost-sm" type="button">×</button>
        </div>
      `
      document.getElementById('qf-save').onclick = async () => {
        const name = document.getElementById('qf-name').value.trim()
        const frequency = document.getElementById('qf-freq').value
        const res = await api.executeQuickAction({ type: 'createHabit', name, frequency })
        state.aiResult = { message: res.message, error: res.ok ? null : res.message }
        renderAiResponse()
        if (res.ok) openQuickForm(null)
      }
    }

    const cancelBtn = document.getElementById('qf-cancel')
    if (cancelBtn) cancelBtn.onclick = () => openQuickForm(null)
    const firstInput = els.quickFormDrawer.querySelector('input')
    if (firstInput) firstInput.focus()
  }

  // ── Tab Content Rendering ─────────────────────────────────────────────────
  function renderTabContent() {
    const snap = state.snapshot
    const settings = state.settings
    const tab = state.activeTab

    if (tab === 'settings') {
      if (!settings) return
      els.tabContent.innerHTML = `
        <div class="section-title">Behavior & Startup</div>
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
          <button id="set-center-btn" class="btn-ghost-sm" type="button">Center on Primary</button>
        </div>
        <div class="section-title">Global Shortcuts</div>
        <div class="setting-row">
          <span>Expand / Collapse</span>
          <input class="shortcut-input" data-sc="toggleExpand" value="${escapeHtml(settings.shortcuts.toggleExpand)}" />
        </div>
        <div class="setting-row">
          <span>Show / Hide Island</span>
          <input class="shortcut-input" data-sc="toggleVisible" value="${escapeHtml(settings.shortcuts.toggleVisible)}" />
        </div>
        <div class="setting-row">
          <span>Focus AI Input</span>
          <input class="shortcut-input" data-sc="focusAi" value="${escapeHtml(settings.shortcuts.focusAi)}" />
        </div>
        <div class="setting-row">
          <span>Quick Note</span>
          <input class="shortcut-input" data-sc="quickNote" value="${escapeHtml(settings.shortcuts.quickNote)}" />
        </div>
        <div class="setting-row">
          <span>Quick Task</span>
          <input class="shortcut-input" data-sc="quickTask" value="${escapeHtml(settings.shortcuts.quickTask)}" />
        </div>
      `

      document.getElementById('set-startup').onchange = (e) => api.updateSettings({ launchAtStartup: e.target.checked })
      document.getElementById('set-aot').onchange = (e) => api.updateSettings({ alwaysOnTop: e.target.checked })
      document.getElementById('set-snap').onchange = (e) => api.updateSettings({ snapToEdge: e.target.checked })
      document.getElementById('set-privacy').onchange = (e) => api.updateSettings({ hideSensitivePreviews: e.target.checked })
      document.getElementById('set-center-btn').onclick = () => api.centerPosition()

      els.tabContent.querySelectorAll('[data-sc]').forEach((inp) => {
        inp.addEventListener('change', (e) => {
          const key = inp.getAttribute('data-sc')
          api.updateSettings({ shortcuts: { [key]: e.target.value.trim() } })
        })
      })
      return
    }

    if (!snap || !snap.authenticated) {
      els.tabContent.innerHTML = `
        <div class="empty-state">
          <div style="font-weight:600;color:var(--text-primary);margin-bottom:6px;">Sign in to LifeFlow</div>
          <div>Open the main LifeFlow window to sign in. Your tasks, habits, notes, calendar, and AI assistant will appear here automatically.</div>
          <div style="margin-top:10px;">
            <button id="empty-open-app" class="btn-primary-sm" type="button">Open LifeFlow</button>
          </div>
        </div>
      `
      document.getElementById('empty-open-app')?.addEventListener('click', () => api.openMainApp('/app'))
      return
    }

    if (tab === 'today') {
      const ov = snap.overview
      const upcoming = snap.events.slice(0, 3)
      const notifs = snap.notifications.slice(0, 3)
      els.tabContent.innerHTML = `
        <div class="stat-grid">
          <div class="stat-card">
            <div class="stat-value">${ov.tasksRemaining}</div>
            <div class="stat-label">Tasks remaining${ov.overdueTasks ? ` (${ov.overdueTasks} overdue)` : ''}</div>
          </div>
          <div class="stat-card">
            <div class="stat-value">${ov.habitsCompleted}/${ov.habitsTotal}</div>
            <div class="stat-label">Habits completed today</div>
          </div>
        </div>
        <div class="section-title">Upcoming Schedule</div>
        <div class="list-card">
          ${
            upcoming.length
              ? upcoming
                  .map(
                    (ev) => `
            <div class="list-item" data-open-link="/app/calendar">
              <div class="list-item-main">
                <div class="item-title">${escapeHtml(ev.title)}</div>
                <div class="item-sub">${escapeHtml(ev.date)}${ev.startTime ? ` · ${escapeHtml(ev.startTime)}` : ' · All day'}</div>
              </div>
            </div>`,
                  )
                  .join('')
              : '<div class="empty-state">No upcoming events</div>'
          }
        </div>
        <div class="section-title">Recent Reminders & Updates</div>
        <div class="list-card">
          ${
            notifs.length
              ? notifs
                  .map(
                    (n) => `
            <div class="list-item" data-open-link="${escapeHtml(n.deepLink || '/app/notifications')}">
              <div class="list-item-main">
                <div class="item-title">${escapeHtml(n.title)}</div>
                <div class="item-sub">${escapeHtml(n.message)}</div>
              </div>
            </div>`,
                  )
                  .join('')
              : '<div class="empty-state">All caught up!</div>'
          }
        </div>
      `
    } else if (tab === 'tasks') {
      els.tabContent.innerHTML = snap.tasks.length
        ? `<div class="list-card">${snap.tasks
            .map(
              (t) => `
          <div class="list-item">
            <button class="check-btn ${t.completed ? 'done' : ''}" data-toggle-task="${escapeHtml(t._id)}" data-done="${t.completed ? '1' : '0'}" type="button">✓</button>
            <div class="list-item-main" data-open-link="/app/tasks">
              <div class="item-title">${escapeHtml(t.title)}</div>
              <div class="item-sub ${t.overdue ? 'overdue' : ''}">${t.overdue ? 'Overdue · ' : ''}${escapeHtml(t.dueDate || 'No due date')} · ${escapeHtml(t.priority)}</div>
            </div>
          </div>`,
            )
            .join('')}</div>`
        : '<div class="empty-state">No pending tasks 🎉</div>'

      els.tabContent.querySelectorAll('[data-toggle-task]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-toggle-task')
          const wasDone = btn.getAttribute('data-done') === '1'
          await api.executeQuickAction({ type: 'toggleTask', id, completed: !wasDone })
        })
      })
    } else if (tab === 'habits') {
      els.tabContent.innerHTML = snap.habits.length
        ? `<div class="list-card">${snap.habits
            .map(
              (h) => `
          <div class="list-item">
            <button class="check-btn ${h.completedToday ? 'done' : ''}" data-complete-habit="${escapeHtml(h._id)}" type="button">✓</button>
            <div class="list-item-main" data-open-link="/app/habits">
              <div class="item-title">${escapeHtml(h.icon)} ${escapeHtml(h.name)}</div>
              <div class="item-sub">${h.completedToday ? 'Completed today' : 'Pending'}${h.streak > 0 ? ` · ${h.streak}d streak` : ''}</div>
            </div>
          </div>`,
            )
            .join('')}</div>`
        : '<div class="empty-state">No active habits</div>'

      els.tabContent.querySelectorAll('[data-complete-habit]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const habitId = btn.getAttribute('data-complete-habit')
          await api.executeQuickAction({ type: 'completeHabit', habitId })
        })
      })
    } else if (tab === 'notes') {
      const q = state.noteSearchQuery.toLowerCase()
      const filtered = snap.notes.filter(
        (n) => !q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q),
      )
      els.tabContent.innerHTML = `
        <input id="note-search-input" class="form-input" placeholder="Search notes..." value="${escapeHtml(state.noteSearchQuery)}" />
        <div class="list-card">
          ${
            filtered.length
              ? filtered
                  .map(
                    (n) => `
            <div class="list-item" data-open-link="/app/notes">
              <div class="list-item-main">
                <div class="item-title">${n.pinned ? '📌 ' : ''}${escapeHtml(n.title)}</div>
                <div class="item-sub">${escapeHtml(n.content || 'Empty note')}</div>
              </div>
            </div>`,
                  )
                  .join('')
              : '<div class="empty-state">No matching notes</div>'
          }
        </div>
      `
      const searchEl = document.getElementById('note-search-input')
      searchEl?.addEventListener('input', (e) => {
        state.noteSearchQuery = e.target.value
        renderTabContent()
        const refocused = document.getElementById('note-search-input')
        if (refocused) {
          refocused.focus()
          refocused.setSelectionRange(refocused.value.length, refocused.value.length)
        }
      })
    } else if (tab === 'plan') {
      els.tabContent.innerHTML = `
        <div class="section-title">Calendar Events</div>
        <div class="list-card">
          ${
            snap.events.length
              ? snap.events
                  .slice(0, 6)
                  .map(
                    (ev) => `
            <div class="list-item" data-open-link="/app/calendar">
              <div class="list-item-main">
                <div class="item-title">${escapeHtml(ev.title)}</div>
                <div class="item-sub">${escapeHtml(ev.date)}${ev.startTime ? ` · ${escapeHtml(ev.startTime)}` : ''}</div>
              </div>
            </div>`,
                  )
                  .join('')
              : '<div class="empty-state">No upcoming events</div>'
          }
        </div>
        <div class="section-title">Active Projects</div>
        <div class="list-card">
          ${
            snap.projects.length
              ? snap.projects
                  .map(
                    (p) => `
            <div class="list-item" data-open-link="/app/projects">
              <div class="list-item-main">
                <div class="item-title">${escapeHtml(p.title)}</div>
                <div class="item-sub">${p.completedTaskCount}/${p.taskCount} tasks${p.dueDate ? ` · Due ${escapeHtml(p.dueDate)}` : ''}</div>
              </div>
            </div>`,
                  )
                  .join('')
              : '<div class="empty-state">No active projects</div>'
          }
        </div>
      `
    }

    els.tabContent.querySelectorAll('[data-open-link]').forEach((el) => {
      el.style.cursor = 'pointer'
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-open-link')
        if (target) void api.openMainApp(target)
      })
    })
  }

  // ── Event Bindings ────────────────────────────────────────────────────────
  els.compactAiBtn.addEventListener('click', () => {
    void api.setExpanded(true, 'ai')
    setTimeout(() => els.aiInput.focus(), 80)
  })
  els.compactMicBtn.addEventListener('click', async () => {
    await api.setExpanded(true, 'ai')
    setTimeout(() => void toggleVoiceRecording(), 100)
  })
  els.collapseBtn.addEventListener('click', () => void api.setExpanded(false))
  els.hideIslandBtn.addEventListener('click', () => void api.hideIsland())
  els.openMainBtn.addEventListener('click', () => void api.openMainApp('/app'))
  els.syncNowBtn.addEventListener('click', () => void api.syncNow())
  els.privacyToggleBtn.addEventListener('click', () => {
    const next = !(state.settings?.hideSensitivePreviews ?? false)
    void api.updateSettings({ hideSensitivePreviews: next })
  })

  els.aiSendBtn.addEventListener('click', () => void submitAiQuestion(els.aiInput.value))
  els.aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void submitAiQuestion(els.aiInput.value)
    }
  })
  els.voiceBtn.addEventListener('click', () => void toggleVoiceRecording())

  document.querySelectorAll('[data-quick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.getAttribute('data-quick')
      if (kind === 'summarize') void submitAiQuestion('Summarize my day', true)
      else if (kind === 'next') void submitAiQuestion('What should I work on next?')
    })
  })

  document.querySelectorAll('[data-open-form]').forEach((btn) => {
    btn.addEventListener('click', () => openQuickForm(btn.getAttribute('data-open-form')))
  })

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'))
      btn.classList.add('active')
      state.activeTab = btn.getAttribute('data-tab') || 'today'
      renderTabContent()
    })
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
    els.privacyToggleBtn.classList.toggle('active', Boolean(state.settings?.hideSensitivePreviews))
    renderCompactPill()
    if (state.expanded) {
      updateClock()
      renderTabContent()
    }
  })

  api.onModeChanged((payload) => {
    applyMode(Boolean(payload?.expanded))
    if (payload?.mode === 'ai') {
      setTimeout(() => els.aiInput.focus(), 60)
    } else if (payload?.mode === 'quick-note') {
      openQuickForm('note')
    } else if (payload?.mode === 'quick-task') {
      openQuickForm('task')
    }
  })

  api.onNotificationPush((payload) => {
    if (payload) showToast(payload)
  })

  api.onShortcutAction((payload) => {
    if (payload?.action === 'focus-ai') setTimeout(() => els.aiInput.focus(), 60)
    else if (payload?.action === 'quick-note') openQuickForm('note')
    else if (payload?.action === 'quick-task') openQuickForm('task')
  })

  // Initial load + 30s clock tick
  void api.getSnapshot().then((payload) => {
    if (!payload) return
    state.snapshot = payload.snapshot
    state.settings = payload.settings
    applyMode(Boolean(payload.expanded))
    renderCompactPill()
  })
  setInterval(updateClock, 30_000)
})()
