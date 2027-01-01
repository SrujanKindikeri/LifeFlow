/**
 * tests/audit-regressions.test.ts
 *
 * Regression tests for defects discovered and fixed during the LifeFlow
 * Final End-to-End Verification & Production Readiness Audit.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import mongoose from 'mongoose'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import Project from '@/models/Project'
import Task from '@/models/Task'
import Note from '@/models/Note'
import Draft from '@/models/Draft'
import Expense from '@/models/Expense'
import SupportTicket from '@/models/SupportTicket'
import UserSession from '@/models/UserSession'

// ── Shared controllable auth mocks ────────────────────────────────────────────

const {
  mockGetSession,
  mockRequireAuth,
  mockRequireAdmin,
  mockRequireRole,
  mockRequirePermission,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireAdmin: vi.fn(),
  mockRequireRole: vi.fn(),
  mockRequirePermission: vi.fn(),
}))

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    getSession: mockGetSession,
    requireAuth: mockRequireAuth,
  }
})

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: mockRequireAdmin,
    requireRole: mockRequireRole,
    requirePermission: mockRequirePermission,
  }
})

// Route handlers imported after vi.mock registrations
import { GET as meGET, PATCH as mePATCH } from '@/app/api/auth/me/route'
import {
  GET as adminTicketGET,
  PATCH as adminTicketPATCH,
} from '@/app/api/admin/support/tickets/[id]/route'
import { POST as tasksPOST } from '@/app/api/tasks/route'
import { PATCH as taskPATCH, DELETE as taskDELETE } from '@/app/api/tasks/[id]/route'
import { GET as notesGET, POST as notesPOST } from '@/app/api/notes/route'
import {
  GET as noteGET,
  PATCH as notePATCH,
  DELETE as noteDELETE,
} from '@/app/api/notes/[id]/route'
import { GET as draftsGET } from '@/app/api/drafts/route'
import { GET as expensesGET } from '@/app/api/expenses/route'
import { GET as adminSessionsGET } from '@/app/api/admin/sessions/route'
import { POST as syncPOST } from '@/app/api/sync/route'
import { GET as syncPullGET } from '@/app/api/sync/pull/route'
import { POST as moduleHeartbeatPOST } from '@/app/api/module-heartbeat/route'
import crypto from 'crypto'

// ── Lifecycle ─────────────────────────────────────────────────────────────────

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

afterEach(async () => {
  await clearDb()
  vi.clearAllMocks()
})

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

// ── 1. /api/auth/me expiry + unverified + notification preference schema ──────

describe('Regression 1 — /api/auth/me session enforcement & Zod notification schema', () => {
  it('rejects unverified, idle-expired, and absolutely-expired sessions on GET /api/auth/me', async () => {
    const user = await createUser({ email: 'me-test@example.com' })
    const now = Date.now()

    // Unverified session -> 401
    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: user._id.toString(),
      emailVerified: false,
      loginAt: now,
      lastActiveAt: now,
      destroy: vi.fn(),
    })
    const unverifiedRes = await meGET()
    expect(unverifiedRes.status).toBe(401)

    // Idle-expired session (> 60 min default) -> 401
    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: user._id.toString(),
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now - 61 * 60 * 1000,
      destroy: vi.fn(),
    })
    const idleRes = await meGET()
    expect(idleRes.status).toBe(401)

    // Absolutely-expired session (> 24 hours) -> 401
    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: user._id.toString(),
      emailVerified: true,
      loginAt: now - 25 * 60 * 60 * 1000,
      lastActiveAt: now,
      destroy: vi.fn(),
    })
    const absRes = await meGET()
    expect(absRes.status).toBe(401)

    // Valid active session -> 200
    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: user._id.toString(),
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now,
    })
    const okRes = await meGET()
    expect(okRes.status).toBe(200)
  })

  it('rejects unknown or non-boolean fields in PATCH /api/auth/me updateNotifications', async () => {
    const user = await createUser({ email: 'me-prefs@example.com' })
    mockRequireAuth.mockResolvedValue({ userId: user._id.toString(), role: 'user' })

    // Malicious / unknown key in notificationPreferences
    const badKeyRes = await mePATCH(
      jsonReq('http://localhost/api/auth/me', 'PATCH', {
        action: 'updateNotifications',
        notificationPreferences: { $where: true },
      })
    )
    expect(badKeyRes.status).toBe(400)

    // Non-boolean value in emailNotifications
    const badTypeRes = await mePATCH(
      jsonReq('http://localhost/api/auth/me', 'PATCH', {
        action: 'updateNotifications',
        emailNotifications: { taskDue: 'always' },
      })
    )
    expect(badTypeRes.status).toBe(400)

    // Valid update succeeds and persists dot-notation values
    const okRes = await mePATCH(
      jsonReq('http://localhost/api/auth/me', 'PATCH', {
        action: 'updateNotifications',
        notificationPreferences: { taskReminders: false },
        emailNotifications: { enabled: false },
      })
    )
    expect(okRes.status).toBe(200)
    const refreshed = await User.findById(user._id).lean()
    expect(refreshed?.notificationPreferences?.taskReminders).toBe(false)
    expect(refreshed?.emailNotifications?.enabled).toBe(false)
  })
})

// ── 2. Admin support ticket RBAC + ObjectId validation ────────────────────────

describe('Regression 2 — /api/admin/support/tickets/[id] RBAC and ObjectId checks', () => {
  it('blocks auditor role on PATCH with 403 and returns 404 on malformed ticket ID', async () => {
    const user = await createUser({ email: 'ticket-owner@example.com' })
    const ticket = await SupportTicket.create({
      ticketNumber: 'TKT-2026-0001',
      userId: user._id,
      lifeFlowId: user.publicId,
      userEmail: user.email,
      userName: user.name,
      subject: 'Sync issue',
      description: 'Offline sync is failing on reconnect.',
      category: 'offline_sync',
      priority: 'normal',
      status: 'open',
      messagesCount: 1,
      lastMessageAt: new Date(),
    })

    // Invalid ID on GET -> 404
    mockRequirePermission.mockResolvedValueOnce({ adminId: new mongoose.Types.ObjectId().toString(), role: 'auditor' })
    const badGet = await adminTicketGET(
      jsonReq('http://localhost/api/admin/support/tickets/not-valid-id', 'GET'),
      { params: Promise.resolve({ id: 'not-valid-id' }) }
    )
    expect(badGet.status).toBe(404)

    // Auditor on PATCH -> 403 via requirePermission('support', 'edit')
    mockRequirePermission.mockRejectedValueOnce(new Error('AdminForbidden'))
    const forbiddenPatch = await adminTicketPATCH(
      jsonReq(`http://localhost/api/admin/support/tickets/${ticket._id}`, 'PATCH', { status: 'closed' }),
      { params: Promise.resolve({ id: ticket._id.toString() }) }
    )
    expect(forbiddenPatch.status).toBe(403)
    expect(mockRequirePermission).toHaveBeenCalledWith('support', 'edit')

    // Invalid ID on PATCH -> 404 even with support role
    mockRequirePermission.mockResolvedValueOnce({ adminId: new mongoose.Types.ObjectId().toString(), role: 'support' })
    const badPatch = await adminTicketPATCH(
      jsonReq('http://localhost/api/admin/support/tickets/invalid-id', 'PATCH', { status: 'waiting_for_user' }),
      { params: Promise.resolve({ id: 'invalid-id' }) }
    )
    expect(badPatch.status).toBe(404)

    // Support role updating status -> 200
    const adminId = new mongoose.Types.ObjectId().toString()
    mockRequirePermission.mockResolvedValueOnce({ adminId, role: 'support', name: 'Support Agent' })
    const okPatch = await adminTicketPATCH(
      jsonReq(`http://localhost/api/admin/support/tickets/${ticket._id}`, 'PATCH', { status: 'waiting_for_user' }),
      { params: Promise.resolve({ id: ticket._id.toString() }) }
    )
    expect(okPatch.status).toBe(200)
    const updated = await SupportTicket.findById(ticket._id).lean()
    expect(updated?.status).toBe('waiting_for_user')
  })
})

// ── 3 & 4. Tasks & Notes project ownership, filtering & [id] validation ──────

describe('Regression 3 — /api/tasks and /api/notes project ownership and validation', () => {
  it('enforces projectId ObjectId check, cross-user ownership, and taskPatchSchema validation', async () => {
    const owner = await createUser({ email: 'owner@example.com' })
    const other = await createUser({ email: 'other@example.com' })
    const ownerProject = await Project.create({ userId: owner._id, title: 'Owner Project', lifeFlowId: owner.publicId })
    const otherProject = await Project.create({ userId: other._id, title: 'Other Project', lifeFlowId: other.publicId })

    mockRequireAuth.mockResolvedValue({ userId: owner._id.toString(), lifeFlowId: owner.publicId, role: 'user' })

    // POST task with malformed projectId -> 400
    const badProjTask = await tasksPOST(
      jsonReq('http://localhost/api/tasks', 'POST', { title: 'Task 1', projectId: 'bad-id' })
    )
    expect(badProjTask.status).toBe(400)

    // POST task with other user's projectId -> 404
    const crossProjTask = await tasksPOST(
      jsonReq('http://localhost/api/tasks', 'POST', { title: 'Task 1', projectId: otherProject._id.toString() })
    )
    expect(crossProjTask.status).toBe(404)

    // POST task with own projectId -> 201
    const okTaskRes = await tasksPOST(
      jsonReq('http://localhost/api/tasks', 'POST', { title: 'Owned Task', projectId: ownerProject._id.toString() })
    )
    expect(okTaskRes.status).toBe(201)
    const createdTask = await okTaskRes.json()
    const taskId = createdTask.task._id as string

    // PATCH malformed task id -> 404
    const badIdPatch = await taskPATCH(
      jsonReq('http://localhost/api/tasks/not-an-id', 'PATCH', { title: 'X' }),
      { params: Promise.resolve({ id: 'not-an-id' }) }
    )
    expect(badIdPatch.status).toBe(404)

    // PATCH invalid field -> 400
    const invalidFieldPatch = await taskPATCH(
      jsonReq(`http://localhost/api/tasks/${taskId}`, 'PATCH', { title: '', priority: 'urgent' }),
      { params: Promise.resolve({ id: taskId }) }
    )
    expect(invalidFieldPatch.status).toBe(400)

    // PATCH reassigning task to other user's project -> 404
    const crossPatch = await taskPATCH(
      jsonReq(`http://localhost/api/tasks/${taskId}`, 'PATCH', { projectId: otherProject._id.toString() }),
      { params: Promise.resolve({ id: taskId }) }
    )
    expect(crossPatch.status).toBe(404)

    // DELETE malformed task id -> 404
    const badDel = await taskDELETE(
      jsonReq('http://localhost/api/tasks/bad', 'DELETE'),
      { params: Promise.resolve({ id: 'bad' }) }
    )
    expect(badDel.status).toBe(404)
  })

  it('enforces projectId filtering, ownership, and [id] checks on /api/notes', async () => {
    const owner = await createUser({ email: 'notes-owner@example.com' })
    const other = await createUser({ email: 'notes-other@example.com' })
    const projA = await Project.create({ userId: owner._id, title: 'Proj A', lifeFlowId: owner.publicId })
    const projOther = await Project.create({ userId: other._id, title: 'Proj Other', lifeFlowId: other.publicId })

    mockRequireAuth.mockResolvedValue({ userId: owner._id.toString(), lifeFlowId: owner.publicId, role: 'user' })

    // Create two notes: one linked to projA, one unlinked
    const linkedRes = await notesPOST(
      jsonReq('http://localhost/api/notes', 'POST', {
        title: 'Linked Note',
        content: 'Body',
        projectId: projA._id.toString(),
      })
    )
    expect(linkedRes.status).toBe(201)
    const linkedBody = await linkedRes.json()

    const unlinkedRes = await notesPOST(
      jsonReq('http://localhost/api/notes', 'POST', { title: 'Loose Note', content: 'Body' })
    )
    expect(unlinkedRes.status).toBe(201)

    // Cross-user projectId -> 404
    const crossNote = await notesPOST(
      jsonReq('http://localhost/api/notes', 'POST', {
        title: 'Hijack',
        content: 'Body',
        projectId: projOther._id.toString(),
      })
    )
    expect(crossNote.status).toBe(404)

    // GET /api/notes?projectId=bad -> 400
    const badFilter = await notesGET(jsonReq('http://localhost/api/notes?projectId=nope', 'GET'))
    expect(badFilter.status).toBe(400)

    // GET /api/notes?projectId=projA -> returns only the linked note
    const filteredRes = await notesGET(jsonReq(`http://localhost/api/notes?projectId=${projA._id}`, 'GET'))
    expect(filteredRes.status).toBe(200)
    const filteredData = await filteredRes.json()
    expect(filteredData.notes).toHaveLength(1)
    expect(filteredData.notes[0].title).toBe('Linked Note')

    // [id] malformed checks on GET/PATCH/DELETE -> 404
    expect((await noteGET(jsonReq('http://localhost/api/notes/bad', 'GET'), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(404)
    expect((await notePATCH(jsonReq('http://localhost/api/notes/bad', 'PATCH', { title: 'x' }), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(404)
    expect((await noteDELETE(jsonReq('http://localhost/api/notes/bad', 'DELETE'), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(404)

    // PATCH cross-user projectId -> 404
    const crossPatch = await notePATCH(
      jsonReq(`http://localhost/api/notes/${linkedBody.note._id}`, 'PATCH', { projectId: projOther._id.toString() }),
      { params: Promise.resolve({ id: linkedBody.note._id }) }
    )
    expect(crossPatch.status).toBe(404)
  })
})

// ── 5. Regex escaping & NaN pagination guards on /api/drafts and /api/expenses ─

describe('Regression 4 — Regex escaping and NaN query guards on drafts & expenses', () => {
  it('safely handles regex metacharacters and non-numeric limit/page without 500 errors', async () => {
    const user = await createUser({ email: 'regex-user@example.com' })
    mockRequireAuth.mockResolvedValue({ userId: user._id.toString(), role: 'user' })

    await Draft.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      type: 'note',
      title: 'Literal [tag] draft',
      data: { title: 'Literal [tag] draft', content: 'test' },
    })
    await Expense.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      amount: 42,
      category: 'food',
      date: '2026-04-10',
      source: 'personal',
    })

    const draftsRes = await draftsGET(
      jsonReq('http://localhost/api/drafts?q=%5Btag%5D&limit=abc&page=xyz', 'GET')
    )
    expect(draftsRes.status).toBe(200)
    const draftsBody = await draftsRes.json()
    expect(draftsBody.drafts).toHaveLength(1)

    const expensesRes = await expensesGET(
      jsonReq('http://localhost/api/expenses?month=%5Bbad&limit=notanumber', 'GET')
    )
    expect(expensesRes.status).toBe(200)
    const expensesBody = await expensesRes.json()
    expect(Array.isArray(expensesBody.expenses)).toBe(true)
  })
})

// ── 6. /api/admin/sessions DB-level status filtering + accurate pagination ────

describe('Regression 5 — /api/admin/sessions filters status in MongoDB before pagination', () => {
  it('computes accurate total and page slices for status=active', async () => {
    const user = await createUser({ email: 'sessions-user@example.com' })
    mockRequireAdmin.mockResolvedValue({ adminId: new mongoose.Types.ObjectId().toString(), role: 'admin' })

    const now = Date.now()
    // 2 active sessions (within 3 mins), 1 idle (10 mins ago), 1 expired (>30 mins ago)
    await UserSession.create([
      { sessionId: 's-act-1', userId: user._id, publicId: user.publicId, status: 'active', sessionStartedAt: new Date(now), lastSeenAt: new Date(now - 60_000) },
      { sessionId: 's-act-2', userId: user._id, publicId: user.publicId, status: 'active', sessionStartedAt: new Date(now), lastSeenAt: new Date(now - 120_000) },
      { sessionId: 's-idle-1', userId: user._id, publicId: user.publicId, status: 'active', sessionStartedAt: new Date(now), lastSeenAt: new Date(now - 10 * 60_000) },
      { sessionId: 's-exp-1', userId: user._id, publicId: user.publicId, status: 'active', sessionStartedAt: new Date(now), lastSeenAt: new Date(now - 45 * 60_000) },
    ])

    const page1Res = await adminSessionsGET(
      jsonReq('http://localhost/api/admin/sessions?status=active&limit=1&page=1', 'GET')
    )
    expect(page1Res.status).toBe(200)
    const page1 = await page1Res.json()
    expect(page1.total).toBe(2)
    expect(page1.items).toHaveLength(1)
    expect(page1.hasMore).toBe(true)

    const page2Res = await adminSessionsGET(
      jsonReq('http://localhost/api/admin/sessions?status=active&limit=1&page=2', 'GET')
    )
    expect(page2Res.status).toBe(200)
    const page2 = await page2Res.json()
    expect(page2.total).toBe(2)
    expect(page2.items).toHaveLength(1)
    expect(page2.hasMore).toBe(false)
    expect(page2.items[0].sessionId).not.toBe(page1.items[0].sessionId)
  })
})

// ── 7. /api/sync & /api/sync/pull validation + projectId/reminder serialization ─

describe('Regression 6 — /api/sync & /api/sync/pull guards and full field serialization', () => {
  it('handles local_* IDs cleanly on update/delete and serializes note reminders and projectId', async () => {
    const owner = await createUser({ email: 'sync-reg@example.com' })
    const other = await createUser({ email: 'sync-other@example.com' })
    const proj = await Project.create({ userId: owner._id, title: 'Sync Project', lifeFlowId: owner.publicId })
    const otherProj = await Project.create({ userId: other._id, title: 'Foreign Project', lifeFlowId: other.publicId })

    mockRequireAuth.mockResolvedValue({ userId: owner._id.toString(), lifeFlowId: owner.publicId, role: 'user' })

    const m1 = crypto.randomUUID()
    const m2 = crypto.randomUUID()
    const m3 = crypto.randomUUID()
    const m4 = crypto.randomUUID()

    const reminderIso = '2026-12-25T10:00:00.000Z'
    const existingTask = await Task.create({
      userId: owner._id,
      lifeFlowId: owner.publicId,
      title: 'Before sync',
      priority: 'medium',
      recurring: 'none',
    })
    await Note.create({
      userId: owner._id,
      lifeFlowId: owner.publicId,
      title: 'Reminder Note',
      content: 'Remember this',
      projectId: proj._id,
      reminderAt: new Date(reminderIso),
      reminderSent: false,
    })

    const syncRes = await syncPOST(
      jsonReq('http://localhost/api/sync', 'POST', {
        mutations: [
          {
            mutationId: m1,
            entityType: 'note',
            entityId: 'local_unresolved_1',
            op: 'update',
            payload: { title: 'Orphan update' },
          },
          {
            mutationId: m2,
            entityType: 'note',
            entityId: 'local_unresolved_2',
            op: 'delete',
            payload: {},
          },
          {
            mutationId: m3,
            entityType: 'task',
            entityId: existingTask._id.toString(),
            op: 'update',
            payload: { projectId: proj._id.toString(), title: 'Linked via sync' },
          },
          {
            mutationId: m4,
            entityType: 'task',
            entityId: existingTask._id.toString(),
            op: 'update',
            payload: { projectId: otherProj._id.toString() },
          },
        ],
      })
    )
    expect(syncRes.status).toBe(200)
    const syncBody = await syncRes.json()
    expect(syncBody.results).toEqual([
      expect.objectContaining({ mutationId: m1, status: 'rejected' }),
      expect.objectContaining({ mutationId: m2, status: 'accepted' }),
      expect.objectContaining({ mutationId: m3, status: 'accepted' }),
      expect.objectContaining({ mutationId: m4, status: 'rejected' }),
    ])

    // Invalid since -> 400
    const badPull = await syncPullGET(
      jsonReq('http://localhost/api/sync/pull?entityType=note&since=not-a-date', 'GET')
    )
    expect(badPull.status).toBe(400)

    // Pull note -> includes projectId, reminderAt, reminderSent
    const notePull = await syncPullGET(
      jsonReq('http://localhost/api/sync/pull?entityType=note', 'GET')
    )
    expect(notePull.status).toBe(200)
    const notePullBody = await notePull.json()
    expect(notePullBody.records[0].projectId).toBe(proj._id.toString())
    expect(notePullBody.records[0].reminderAt).toBe(reminderIso)
    expect(notePullBody.records[0].reminderSent).toBe(false)

    // Pull task -> includes projectId
    const taskPull = await syncPullGET(
      jsonReq('http://localhost/api/sync/pull?entityType=task', 'GET')
    )
    expect(taskPull.status).toBe(200)
    const taskPullBody = await taskPull.json()
    expect(taskPullBody.records[0].projectId).toBe(proj._id.toString())
  })
})

// ── 8. /api/module-heartbeat returns 410 when UserSession is revoked ──────────

describe('Regression 7 — /api/module-heartbeat revoked session 410 propagation', () => {
  it('returns 410 when the session is marked revoked', async () => {
    const user = await createUser({ email: 'hb-user@example.com' })
    mockRequireAuth.mockResolvedValue({ userId: user._id.toString(), lifeFlowId: user.publicId, role: 'user' })

    const sessionId = '11111111-1111-4111-8111-111111111111'

    const firstRes = await moduleHeartbeatPOST(
      jsonReq('http://localhost/api/module-heartbeat', 'POST', {
        sessionId,
        module: 'tasks',
      })
    )
    expect(firstRes.status).toBe(204)

    // Simulate admin session revocation
    await UserSession.updateOne({ sessionId }, { $set: { status: 'revoked' } })

    const revokedRes = await moduleHeartbeatPOST(
      jsonReq('http://localhost/api/module-heartbeat', 'POST', {
        sessionId,
        module: 'tasks',
      })
    )
    expect(revokedRes.status).toBe(410)
  })
})
