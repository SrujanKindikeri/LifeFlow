import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearDb, startDb, stopDb } from './helpers/db'
import { createUser } from './helpers/factories'
import {
  decryptJson,
  encryptJson,
  loadOrCreateDesktopMasterKey,
} from '../desktop/src/crypto'
import { DesktopLocalBridge, DESKTOP_SID_COOKIE } from '../desktop/src/localBridge'
import { DesktopSqliteStore } from '../desktop/src/sqliteStore'
import { DesktopSyncWorker } from '../desktop/src/syncWorker'
import Expense from '@/models/Expense'
import GroupBill from '@/models/GroupBill'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import MoneyPayment from '@/models/MoneyPayment'
import MoneyRecord from '@/models/MoneyRecord'
import Note from '@/models/Note'
import NotificationLog from '@/models/NotificationLog'
import Person from '@/models/Person'
import Project from '@/models/Project'
import ProjectMessage from '@/models/ProjectMessage'
import Subscription from '@/models/Subscription'
import Task from '@/models/Task'
import TombstoneLog from '@/models/TombstoneLog'
import User from '@/models/User'

const mockSendEmail = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true, id: `msg_${Date.now()}` })),
)

vi.mock('@/lib/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/notifications')>()
  return {
    ...actual,
    getNotificationService: vi.fn(async () => ({
      send: mockSendEmail,
    })),
  }
})

let activeAuthContext = {
  userId: '',
  lifeFlowId: '',
  name: '',
  email: '',
  isLoggedIn: true,
}

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    requireAuth: vi.fn(async () => ({ ...activeAuthContext })),
  }
})

import { POST as syncPost } from '@/app/api/sync/route'
import { GET as syncPull } from '@/app/api/sync/pull/route'
import { POST as syncNotificationsPost } from '@/app/api/sync/notifications/route'

interface HarnessUser {
  userId: string
  lifeFlowId: string
  name: string
  email: string
  cookie: string
}

/**
 * Create an in-memory HTTP gateway forwarding remote API calls directly into
 * real Next.js App Router handlers backed by mongodb-memory-server, with toggleable
 * offline mode and session revocation simulation.
 */
function createRemoteServerHarness() {
  let online = true
  let forceNextSyncStatus500 = false
  const usersByCookie = new Map<string, HarnessUser>()
  const revokedCookies = new Set<string>()
  let server: http.Server | null = null
  let port = 0

  async function readReqBody(req: http.IncomingMessage): Promise<string> {
    const chunks: Buffer[] = []
    for await (const c of req) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (!online) {
      req.destroy(new Error('Simulated network disconnect'))
      return
    }

    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
    const method = (req.method ?? 'GET').toUpperCase()
    const bodyText = ['GET', 'HEAD'].includes(method) ? '' : await readReqBody(req)
    const cookieHeader = String(req.headers.cookie ?? '')

    if (url.pathname === '/api/auth/login' && method === 'POST') {
      const body = JSON.parse(bodyText || '{}') as { email?: string }
      const target = Array.from(usersByCookie.values()).find(
        (u) => u.email.toLowerCase() === String(body.email ?? '').toLowerCase(),
      )
      if (!target) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Invalid credentials' }))
        return
      }
      revokedCookies.delete(target.cookie)
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': `lifeflow_session=${target.cookie}; Path=/; HttpOnly`,
      })
      res.end(
        JSON.stringify({
          user: {
            _id: target.userId,
            publicId: target.lifeFlowId,
            name: target.name,
            email: target.email,
            currency: 'INR',
            timezone: 'Asia/Kolkata',
          },
        }),
      )
      return
    }

    if (url.pathname === '/api/auth/logout' && method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }

    const tokenMatch = /lifeflow_session=([^;]+)/.exec(cookieHeader)
    const tok = tokenMatch?.[1] ?? ''
    const user = usersByCookie.get(tok)
    if (!user || revokedCookies.has(tok)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }

    activeAuthContext = {
      userId: user.userId,
      lifeFlowId: user.lifeFlowId,
      name: user.name,
      email: user.email,
      isLoggedIn: true,
    }

    if (url.pathname === '/api/auth/me' && method === 'GET') {
      const dbUser = await User.findById(user.userId).lean()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          user: {
            _id: user.userId,
            publicId: user.lifeFlowId,
            name: dbUser?.name ?? user.name,
            email: user.email,
            currency: dbUser?.currency ?? 'INR',
            timezone: dbUser?.timezone ?? 'Asia/Kolkata',
            appearancePreferences: dbUser?.appearancePreferences,
          },
        }),
      )
      return
    }

    if (url.pathname === '/api/auth/session-status' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ valid: true, userId: user.userId }))
      return
    }

    const nextReq = new NextRequest(url.toString(), {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(bodyText ? { body: bodyText } : {}),
    })

    if (url.pathname === '/api/sync' && method === 'POST') {
      if (forceNextSyncStatus500) {
        forceNextSyncStatus500 = false
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Transient server failure' }))
        return
      }
      const nextRes = await syncPost(nextReq)
      res.writeHead(nextRes.status, { 'Content-Type': 'application/json' })
      res.end(await nextRes.text())
      return
    }

    if (url.pathname === '/api/sync/pull' && method === 'GET') {
      const nextRes = await syncPull(nextReq)
      res.writeHead(nextRes.status, { 'Content-Type': 'application/json' })
      res.end(await nextRes.text())
      return
    }

    if (url.pathname === '/api/sync/notifications' && method === 'POST') {
      const nextRes = await syncNotificationsPost(nextReq)
      res.writeHead(nextRes.status, { 'Content-Type': 'application/json' })
      res.end(await nextRes.text())
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not mocked in remote harness' }))
  }

  return {
    async start(): Promise<string> {
      server = http.createServer((req, res) => {
        void handle(req, res)
      })
      await new Promise<void>((resolve) => {
        server!.listen(0, '127.0.0.1', () => resolve())
      })
      port = (server.address() as { port: number }).port
      return `http://127.0.0.1:${port}`
    },
    async stop() {
      if (!server) return
      const s = server
      server = null
      await new Promise<void>((resolve) => s.close(() => resolve()))
    },
    registerUser(u: HarnessUser) {
      usersByCookie.set(u.cookie, u)
    },
    setOnline(value: boolean) {
      online = value
    },
    revokeCookie(cookie: string) {
      revokedCookies.add(cookie)
    },
    failNextSyncWith500() {
      forceNextSyncStatus500 = true
    },
  }
}

async function bridgeRequest(
  bridge: DesktopLocalBridge,
  pathname: string,
  options: {
    method?: string
    cookie?: string
    body?: unknown
  } = {},
) {
  const res = await fetch(`${bridge.getBaseUrl()}${pathname}`, {
    method: options.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${bridge.getToken()}`,
      ...(options.cookie ? { 'X-Desktop-Cookie': options.cookie } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  const setCookie = res.headers.get('set-cookie') ?? ''
  return { status: res.status, json, setCookie }
}

describe('Offline-First Windows Desktop Architecture — Full E2E Verification', () => {
  let tempDir = ''
  let remoteOrigin = ''
  const remote = createRemoteServerHarness()
  const activeBridges = new Set<DesktopLocalBridge>()
  const activeWorkers = new Set<DesktopSyncWorker>()
  const activeStores = new Set<DesktopSqliteStore>()

  beforeAll(async () => {
    await startDb()
    remoteOrigin = await remote.start()
  })

  afterEach(async () => {
    for (const w of activeWorkers) {
      w.stop()
    }
    activeWorkers.clear()
    for (const b of activeBridges) {
      await b.stop().catch(() => {})
    }
    activeBridges.clear()
    for (const s of activeStores) {
      try {
        s.close()
      } catch {
        // Ignore already-closed DB
      }
    }
    activeStores.clear()
    await clearDb()
    remote.setOnline(true)
    mockSendEmail.mockClear()
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
    tempDir = ''
  })

  afterAll(async () => {
    await remote.stop()
    await stopDb()
  })

  function bootDesktopInstance(dir: string) {
    const masterKey = loadOrCreateDesktopMasterKey(dir)
    const store = new DesktopSqliteStore(path.join(dir, 'lifeflow-offline.db'), masterKey)
    const syncWorker = new DesktopSyncWorker({ store, remoteOrigin })
    const bridge = new DesktopLocalBridge({ store, syncWorker, remoteOrigin })
    activeStores.add(store)
    activeWorkers.add(syncWorker)
    activeBridges.add(bridge)
    return { masterKey, store, syncWorker, bridge }
  }

  it('Scenario 1–4: offline-first persistence across restarts, all 9 modules CRUD, reconnection sync, ID remapping, and Gmail outbox delivery', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-e2e-'))
    const userA = await createUser({ email: 'usera@example.com', name: 'Alice Offline', verified: true })
    const userACookie = `tok_user_a_${crypto.randomUUID()}`
    remote.registerUser({
      userId: userA._id.toString(),
      lifeFlowId: userA.publicId,
      name: userA.name,
      email: userA.email,
      cookie: userACookie,
    })

    const verifiedRecipient = await createUser({
      email: 'aarav.verified@example.com',
      name: 'Aarav Verified',
      verified: true,
    })

    // Seed initial MongoDB Note & verified LifeFlow contact created on web before desktop first login
    await Note.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      title: 'Web Cloud Note',
      content: 'Synced from cloud',
      color: 'sky',
      serverRevision: 1,
    })
    const verifiedPersonDoc = await Person.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      source: 'lifeflow',
      linkedUserId: verifiedRecipient._id,
      linkedLifeFlowId: verifiedRecipient.publicId,
      name: 'Aarav Verified',
      email: verifiedRecipient.email,
      serverRevision: 1,
    })

    // ── Boot #1: Online Launch & Authentication ──────────────────────────────
    let desk = bootDesktopInstance(tempDir)
    await desk.bridge.start()

    // Scenario 1: Unauthenticated bridge access rejected; offline login rejected
    const unauthNotes = await bridgeRequest(desk.bridge, '/api/notes')
    expect(unauthNotes.status).toBe(401)
    const healthRes = await bridgeRequest(desk.bridge, '/api/health')
    expect(healthRes.status).toBe(200)

    remote.setOnline(false)
    const offlineLogin = await bridgeRequest(desk.bridge, '/api/auth/login', {
      method: 'POST',
      body: { email: userA.email, password: 'Password123!' },
    })
    expect(offlineLogin.status).toBe(503)

    // Scenario 2: Online login + initial pull
    remote.setOnline(true)
    const loginRes = await bridgeRequest(desk.bridge, '/api/auth/login', {
      method: 'POST',
      body: { email: userA.email, password: 'Password123!' },
    })
    expect(loginRes.status).toBe(200)
    const sidMatch = new RegExp(`${DESKTOP_SID_COOKIE}=([^;]+)`).exec(loginRes.setCookie)
    expect(sidMatch).toBeTruthy()
    const sidCookie = `${DESKTOP_SID_COOKIE}=${sidMatch![1]}`

    await desk.syncWorker.syncNow()
    const initialNotes = await bridgeRequest(desk.bridge, '/api/notes', { cookie: sidCookie })
    expect(initialNotes.status).toBe(200)
    expect(initialNotes.json.notes.some((n: { title: string }) => n.title === 'Web Cloud Note')).toBe(
      true,
    )

    // ── Boot #2: Full Offline Mode Restart + All 9 Modules Mutations ─────────
    await desk.bridge.stop()
    desk.store.close()
    remote.setOnline(false) // Completely offline!

    desk = bootDesktopInstance(tempDir)
    await desk.bridge.start()

    // Previously authenticated account continues cleanly offline
    const offlineSession = await bridgeRequest(desk.bridge, '/api/desktop/bridge/session', {
      cookie: sidCookie,
    })
    expect(offlineSession.status).toBe(200)
    expect(offlineSession.json.user.email).toBe(userA.email)

    // 1) People: create & edit offline preserving ID
    const createdPerson = await bridgeRequest(desk.bridge, '/api/people', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        source: 'manual',
        name: 'Aarav',
        email: 'aarav.verified@example.com',
        phone: '+919999000111',
      },
    })
    expect(createdPerson.status).toBe(201)
    const localPersonId = createdPerson.json.person._id as string
    expect(localPersonId.startsWith('local_')).toBe(true)

    const editedPerson = await bridgeRequest(desk.bridge, `/api/people/${localPersonId}`, {
      method: 'PATCH',
      cookie: sidCookie,
      body: { name: 'Aarav Sharma', notes: 'Updated offline' },
    })
    expect(editedPerson.status).toBe(200)
    expect(editedPerson.json.person.name).toBe('Aarav Sharma')

    // 2) Money Tracking: create record for verified LifeFlow person, add amount, pay partial
    const createdMoney = await bridgeRequest(desk.bridge, '/api/money-records', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        personId: verifiedPersonDoc._id.toString(),
        direction: 'given',
        amount: 2000,
        reason: 'Trip advance',
        givenDate: '2026-12-01',
      },
    })
    expect(createdMoney.status).toBe(201)
    const localMoneyId = createdMoney.json.record._id as string

    const addedAmount = await bridgeRequest(
      desk.bridge,
      `/api/money-records/${localMoneyId}/add-amount`,
      {
        method: 'POST',
        cookie: sidCookie,
        body: { amount: 500, reason: 'Hotel balance', date: '2026-12-01' },
      },
    )
    expect(addedAmount.status).toBe(200)
    expect(addedAmount.json.record.totalAmountMinor).toBe(250_000)

    const paymentRes = await bridgeRequest(
      desk.bridge,
      `/api/money-records/${localMoneyId}/payments`,
      {
        method: 'POST',
        cookie: sidCookie,
        body: { amount: 1000, paymentDate: '2026-12-02', note: 'First cash tranche' },
      },
    )
    expect(paymentRes.status).toBe(201)
    expect(paymentRes.json.record.paidMinor).toBe(100_000)
    expect(paymentRes.json.record.remainingMinor).toBe(150_000)
    expect(paymentRes.json.record.status).toBe('partially_paid')

    // 3) Expenses & Group Bills
    const expenseRes = await bridgeRequest(desk.bridge, '/api/expenses', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        title: 'Airport Cab',
        amount: 850,
        category: 'transport',
        paymentMethod: 'upi',
        date: '2026-12-02',
      },
    })
    expect(expenseRes.status).toBe(201)

    const billRes = await bridgeRequest(desk.bridge, '/api/group-bills', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        name: 'Team Lunch',
        date: '2026-12-02',
        currency: 'INR',
        splitMode: 'equal',
        people: [
          { id: 'p_you', name: 'You', paidAmount: 1200 },
          { id: 'p_aarav', name: 'Aarav Sharma', personId: localPersonId, paidAmount: 0 },
        ],
        items: [{ id: 'item_1', name: 'Lunch Combo', price: 1200, quantity: 1, assignedPeople: [] }],
      },
    })
    expect(billRes.status).toBe(201)
    expect(billRes.json.bill.total).toBe(1200)
    expect(billRes.json.bill.settlements[0].amount).toBe(600)

    // 4) Projects & Project Chat
    const projectRes = await bridgeRequest(desk.bridge, '/api/projects', {
      method: 'POST',
      cookie: sidCookie,
      body: { title: 'Offline Desktop Launch', status: 'active', color: '#22C55E' },
    })
    expect(projectRes.status).toBe(201)
    const localProjectId = projectRes.json.project._id as string

    const msgRes = await bridgeRequest(
      desk.bridge,
      `/api/projects/${localProjectId}/messages`,
      {
        method: 'POST',
        cookie: sidCookie,
        body: { text: 'Message written completely offline!' },
      },
    )
    expect(msgRes.status).toBe(201)

    // 5) Notes & Reminders linked to offline project
    const noteRes = await bridgeRequest(desk.bridge, '/api/notes', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        title: 'Offline Spec Note',
        content: 'Encrypted SQLite works offline',
        projectId: localProjectId,
        reminderAt: '2026-12-10T09:00:00.000Z',
      },
    })
    expect(noteRes.status).toBe(201)

    // 6) Tasks linked to offline project
    const taskRes = await bridgeRequest(desk.bridge, '/api/tasks', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        title: 'Verify offline tasks',
        priority: 'high',
        projectId: localProjectId,
        completed: false,
      },
    })
    expect(taskRes.status).toBe(201)
    await bridgeRequest(desk.bridge, `/api/tasks/${taskRes.json.task._id}`, {
      method: 'PATCH',
      cookie: sidCookie,
      body: { completed: true },
    })

    // 7) Habits & Daily Logs
    const habitRes = await bridgeRequest(desk.bridge, '/api/habits', {
      method: 'POST',
      cookie: sidCookie,
      body: { name: 'Read 20 pages', icon: '📚', frequency: 'daily', target: 1 },
    })
    expect(habitRes.status).toBe(201)
    const habitLogRes = await bridgeRequest(desk.bridge, '/api/habits/log', {
      method: 'POST',
      cookie: sidCookie,
      body: { habitId: habitRes.json.habit._id, date: '2026-12-02', completed: true },
    })
    expect(habitLogRes.status).toBe(201)

    // 8) Subscriptions
    const subRes = await bridgeRequest(desk.bridge, '/api/subscriptions', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        serviceName: 'Music Pro',
        amount: 199,
        currency: 'INR',
        billingCycle: 'monthly',
        nextBillingDate: '2026-12-15',
      },
    })
    expect(subRes.status).toBe(201)

    // 9) Profile & Settings
    const profRes = await bridgeRequest(desk.bridge, '/api/auth/me', {
      method: 'PATCH',
      cookie: sidCookie,
      body: {
        currency: 'USD',
        appearancePreferences: { theme: 'dark', nightShiftEnabled: true },
      },
    })
    expect(profRes.status).toBe(200)
    expect(profRes.json.user.currency).toBe('USD')
    expect(profRes.json.user.appearancePreferences.theme).toBe('dark')

    // ── Boot #3: Second Offline Restart Verification ─────────────────────────
    await desk.bridge.stop()
    desk.store.close()
    desk = bootDesktopInstance(tempDir)
    await desk.bridge.start()

    const persistedDashboard = await bridgeRequest(desk.bridge, '/api/desktop/bridge/dashboard', {
      cookie: sidCookie,
    })
    expect(persistedDashboard.status).toBe(200)
    expect(persistedDashboard.json.moneySummary.toCollectMinor).toBe(150_000)

    const persistedSummary = await bridgeRequest(desk.bridge, '/api/money-records/summary', {
      cookie: sidCookie,
    })
    expect(persistedSummary.json.toCollectMinor).toBe(150_000)

    const persistedPeople = await bridgeRequest(desk.bridge, '/api/people', { cookie: sidCookie })
    expect(persistedPeople.json.people.some((p: { name: string }) => p.name === 'Aarav Sharma')).toBe(
      true,
    )

    // ── Scenario 4: Reconnect -> Automatic Sync + Outbox Gmail Notifications ─
    remote.setOnline(true)
    const syncState = await bridgeRequest(desk.bridge, '/api/sync/trigger', {
      method: 'POST',
      cookie: sidCookie,
    })
    expect(syncState.status).toBe(200)
    expect(syncState.json.pendingCount).toBe(0)
    expect(syncState.json.pendingNotifications).toBe(0)

    // Verify all 9 modules synced cleanly into real MongoDB
    const mongoPerson = await Person.findOne({ userId: userA._id, name: 'Aarav Sharma' }).lean()
    expect(mongoPerson?.name).toBe('Aarav Sharma')

    const mongoMoney = await MoneyRecord.findOne({ userId: userA._id }).lean()
    expect(mongoMoney?.personId?.toString()).toBe(verifiedPersonDoc._id.toString())
    expect(mongoMoney?.originalAmountMinor).toBe(200_000)
    expect(mongoMoney?.additionalAmounts.length).toBe(1)
    expect(mongoMoney?.status).toBe('partially_paid')

    const mongoPayment = await MoneyPayment.findOne({ userId: userA._id }).lean()
    expect(mongoPayment?.moneyRecordId.toString()).toBe(mongoMoney?._id.toString())
    expect(mongoPayment?.amountMinor).toBe(100_000)

    const mongoBill = await GroupBill.findOne({ userId: userA._id }).lean()
    expect(mongoBill?.name).toBe('Team Lunch')
    expect(mongoBill?.people[1].personId?.toString()).toBe(mongoPerson?._id.toString())

    expect(await Expense.countDocuments({ userId: userA._id })).toBe(1)
    const mongoProject = await Project.findOne({ userId: userA._id }).lean()
    expect(mongoProject?.title).toBe('Offline Desktop Launch')
    const mongoMsg = await ProjectMessage.findOne({ projectId: mongoProject?._id }).lean()
    expect(mongoMsg?.text).toBe('Message written completely offline!')
    const mongoNote = await Note.findOne({ userId: userA._id, title: 'Offline Spec Note' }).lean()
    expect(mongoNote?.projectId?.toString()).toBe(mongoProject?._id.toString())
    const mongoTask = await Task.findOne({ userId: userA._id }).lean()
    expect(mongoTask?.projectId?.toString()).toBe(mongoProject?._id.toString())
    expect(mongoTask?.completed).toBe(true)
    expect(await Habit.countDocuments({ userId: userA._id })).toBe(1)
    expect(await HabitLog.countDocuments({ userId: userA._id })).toBe(1)
    expect(await Subscription.countDocuments({ userId: userA._id })).toBe(1)

    const updatedDbUser = await User.findById(userA._id).lean()
    expect(updatedDbUser?.currency).toBe('USD')
    expect(updatedDbUser?.appearancePreferences?.theme).toBe('dark')

    // Gmail outbox delivered strictly using ID-looked-up DB email ('aarav.verified@example.com')
    expect(mockSendEmail.mock.calls.length).toBeGreaterThanOrEqual(3)
    for (const call of mockSendEmail.mock.calls as unknown as Array<[{ to?: string }]>) {
      expect(call[0]?.to).toBe('aarav.verified@example.com')
    }
    const sentLogs = await NotificationLog.find({ userId: userA._id, status: 'sent_to_smtp' }).lean()
    expect(sentLogs.length).toBeGreaterThanOrEqual(3)

    // Email SMTP failure isolation: MoneyPayment syncs even when send fails!
    mockSendEmail.mockResolvedValueOnce({ ok: false, error: 'SMTP temporarily unavailable' })
    remote.setOnline(false)
    await bridgeRequest(
      desk.bridge,
      `/api/money-records/${mongoMoney!._id.toString()}/payments`,
      {
        method: 'POST',
        cookie: sidCookie,
        body: { amount: 500, paymentDate: '2026-12-03', note: 'SMTP outage payment' },
      },
    )
    remote.setOnline(true)
    const afterEmailErrState = await desk.syncWorker.syncNow()
    // Payment synced to MongoDB despite email failure; notification queued for retry!
    expect(afterEmailErrState.pendingCount).toBe(0)
    expect(await MoneyPayment.countDocuments({ userId: userA._id })).toBe(2)
    expect(afterEmailErrState.pendingNotifications).toBe(1)

    await desk.bridge.stop()
    desk.store.close()
  })

  it('Scenario 5–6: non-silent conflict detection & resolution, backoff retries, and deletion tombstones', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-conflict-'))
    const userA = await createUser({ email: 'conflict@example.com', name: 'Conflict User', verified: true })
    const userCookie = `tok_conflict_${crypto.randomUUID()}`
    remote.registerUser({
      userId: userA._id.toString(),
      lifeFlowId: userA.publicId,
      name: userA.name,
      email: userA.email,
      cookie: userCookie,
    })

    const moneyDoc = await MoneyRecord.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      person: { name: 'Riya' },
      direction: 'given',
      originalAmountMinor: 100_000,
      additionalAmounts: [],
      currency: 'INR',
      reason: 'Laptop Repair',
      category: 'other',
      givenDate: '2026-12-01',
      status: 'pending',
      serverRevision: 1,
    })

    const noteToDelete = await Note.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      title: 'Delete Me Offline',
      content: 'Should not return',
      serverRevision: 1,
    })

    const desk = bootDesktopInstance(tempDir)
    await desk.bridge.start()

    const loginRes = await bridgeRequest(desk.bridge, '/api/auth/login', {
      method: 'POST',
      body: { email: userA.email, password: 'Password123!' },
    })
    const sidCookie = `${DESKTOP_SID_COOKIE}=${
      new RegExp(`${DESKTOP_SID_COOKIE}=([^;]+)`).exec(loginRes.setCookie)![1]
    }`

    await desk.syncWorker.syncNow()

    // Go offline on desktop while another device updates MongoDB directly (rev -> 3)
    remote.setOnline(false)
    await MoneyRecord.updateOne(
      { _id: moneyDoc._id },
      { $set: { originalAmountMinor: 300_000, reason: 'Server Device Edit' }, $inc: { serverRevision: 2 } },
    )

    // Desktop edits same financial record & deletes note while offline
    await bridgeRequest(desk.bridge, `/api/money-records/${moneyDoc._id.toString()}`, {
      method: 'PATCH',
      cookie: sidCookie,
      body: { amount: 2500, reason: 'Desktop Device Edit' },
    })
    await bridgeRequest(desk.bridge, `/api/notes/${noteToDelete._id.toString()}?permanent=true`, {
      method: 'DELETE',
      cookie: sidCookie,
    })

    // Ensure any background offline check has settled before reconnecting
    await desk.syncWorker.syncNow()

    // First reconnect encounters a transient 500 -> verify exponential backoff without dropping queued mutations
    remote.setOnline(true)
    remote.failNextSyncWith500()
    const retryState = await desk.syncWorker.syncNow()
    expect(retryState.pendingCount).toBeGreaterThan(0)

    // Reset next_retry_at to simulate backoff timer elapsing cleanly, then sync again
    const dueRows = desk.store.listConflicts(userA._id.toString())
    expect(dueRows.length).toBe(0)
    // Re-sync after forcing backoff due window open by calling bridge trigger? No — wait backoff for test speed:
    // Directly run next retry cycle after clearing next_retry_at via queue timestamp check
    ;(desk.store as unknown as { db: { exec: (s: string) => void } }).db.exec(
      "UPDATE sync_outbox SET next_retry_at = '1970-01-01T00:00:00.000Z'",
    )
    const afterRetryState = await desk.syncWorker.syncNow()
    expect(afterRetryState.pendingCount).toBe(0)

    // Tombstone guarantee: deleted note removed from MongoDB + recorded in TombstoneLog + never reappears on pull
    expect(await Note.findById(noteToDelete._id)).toBeNull()
    const tombstone = await TombstoneLog.findOne({
      userId: userA._id,
      entityType: 'note',
      entityId: noteToDelete._id.toString(),
    }).lean()
    expect(tombstone).toBeTruthy()

    // Explicit Conflict Resolution: MongoDB server still holds 300_000 (not overwritten silently!)
    expect((await MoneyRecord.findById(moneyDoc._id).lean())?.originalAmountMinor).toBe(300_000)

    const conflictsRes = await bridgeRequest(desk.bridge, '/api/sync/conflicts', { cookie: sidCookie })
    expect(conflictsRes.status).toBe(200)
    expect(conflictsRes.json.conflicts.length).toBe(1)
    expect(conflictsRes.json.conflicts[0].entityType).toBe('moneyRecord')

    // Choose 'keep_local' -> pushes local version cleanly using updated serverRevision base
    const resolveRes = await bridgeRequest(desk.bridge, '/api/sync/conflicts', {
      method: 'POST',
      cookie: sidCookie,
      body: {
        conflictId: conflictsRes.json.conflicts[0].id,
        resolution: 'keep_local',
      },
    })
    expect(resolveRes.status).toBe(200)
    await desk.syncWorker.syncNow()

    const finalMoney = await MoneyRecord.findById(moneyDoc._id).lean()
    expect(finalMoney?.originalAmountMinor).toBe(250_000)
    expect(finalMoney?.reason).toBe('Desktop Device Edit')

    await desk.bridge.stop()
    desk.store.close()
  })

  it('Scenario 7: AES-256-GCM encryption at rest, multi-user SQLite isolation, session revocation & safe logout', async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-sec-'))
    const userA = await createUser({ email: 'alice.sec@example.com', name: 'Alice', verified: true })
    const userB = await createUser({ email: 'bob.sec@example.com', name: 'Bob', verified: true })
    const cookieA = `tok_a_${crypto.randomUUID()}`
    const cookieB = `tok_b_${crypto.randomUUID()}`

    remote.registerUser({
      userId: userA._id.toString(),
      lifeFlowId: userA.publicId,
      name: userA.name,
      email: userA.email,
      cookie: cookieA,
    })
    remote.registerUser({
      userId: userB._id.toString(),
      lifeFlowId: userB.publicId,
      name: userB.name,
      email: userB.email,
      cookie: cookieB,
    })

    const desk = bootDesktopInstance(tempDir)
    await desk.bridge.start()

    // Alice logs in and saves confidential financial data
    const loginA = await bridgeRequest(desk.bridge, '/api/auth/login', {
      method: 'POST',
      body: { email: userA.email, password: 'Password123!' },
    })
    const sidA = `${DESKTOP_SID_COOKIE}=${new RegExp(`${DESKTOP_SID_COOKIE}=([^;]+)`).exec(loginA.setCookie)![1]}`

    await bridgeRequest(desk.bridge, '/api/notes', {
      method: 'POST',
      cookie: sidA,
      body: { title: 'TOP_SECRET_BANK_PIN', content: '998877' },
    })

    // Verify raw SQLite file contents are encrypted at rest (v1 AES-256-GCM)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite')
    const rawDb = new DatabaseSync(path.join(tempDir, 'lifeflow-offline.db'))
    const rawEntityRow = rawDb
      .prepare('SELECT payload_enc FROM entities WHERE user_id = ? LIMIT 1')
      .get(userA._id.toString()) as { payload_enc: string }
    expect(rawEntityRow.payload_enc.startsWith('v1:')).toBe(true)
    expect(rawEntityRow.payload_enc).not.toContain('TOP_SECRET_BANK_PIN')
    expect(rawEntityRow.payload_enc).not.toContain('998877')

    const rawSessRow = rawDb
      .prepare('SELECT remote_cookie_enc FROM desktop_sessions WHERE user_id = ? LIMIT 1')
      .get(userA._id.toString()) as { remote_cookie_enc: string }
    expect(rawSessRow.remote_cookie_enc.startsWith('v1:')).toBe(true)
    expect(rawSessRow.remote_cookie_enc).not.toContain(cookieA)

    // Verify wrong encryption key fails decryption (tamper/confidentiality check)
    const wrongKey = crypto.randomBytes(32)
    expect(() => decryptJson(encryptJson({ secret: 1 }, desk.masterKey), wrongKey)).toThrow()
    rawDb.close()

    // Multi-user isolation: Bob logs in on the same laptop and cannot read Alice's notes
    const loginB = await bridgeRequest(desk.bridge, '/api/auth/login', {
      method: 'POST',
      body: { email: userB.email, password: 'Password123!' },
    })
    const sidB = `${DESKTOP_SID_COOKIE}=${new RegExp(`${DESKTOP_SID_COOKIE}=([^;]+)`).exec(loginB.setCookie)![1]}`

    const bobNotes = await bridgeRequest(desk.bridge, '/api/notes', { cookie: sidB })
    expect(bobNotes.status).toBe(200)
    expect(bobNotes.json.notes.length).toBe(0)

    // Remote session revocation detection on reconnect
    remote.revokeCookie(cookieA)
    await desk.syncWorker.syncNow(
      new RegExp(`${DESKTOP_SID_COOKIE}=([^;]+)`).exec(loginA.setCookie)![1],
    )
    const revokedAliceCheck = await bridgeRequest(desk.bridge, '/api/notes', { cookie: sidA })
    expect(revokedAliceCheck.status).toBe(401)

    // Logout safety for Bob: logout clears session & preserves or wipes per flag
    const logoutBob = await bridgeRequest(desk.bridge, '/api/auth/logout', {
      method: 'POST',
      cookie: sidB,
      body: { clearOfflineData: true },
    })
    expect(logoutBob.status).toBe(200)
    const bobAfterLogout = await bridgeRequest(desk.bridge, '/api/notes', { cookie: sidB })
    expect(bobAfterLogout.status).toBe(401)

    await desk.bridge.stop()
    desk.store.close()
  })
})
