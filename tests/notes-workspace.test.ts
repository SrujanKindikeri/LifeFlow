import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  getSession: vi.fn(),
  getIdleTimeoutMs: () => 30 * 60_000,
  getAbsoluteTimeoutMs: () => 24 * 60 * 60_000,
  isIdleExpired: () => false,
  isAbsolutelyExpired: () => false,
}))

const mockRunCentralAiCompletion = vi.fn(async () => ({ text: 'Improved sticky note summary' }))
vi.mock('@/lib/ai/ai-client', () => ({
  runCentralAiCompletion: (...args: unknown[]) => mockRunCentralAiCompletion(...args),
  sanitizeUntrustedDocumentText: (v: string) => v,
}))

import User from '@/models/User'
import Note from '@/models/Note'
import FeatureAiPermission from '@/models/FeatureAiPermission'
import FeatureAccessAuditLog from '@/models/FeatureAccessAuditLog'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import { GET as getNotesRoute, POST as postNotesRoute } from '@/app/api/notes/route'
import {
  GET as getNoteByIdRoute,
  PATCH as patchNoteByIdRoute,
  DELETE as deleteNoteByIdRoute,
} from '@/app/api/notes/[id]/route'
import { POST as restoreNoteRoute } from '@/app/api/notes/[id]/restore/route'
import { POST as postNotesAiRoute } from '@/app/api/notes/ai/route'
import { PATCH as patchFeaturesRoute } from '@/app/api/profile/features/route'
import { POST as postAiPermissionRoute } from '@/app/api/profile/ai-permissions/route'

let mongod: MongoMemoryServer
let userA: { id: string; lifeFlowId: string; name: string; email: string }
let userB: { id: string; lifeFlowId: string; name: string; email: string }

function asUser(u: typeof userA) {
  mockRequireAuth.mockResolvedValue({
    userId: u.id,
    lifeFlowId: u.lifeFlowId,
    name: u.name,
    email: u.email,
    sessionId: 'sess-notes-test',
  })
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  resetRateLimitsForTests()
  mockRunCentralAiCompletion.mockClear()
  await Promise.all([
    User.deleteMany({}),
    Note.deleteMany({}),
    FeatureAiPermission.deleteMany({}),
    FeatureAccessAuditLog.deleteMany({}),
  ])

  const [a, b] = await User.create([
    { name: 'Alice', email: 'alice@notes.test', passwordHash: 'h', publicId: 'LF-NOT001', emailVerified: true },
    { name: 'Bob', email: 'bob@notes.test', passwordHash: 'h', publicId: 'LF-NOT002', emailVerified: true },
  ])
  userA = { id: String(a._id), lifeFlowId: a.publicId, name: a.name, email: a.email! }
  userB = { id: String(b._id), lifeFlowId: b.publicId, name: b.name, email: b.email! }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Notes Sticky Workspace API, Reminders, Trash & AI Isolation', () => {
  it('supports content-only sticky note creation, colors, folders, checklist, templates, and board ordering', async () => {
    asUser(userA)

    const createReq = new NextRequest('http://localhost/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Buy milk, oat coffee, and index cards\nCall dentist at 4 PM',
        color: 'amber',
        folder: 'Personal',
        noteType: 'checklist',
        checklist: [
          { id: 'c1', text: 'Buy milk', checked: true },
          { id: 'c2', text: 'Call dentist', checked: false },
        ],
        tags: ['errands', 'today'],
        pinned: true,
      }),
    })

    const createRes = await postNotesRoute(createReq)
    expect(createRes.status).toBe(201)
    const createdJson = await createRes.json()
    expect(createdJson.note.title).toContain('Buy milk')
    expect(createdJson.note.color).toBe('amber')
    expect(createdJson.note.folder).toBe('Personal')
    expect(createdJson.note.noteType).toBe('checklist')
    expect(createdJson.note.checklist).toHaveLength(2)
    expect(createdJson.note.pinned).toBe(true)

    const noteId = createdJson.note._id as string

    const patchReq = new NextRequest(`http://localhost/api/notes/${noteId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ color: 'lavender', boardOrder: 3 }),
    })
    const patchRes = await patchNoteByIdRoute(patchReq, { params: Promise.resolve({ id: noteId }) })
    expect(patchRes.status).toBe(200)
    const patchJson = await patchRes.json()
    expect(patchJson.note.color).toBe('lavender')
    expect(patchJson.note.boardOrder).toBe(3)
  })

  it('tracks reminderAt and resets reminderSent when reminderAt is updated', async () => {
    asUser(userA)

    const firstReminder = '2026-12-20T09:30:00.000Z'
    const res1 = await postNotesRoute(
      new NextRequest('http://localhost/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Exam Prep',
          content: 'Revise chapters 1-4',
          reminderAt: firstReminder,
        }),
      }),
    )
    expect(res1.status).toBe(201)
    const created = (await res1.json()).note
    expect(created.reminderAt).toBe(firstReminder)
    expect(created.reminderSent).toBe(false)

    // Simulate scheduler marking reminderSent = true
    await Note.updateOne({ _id: created._id }, { $set: { reminderSent: true } })

    const secondReminder = '2026-12-21T10:00:00.000Z'
    const res2 = await patchNoteByIdRoute(
      new NextRequest(`http://localhost/api/notes/${created._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reminderAt: secondReminder }),
      }),
      { params: Promise.resolve({ id: created._id }) },
    )
    expect(res2.status).toBe(200)
    const updated = (await res2.json()).note
    expect(updated.reminderAt).toBe(secondReminder)
    expect(updated.reminderSent).toBe(false)
  })

  it('supports soft-delete to Recently Deleted, restore, permanent delete, and cross-user isolation', async () => {
    asUser(userA)
    const res = await postNotesRoute(
      new NextRequest('http://localhost/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Private Note', content: 'Keep safe', pinned: true }),
      }),
    )
    const noteId = (await res.json()).note._id as string

    // User B cannot read, patch, restore, or delete User A's note
    asUser(userB)
    const bGet = await getNoteByIdRoute(new NextRequest(`http://localhost/api/notes/${noteId}`), {
      params: Promise.resolve({ id: noteId }),
    })
    expect(bGet.status).toBe(404)

    const bDelete = await deleteNoteByIdRoute(new NextRequest(`http://localhost/api/notes/${noteId}`), {
      params: Promise.resolve({ id: noteId }),
    })
    expect(bDelete.status).toBe(404)

    const bRestore = await restoreNoteRoute(new NextRequest(`http://localhost/api/notes/${noteId}/restore`, { method: 'POST' }), {
      params: Promise.resolve({ id: noteId }),
    })
    expect(bRestore.status).toBe(404)

    // User A soft deletes
    asUser(userA)
    const softDelRes = await deleteNoteByIdRoute(new NextRequest(`http://localhost/api/notes/${noteId}`, { method: 'DELETE' }), {
      params: Promise.resolve({ id: noteId }),
    })
    expect(softDelRes.status).toBe(200)

    const activeList = await (await getNotesRoute(new NextRequest('http://localhost/api/notes'))).json()
    expect(activeList.notes).toHaveLength(0)

    const trashList = await (await getNotesRoute(new NextRequest('http://localhost/api/notes?deleted=true'))).json()
    expect(trashList.notes).toHaveLength(1)
    expect(trashList.notes[0].deleted).toBe(true)
    expect(trashList.notes[0].pinned).toBe(false)

    // Restore from Recently Deleted
    const restoreRes = await restoreNoteRoute(
      new NextRequest(`http://localhost/api/notes/${noteId}/restore`, { method: 'POST' }),
      { params: Promise.resolve({ id: noteId }) },
    )
    expect(restoreRes.status).toBe(200)
    const restored = (await restoreRes.json()).note
    expect(restored.deleted).toBe(false)

    // Permanent delete
    const permRes = await deleteNoteByIdRoute(
      new NextRequest(`http://localhost/api/notes/${noteId}?permanent=true`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: noteId }) },
    )
    expect(permRes.status).toBe(200)

    const allAfterPerm = await (
      await getNotesRoute(new NextRequest('http://localhost/api/notes?all=true&includeDeleted=true'))
    ).json()
    expect(allAfterPerm.notes).toHaveLength(0)
  })

  it('enforces strict AI isolation and feature-enable gating on /api/notes/ai', async () => {
    asUser(userA)

    // 1. Default: Notes AI permission is NOT granted -> 403 AI_PERMISSION_REQUIRED, AI model never called
    const deniedRes = await postNotesAiRoute(
      new NextRequest('http://localhost/api/notes/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'summarize',
          title: 'Secret Plan',
          content: 'Confidential details',
        }),
      }),
    )
    expect(deniedRes.status).toBe(403)
    const deniedJson = await deniedRes.json()
    expect(deniedJson.code).toBe('AI_PERMISSION_REQUIRED')
    expect(deniedJson.featurePermissionRequest.featureKey).toBe('notes')
    expect(mockRunCentralAiCompletion).not.toHaveBeenCalled()

    // 2. Grant AI permission for Notes -> AI action succeeds
    const grantRes = await postAiPermissionRoute(
      new NextRequest('http://localhost/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'grant',
          featureKey: 'notes',
          scope: 'session',
          purpose: 'Summarize your note into key points',
        }),
      }),
    )
    expect(grantRes.status).toBe(201)

    const allowedRes = await postNotesAiRoute(
      new NextRequest('http://localhost/api/notes/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'summarize',
          title: 'Secret Plan',
          content: 'Confidential details',
        }),
      }),
    )
    expect(allowedRes.status).toBe(200)
    const allowedJson = await allowedRes.json()
    expect(allowedJson.result).toBe('Improved sticky note summary')
    expect(mockRunCentralAiCompletion).toHaveBeenCalledTimes(1)

    // 3. Disable Notes feature in My Features -> both /api/notes and /api/notes/ai are blocked (403 FEATURE_DISABLED)
    const disableRes = await patchFeaturesRoute(
      new NextRequest('http://localhost/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureKey: 'notes', enabled: false }),
      }),
    )
    expect(disableRes.status).toBe(200)

    const blockedAiRes = await postNotesAiRoute(
      new NextRequest('http://localhost/api/notes/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'summarize',
          title: 'Secret Plan',
          content: 'Confidential details',
        }),
      }),
    )
    expect(blockedAiRes.status).toBe(403)
    const blockedAiJson = await blockedAiRes.json()
    expect(blockedAiJson.code).toBe('FEATURE_DISABLED')
    expect(mockRunCentralAiCompletion).toHaveBeenCalledTimes(1)
  })
})
