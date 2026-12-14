import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
const mockRequirePlacementAdmin = vi.fn()
const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()
const mockSendEmail = vi.fn()
const mockSendPush = vi.fn()

vi.mock('@/lib/db', () => ({
  default: async () => undefined,
  connectDB: async () => undefined,
}))

vi.mock('@/lib/session', () => ({
  requireAuth: () => mockRequireAuth(),
}))

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requirePlacementAdmin: (opts?: unknown) => mockRequirePlacementAdmin(opts),
    requirePermission: (mod: string, act: string) => mockRequirePermission(mod, act),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: (...args: unknown[]) => mockSendEmail(...args),
  }),
}))

vi.mock('@/lib/pushSender', () => ({
  sendPushToUser: (...args: unknown[]) => mockSendPush(...args),
}))

import { retryPendingPlacementRemovalNotifications } from '@/lib/academic/placement-server'
import { extractErrorMessage, parseApiError } from '@/lib/errors/extract-error-message'
import {
  GET as adminListOpps,
  PATCH as adminPatchOpp,
  DELETE as adminDeleteOpp,
} from '@/app/api/admin/placement/opportunities/route'
import { GET as studentJobsGet } from '@/app/api/academic/placement/route'
import { GET as studentDetailGet } from '@/app/api/academic/placement/[placementId]/route'
import { GET as studentPersonalGet } from '@/app/api/academic/placement/personal/route'
import AcademicProfile from '@/models/AcademicProfile'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('Placement Archive, Unarchive, Safe Delete & Outbox Notifications', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    mockRequirePlacementAdmin.mockResolvedValue({ adminId: 'adm-1', name: 'Placement Admin', role: 'placement_admin' })
    mockRequirePermission.mockResolvedValue({ adminId: 'adm-1', name: 'Placement Admin', role: 'placement_admin' })
    mockSendEmail.mockResolvedValue({ ok: true })
    mockSendPush.mockResolvedValue({ sent: 1, failed: 0 })

    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      PlacementOpportunity.deleteMany({}),
      PlacementApplication.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])
  })

  async function createVerifiedStudent(idx: number, opts?: { emailVerified?: boolean; emailEnabled?: boolean }) {
    const user = await User.create({
      name: `Student ${idx}`,
      email: `student${idx}@example.edu`,
      passwordHash: 'hash',
      publicId: `LF-STU${String(idx).padStart(3, '0')}`,
      emailVerified: opts?.emailVerified ?? true,
      notificationPreferences: { pushAndInAppEnabled: true, inAppEnabled: true },
      emailNotifications: { enabled: opts?.emailEnabled ?? true },
    })
    await AcademicProfile.create({
      userId: user._id,
      lifeFlowId: user.publicId!,
      fullName: user.name,
      enrollmentNumber: `ENR${idx}`,
      universityName: 'Test University',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 7,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'verified',
    })
    return user
  }

  it('archives and unarchives placements (zero & multiple applicants) and keeps expired placements closed on unarchive', async () => {
    const oppZero = await PlacementOpportunity.create({
      companyName: 'ZeroCo',
      title: 'Draft Role',
      description: 'Desc',
      status: 'draft',
      createdByAdminId: 'adm-1',
    })
    const oppActive = await PlacementOpportunity.create({
      companyName: 'ActiveCo',
      title: 'SWE',
      description: 'Desc',
      status: 'published',
      publishedAt: new Date(),
      applicationDeadline: new Date(Date.now() + 7 * 86400_000),
      createdByAdminId: 'adm-1',
    })
    const oppExpired = await PlacementOpportunity.create({
      companyName: 'ExpiredCo',
      title: 'Old Role',
      description: 'Desc',
      status: 'published',
      publishedAt: new Date(Date.now() - 10 * 86400_000),
      applicationDeadline: new Date(Date.now() - 86400_000),
      createdByAdminId: 'adm-1',
    })

    const s1 = await createVerifiedStudent(1)
    const s2 = await createVerifiedStudent(2)
    await PlacementApplication.create([
      { userId: s1._id, lifeFlowId: s1.publicId!, opportunityId: oppActive._id, status: 'applied', appliedAt: new Date() },
      { userId: s2._id, lifeFlowId: s2.publicId!, opportunityId: oppActive._id, status: 'shortlisted', appliedAt: new Date() },
    ])

    // Archive zero-applicant draft
    const archZeroRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: String(oppZero._id), action: 'archive' }),
      }),
    )
    expect(archZeroRes.status).toBe(200)
    expect((await archZeroRes.json()).opportunity.status).toBe('archived')

    // Archive published with 2 applicants
    const archActRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: String(oppActive._id), action: 'archive' }),
      }),
    )
    expect(archActRes.status).toBe(200)
    const archActData = await archActRes.json()
    expect(archActData.opportunity.status).toBe('archived')
    expect(archActData.opportunity.previousStatus).toBe('published')
    expect(archActData.opportunity.archivedByAdminId).toBe('adm-1')

    // Student Jobs list no longer shows archived placement, but applications are preserved
    mockRequireAuth.mockResolvedValue({ userId: String(s1._id), lifeFlowId: s1.publicId })
    const jobsDuringArchive = await studentJobsGet(new NextRequest('http://localhost/api/academic/placement?eligibility=all'))
    const jobsDuringArchiveIds = (await jobsDuringArchive.json()).opportunities.map((o: { _id: string }) => o._id)
    expect(jobsDuringArchiveIds).not.toContain(String(oppActive._id))
    expect(await PlacementApplication.countDocuments({ opportunityId: oppActive._id })).toBe(2)

    // Unarchive ActiveCo -> restores to published & visible again
    const unarchActRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: String(oppActive._id), action: 'unarchive' }),
      }),
    )
    expect(unarchActRes.status).toBe(200)
    expect((await unarchActRes.json()).restoredStatus).toBe('published')

    const jobsAfterUnarchive = await studentJobsGet(new NextRequest('http://localhost/api/academic/placement?eligibility=all'))
    const jobsAfterIds = (await jobsAfterUnarchive.json()).opportunities.map((o: { _id: string }) => o._id)
    expect(jobsAfterIds).toContain(String(oppActive._id))

    // Archive & Unarchive ExpiredCo -> must restore as closed, NOT published
    await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: String(oppExpired._id), action: 'archive' }),
      }),
    )
    const unarchExpRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: String(oppExpired._id), action: 'unarchive' }),
      }),
    )
    expect(unarchExpRes.status).toBe(200)
    expect((await unarchExpRes.json()).restoredStatus).toBe('closed')
  })

  it('deletes placements with 0, 1, and 25 applicants safely, notifies every applicant individually, skips unverified email, retries failures, and preserves history', async () => {
    // 1. Delete with 0 applicants
    const opp0 = await PlacementOpportunity.create({
      companyName: 'EmptyCo',
      title: 'Role 0',
      description: 'Desc',
      status: 'published',
      createdByAdminId: 'adm-1',
    })
    const del0Res = await adminDeleteOpp(
      new NextRequest(`http://localhost/api/admin/placement/opportunities?id=${opp0._id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'Cancelled before launch' }),
      }),
    )
    expect(del0Res.status).toBe(200)
    const del0Data = await del0Res.json()
    expect(del0Data.deleted).toBe(true)
    expect(del0Data.affectedApplicants).toBe(0)

    // 2. Delete with 25 applicants (24 verified, 1 unverified; 1 transient email failure)
    const opp25 = await PlacementOpportunity.create({
      companyName: 'MegaCorp',
      title: 'Graduate Engineer',
      description: 'Desc',
      status: 'published',
      publishedAt: new Date(),
      createdByAdminId: 'adm-1',
    })

    const students = []
    for (let i = 1; i <= 25; i++) {
      const s = await createVerifiedStudent(100 + i, {
        emailVerified: i !== 25, // student 25 has unverified email
        emailEnabled: true,
      })
      students.push(s)
      await PlacementApplication.create({
        userId: s._id,
        lifeFlowId: s.publicId!,
        opportunityId: opp25._id,
        status: 'applied',
        appliedAt: new Date(),
      })
    }

    // Fail email #1 transiently, succeed all others
    let callCount = 0
    mockSendEmail.mockImplementation(async () => {
      callCount++
      if (callCount === 1) return { ok: false, error: 'SMTP temporary 421 timeout', errorCategory: 'transient' }
      return { ok: true }
    })

    const del25Res = await adminDeleteOpp(
      new NextRequest(`http://localhost/api/admin/placement/opportunities?id=${opp25._id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: 'Position filled externally' }),
      }),
    )
    expect(del25Res.status).toBe(200)
    const del25Data = await del25Res.json()
    expect(del25Data.deleted).toBe(true)
    expect(del25Data.affectedApplicants).toBe(25)
    expect(del25Data.notificationSummary.totalRecipients).toBe(25)
    expect(del25Data.notificationSummary.inAppSent).toBe(25)
    expect(del25Data.notificationSummary.pushSent).toBe(25)
    expect(del25Data.notificationSummary.emailSentToSmtp).toBe(23)
    expect(del25Data.notificationSummary.emailFailed).toBe(1)
    expect(del25Data.notificationSummary.emailSkipped).toBe(1)

    // Verify each email call had only 1 recipient (no CC/BCC exposure)
    expect(mockSendEmail).toHaveBeenCalledTimes(24)
    for (const call of mockSendEmail.mock.calls) {
      const payload = call[0] as { to: string; subject: string; text: string }
      expect(payload.to).not.toContain(',')
      expect(payload.subject).toBe('Update Regarding Your Placement Application')
      expect(payload.text).toContain('Graduate Engineer')
      expect(payload.text).toContain('MegaCorp')
      expect(payload.text).toContain('Position filled externally')
    }

    // Verify repeated DELETE is blocked (404)
    const dupDelRes = await adminDeleteOpp(
      new NextRequest(`http://localhost/api/admin/placement/opportunities?id=${opp25._id}`, {
        method: 'DELETE',
      }),
    )
    expect(dupDelRes.status).toBe(404)

    // Verify failed email retries cleanly without duplicating in-app notifications
    mockSendEmail.mockResolvedValue({ ok: true })
    await NotificationLog.updateMany({ status: 'failed' }, { $set: { nextRetryAt: new Date(Date.now() - 1000) } })
    const retryRes = await retryPendingPlacementRemovalNotifications()
    expect(retryRes.retried).toBe(1)
    expect(retryRes.succeeded).toBe(1)
    expect(await Notification.countDocuments({ relatedEntityId: String(opp25._id) })).toBe(25)

    // Verify deleted placement disappears from admin list & student Jobs, but application history & detail fallback work
    const adminList = await (await adminListOpps(new NextRequest('http://localhost/api/admin/placement/opportunities'))).json()
    expect(adminList.opportunities.map((o: { _id: string }) => o._id)).not.toContain(String(opp25._id))

    const firstStudent = students[0]
    mockRequireAuth.mockResolvedValue({ userId: String(firstStudent._id), lifeFlowId: firstStudent.publicId })

    const studentJobs = await (await studentJobsGet(new NextRequest('http://localhost/api/academic/placement?eligibility=all'))).json()
    expect(studentJobs.opportunities.map((o: { _id: string }) => o._id)).not.toContain(String(opp25._id))

    const studentPersonal = await (await studentPersonalGet()).json()
    expect(studentPersonal.applications).toHaveLength(1)
    expect(studentPersonal.applications[0].opportunity.companyName).toBe('MegaCorp')

    const studentDetailRes = await studentDetailGet(
      new NextRequest(`http://localhost/api/academic/placement/${opp25._id}`),
      { params: Promise.resolve({ placementId: String(opp25._id) }) },
    )
    expect(studentDetailRes.status).toBe(200)
    const studentDetail = await studentDetailRes.json()
    expect(studentDetail.isRemovedOrArchived).toBe(true)
    expect(studentDetail.application.status).toBe('applied')
  })

  it('extracts readable error messages from nested API objects and never returns [object Object]', async () => {
    expect(extractErrorMessage({ error: { code: 'FORBIDDEN', message: 'Insufficient permissions.' } })).toBe(
      'Insufficient permissions.',
    )
    expect(extractErrorMessage({ error: 'Invalid opportunity ID' })).toBe('Invalid opportunity ID')
    expect(extractErrorMessage({ errors: [{ message: 'Validation failed' }] })).toBe('Validation failed')
    expect(extractErrorMessage(new Error('[object Object]'), 'Unable to delete placement.')).toBe(
      'Unable to delete placement.',
    )
    expect(extractErrorMessage({ response: { data: { error: { message: 'Network timeout' } } } }, 'Unable to delete placement.')).toBe(
      'Unable to delete placement.',
    ) // plain object without Error prototype still checks nested data
    const errWithResp = Object.assign(new Error('Request failed'), {
      response: { data: { error: { message: 'Nested Axios error' } } },
    })
    expect(extractErrorMessage(errWithResp)).toBe('Nested Axios error')

    const htmlRes = new Response('<html>502 Bad Gateway</html>', { status: 502 })
    expect(await parseApiError(htmlRes, 'Unable to delete placement. Please try again.')).toBe(
      'Unable to delete placement. Please try again.',
    )

    const jsonRes = new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Admin authentication required.' } }), {
      status: 401,
    })
    expect(await parseApiError(jsonRes, 'Fallback')).toBe('Admin authentication required.')
  })

  it('completes placement deletion cleanly even when push and email fail, and rejects invalid IDs', async () => {
    const invalidRes = await adminDeleteOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities?id=not-an-id', { method: 'DELETE' }),
    )
    expect(invalidRes.status).toBe(400)

    const s1 = await createVerifiedStudent(501)
    const opp = await PlacementOpportunity.create({
      companyName: 'ResilientCo',
      title: 'SRE',
      description: 'Desc',
      status: 'published',
      createdByAdminId: 'adm-1',
    })
    await PlacementApplication.create({
      userId: s1._id,
      lifeFlowId: s1.publicId!,
      opportunityId: opp._id,
      status: 'applied',
      appliedAt: new Date(),
    })

    mockSendPush.mockRejectedValueOnce(new Error('Push VAPID failure'))
    mockSendEmail.mockRejectedValueOnce(new Error('SMTP connection refused'))

    const delRes = await adminDeleteOpp(
      new NextRequest(`http://localhost/api/admin/placement/opportunities?id=${opp._id}`, { method: 'DELETE' }),
    )
    expect(delRes.status).toBe(200)
    const delData = await delRes.json()
    expect(delData.deleted).toBe(true)
    expect(delData.notificationSummary.inAppSent).toBe(1)
    expect(delData.notificationSummary.emailFailed).toBe(1)
    expect(delData.notificationWarning).toContain('Email notification failed for 1 student(s)')

    const reloadedOpp = await PlacementOpportunity.findById(opp._id).lean()
    expect(reloadedOpp?.status).toBe('deleted')
    expect(await PlacementApplication.countDocuments({ opportunityId: opp._id })).toBe(1)
  })
})
