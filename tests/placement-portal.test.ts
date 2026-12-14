import fs from 'fs/promises'
import path from 'path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
const mockRequirePlacementAdmin = vi.fn()
const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()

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

import {
  PLACEMENT_STORAGE_DIR,
  validatePlacementFile,
  validatePublicApplicationUrl,
} from '@/lib/academic/placement-url'
import { notifyPlacementUsers, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import { POST as uploadPost } from '@/app/api/admin/placement/upload/route'
import { GET as fileGet } from '@/app/api/academic/placement/files/[fileId]/route'
import { POST as oppPost, PATCH as oppPatch } from '@/app/api/admin/placement/opportunities/route'
import { GET as analyticsGet } from '@/app/api/admin/placement/analytics/route'
import { GET as studentDetailGet } from '@/app/api/academic/placement/[placementId]/route'
import { POST as trackClickPost } from '@/app/api/academic/placement/[placementId]/track-click/route'
import { GET as jobsListGet, POST as jobsPost } from '@/app/api/academic/placement/route'
import { GET as personalGet, POST as personalPost, PATCH as personalPatch } from '@/app/api/academic/placement/personal/route'
import AcademicProfile from '@/models/AcademicProfile'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PlacementApplication from '@/models/PlacementApplication'
import { PlacementClickEvent } from '@/models/PlacementClickEvent'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import User from '@/models/User'

let mongod: MongoMemoryServer
const createdFileIds: string[] = []

describe('Placement Administration Portal & External Link Workflow', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    for (const fid of createdFileIds) {
      await fs.rm(path.join(PLACEMENT_STORAGE_DIR, `${fid}.meta.json`), { force: true }).catch(() => undefined)
      await fs.rm(path.join(PLACEMENT_STORAGE_DIR, `${fid}.png`), { force: true }).catch(() => undefined)
      await fs.rm(path.join(PLACEMENT_STORAGE_DIR, `${fid}.pdf`), { force: true }).catch(() => undefined)
    }
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      PlacementOpportunity.deleteMany({}),
      PlacementApplication.deleteMany({}),
      PlacementClickEvent.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])
  })

  it('validates public external application URLs strictly (HTTPS only)', () => {
    expect(validatePublicApplicationUrl('https://careers.acme.com/apply/123').ok).toBe(true)
    expect(validatePublicApplicationUrl('http://careers.acme.com/apply').ok).toBe(false)
    expect(validatePublicApplicationUrl('javascript:alert(1)').ok).toBe(false)
    expect(validatePublicApplicationUrl('data:text/html,<script>').ok).toBe(false)
    expect(validatePublicApplicationUrl('').ok).toBe(false)
  })

  it('validates placement logo and PDF attachment types and sizes', () => {
    expect(validatePlacementFile('logo.png', 'image/png', 1024, 'logo').ok).toBe(true)
    expect(validatePlacementFile('logo.svg', 'image/svg+xml', 1024, 'logo').ok).toBe(false)
    expect(validatePlacementFile('logo.png', 'image/png', 3 * 1024 * 1024, 'logo').ok).toBe(false)
    expect(validatePlacementFile('jd.pdf', 'application/pdf', 50_000, 'document').ok).toBe(true)
    expect(validatePlacementFile('malware.exe', 'application/x-msdownload', 1000, 'document').ok).toBe(false)
  })

  it('uploads logo/PDF to private storage and requires auth to fetch', async () => {
    mockRequirePlacementAdmin.mockResolvedValue({ adminId: 'adm-1', name: 'Placement Officer', role: 'placement_admin' })
    const fd = new FormData()
    fd.append('kind', 'document')
    fd.append('file', new File([Buffer.from('%PDF-1.4 test')], 'job-description.pdf', { type: 'application/pdf' }))

    const uploadReq = new NextRequest('http://localhost/api/admin/placement/upload', {
      method: 'POST',
      body: fd,
    })
    const uploadRes = await uploadPost(uploadReq)
    expect(uploadRes.status).toBe(201)
    const uploaded = await uploadRes.json()
    createdFileIds.push(uploaded.fileId)
    expect(uploaded.url).toBe(`/api/academic/placement/files/${uploaded.fileId}`)

    // Unauthenticated fetch must fail
    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    mockRequirePlacementAdmin.mockRejectedValueOnce(new Error('Unauthorized'))
    const unauthRes = await fileGet(new NextRequest(`http://localhost${uploaded.url}`), {
      params: Promise.resolve({ fileId: uploaded.fileId }),
    })
    expect(unauthRes.status).toBe(401)

    // Authenticated student fetch succeeds
    mockRequireAuth.mockResolvedValueOnce({ userId: new mongoose.Types.ObjectId().toString() })
    const authRes = await fileGet(new NextRequest(`http://localhost${uploaded.url}?download=1`), {
      params: Promise.resolve({ fileId: uploaded.fileId }),
    })
    expect(authRes.status).toBe(200)
    expect(authRes.headers.get('content-disposition')).toContain('attachment')
  })

  it('rejects non-HTTPS external application URL on admin create and enforces RBAC', async () => {
    mockRequirePermission.mockRejectedValueOnce(new Error('AdminForbidden'))
    const unauthRes = await oppPost(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({ companyName: 'Acme', title: 'SDE', description: 'Role' }),
      }),
    )
    expect(unauthRes.status).toBe(403)

    mockRequirePermission.mockResolvedValue({ adminId: 'adm-1', name: 'Admin', role: 'placement_admin' })
    const badUrlRes = await oppPost(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'Acme',
          title: 'SDE',
          description: 'Build systems',
          applicationMethod: 'external',
          applicationUrl: 'http://insecure.example.com/apply',
          status: 'published',
        }),
      }),
    )
    expect(badUrlRes.status).toBe(400)
  })

  it('runs end-to-end admin publish, student view/click tracking without falsely marking applied, duplicate, and analytics', async () => {
    mockRequirePermission.mockResolvedValue({ adminId: 'adm-1', name: 'Placement Admin', role: 'placement_admin' })
    mockRequirePlacementAdmin.mockResolvedValue({ adminId: 'adm-1', name: 'Placement Admin', role: 'placement_admin' })

    // Create & publish external opportunity
    const createRes = await oppPost(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'NovaCloud',
          companyWebsite: 'https://novacloud.example.com',
          industry: 'Cloud Infrastructure',
          openingsCount: 5,
          title: 'Cloud Backend Intern',
          description: 'Work on distributed systems.',
          applicationMethod: 'external',
          applicationUrl: 'https://careers.novacloud.example.com/jobs/101',
          applicationDeadline: new Date(Date.now() + 7 * 86400_000).toISOString(),
          status: 'published',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const { opportunity } = await createRes.json()
    expect(opportunity.applicationMethod).toBe('external')
    expect(opportunity.applicationUrl).toBe('https://careers.novacloud.example.com/jobs/101')

    // Student views opportunity & clicks external link
    const studentUser = await User.create({
      name: 'Aarav',
      email: 'aarav@example.com',
      passwordHash: 'hash',
      role: 'user',
    })
    await AcademicProfile.create({
      userId: studentUser._id,
      lifeFlowId: 'LF-TEST0001',
      fullName: 'Aarav',
      enrollmentNumber: 'ENR101',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 7,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'verified',
    })

    mockRequireAuth.mockResolvedValue({ userId: String(studentUser._id), lifeFlowId: 'LF-TEST0001' })

    const viewRes = await studentDetailGet(
      new NextRequest(`http://localhost/api/academic/placement/${opportunity._id}`),
      { params: Promise.resolve({ placementId: opportunity._id }) },
    )
    expect(viewRes.status).toBe(200)
    const viewData = await viewRes.json()
    expect(viewData.opportunity.viewCount).toBe(1)

    const clickRes = await trackClickPost(
      new NextRequest(`http://localhost/api/academic/placement/${opportunity._id}/track-click`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ placementId: opportunity._id }) },
    )
    expect(clickRes.status).toBe(200)
    const clickData = await clickRes.json()
    expect(clickData.applyClickCount).toBe(1)
    expect(clickData.targetHost).toBe('careers.novacloud.example.com')

    // Verify click did NOT create a fake 'applied' record
    const appCount = await PlacementApplication.countDocuments({ opportunityId: opportunity._id, status: 'applied' })
    expect(appCount).toBe(0)
    const clickEvents = await PlacementClickEvent.countDocuments({ placementId: opportunity._id })
    expect(clickEvents).toBe(1)

    // Admin duplicates placement as draft
    const dupRes = await oppPost(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({ action: 'duplicate', sourceId: opportunity._id }),
      }),
    )
    expect(dupRes.status).toBe(201)
    const dupData = await dupRes.json()
    expect(dupData.opportunity.status).toBe('draft')
    expect(dupData.opportunity.viewCount).toBe(0)
    expect(dupData.opportunity.applyClickCount).toBe(0)

    // Admin analytics reflects views, clicks, CTR, and drafts
    const anaRes = await analyticsGet()
    expect(anaRes.status).toBe(200)
    const { analytics } = await anaRes.json()
    expect(analytics.activeOpportunities).toBe(1)
    expect(analytics.draftOpportunities).toBe(1)
    expect(analytics.totalViews).toBe(1)
    expect(analytics.totalApplyClicks).toBe(1)
    expect(analytics.ctrPct).toBe(100)

    // Unpublish moves back to draft
    const unpubRes = await oppPatch(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: opportunity._id, status: 'draft' }),
      }),
    )
    expect(unpubRes.status).toBe(200)
    const unpubData = await unpubRes.json()
    expect(unpubData.opportunity.status).toBe('draft')
    expect(unpubData.opportunity.publishedAt).toBeNull()
  })

  it('respects Push & In-app and Email notification preferences and prevents duplicates', async () => {
    const enabledUser = await User.create({
      name: 'Enabled Student',
      email: 'enabled@example.com',
      passwordHash: 'hash',
      role: 'user',
      notificationPreferences: { pushAndInAppEnabled: true, inAppEnabled: true },
      emailNotifications: { enabled: false },
    })
    const mutedUser = await User.create({
      name: 'Muted Student',
      email: 'muted@example.com',
      passwordHash: 'hash',
      role: 'user',
      notificationPreferences: { pushAndInAppEnabled: false, inAppEnabled: false },
      emailNotifications: { enabled: false },
    })

    const opp = await PlacementOpportunity.create({
      companyName: 'PrefCo',
      title: 'SWE',
      description: 'Desc',
      status: 'published',
      createdByAdminId: 'adm-1',
    })

    await notifyPlacementUsers({
      opportunity: opp,
      title: 'New Drive: PrefCo',
      message: 'Apply now',
      targetUserIds: [String(enabledUser._id), String(mutedUser._id)],
      eventKey: 'published',
    })

    // Second call with same eventKey should not duplicate
    await notifyPlacementUsers({
      opportunity: opp,
      title: 'New Drive: PrefCo',
      message: 'Apply now',
      targetUserIds: [String(enabledUser._id), String(mutedUser._id)],
      eventKey: 'published',
    })

    expect(await Notification.countDocuments({ userId: enabledUser._id })).toBe(1)
    expect(await Notification.countDocuments({ userId: mutedUser._id })).toBe(0)
  })

  it('automatically closes expired published opportunities during lifecycle sync', async () => {
    const expired = await PlacementOpportunity.create({
      companyName: 'OldCo',
      title: 'Past Role',
      description: 'Expired',
      status: 'published',
      applicationDeadline: new Date(Date.now() - 86400_000),
      createdByAdminId: 'adm-1',
    })

    await syncPlacementOpportunityLifecycle()
    const reloaded = await PlacementOpportunity.findById(expired._id).lean()
    expect(reloaded?.status).toBe('closed')
  })

  it('tracks unread Jobs count, mark_viewed without marking applied, and Drive Tracking CRUD + clickedLinks separation', async () => {
    const studentUser = await User.create({
      name: 'Meera',
      email: 'meera@example.com',
      passwordHash: 'hash',
      role: 'user',
    })
    await AcademicProfile.create({
      userId: studentUser._id,
      lifeFlowId: 'LF-MEERA1',
      fullName: 'Meera',
      enrollmentNumber: 'ENR202',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 7,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'verified',
    })
    mockRequireAuth.mockResolvedValue({ userId: String(studentUser._id), lifeFlowId: 'LF-MEERA1' })

    const opp = await PlacementOpportunity.create({
      companyName: 'Skyline Labs',
      title: 'Frontend Intern',
      description: 'React & TypeScript',
      applicationMethod: 'external',
      applicationUrl: 'https://jobs.skylinelabs.example.com/1',
      status: 'published',
      publishedAt: new Date(),
      createdByAdminId: 'adm-1',
    })

    // 1. Unread job appears as NEW
    const list1 = await jobsListGet(new NextRequest('http://localhost/api/academic/placement?eligibility=all'))
    const list1Data = await list1.json()
    expect(list1.status).toBe(200)
    expect(list1Data.unreadCount).toBe(1)
    expect(list1Data.opportunities[0].isNew).toBe(true)

    // 2. Mark viewed clears NEW without marking applied
    const viewedRes = await jobsPost(
      new NextRequest('http://localhost/api/academic/placement', {
        method: 'POST',
        body: JSON.stringify({ opportunityId: String(opp._id), action: 'mark_viewed' }),
      }),
    )
    expect(viewedRes.status).toBe(200)
    const viewedApp = await PlacementApplication.findOne({ userId: studentUser._id, opportunityId: opp._id }).lean()
    expect(viewedApp?.status).toBe('not_applied')
    expect(viewedApp?.viewedAt).toBeTruthy()

    const list2 = await jobsListGet(new NextRequest('http://localhost/api/academic/placement?eligibility=all'))
    const list2Data = await list2.json()
    expect(list2Data.unreadCount).toBe(0)
    expect(list2Data.opportunities[0].isNew).toBe(false)

    // 3. External click recorded separately from Drive Tracking & verified applications
    await trackClickPost(
      new NextRequest(`http://localhost/api/academic/placement/${opp._id}/track-click`, { method: 'POST' }),
      { params: Promise.resolve({ placementId: String(opp._id) }) },
    )

    // 4. Manual Drive Tracking create + status update + history
    const addDriveRes = await personalPost(
      new NextRequest('http://localhost/api/academic/placement/personal', {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'OffCampus Co',
          roleTitle: 'Backend Engineer',
          status: 'application_submitted',
          appliedDate: '2026-12-14',
          driveDate: '2026-12-20',
          notes: 'Submitted via referral',
        }),
      }),
    )
    expect(addDriveRes.status).toBe(201)
    const { drive } = await addDriveRes.json()
    expect(drive.status).toBe('application_submitted')
    expect(drive.history).toHaveLength(1)

    const patchDriveRes = await personalPatch(
      new NextRequest('http://localhost/api/academic/placement/personal', {
        method: 'PATCH',
        body: JSON.stringify({
          id: drive._id,
          data: { status: 'interview_scheduled', interviewDetails: { round: 'Tech 1', scheduledAt: '2026-12-22' } },
        }),
      }),
    )
    expect(patchDriveRes.status).toBe(200)
    const patched = await patchDriveRes.json()
    expect(patched.drive.status).toBe('interview_scheduled')
    expect(patched.drive.history).toHaveLength(2)

    // 5. GET personal returns drives, applications (0 verified), and clickedLinks (1) separately
    const personalRes = await personalGet()
    expect(personalRes.status).toBe(200)
    const personalData = await personalRes.json()
    expect(personalData.drives).toHaveLength(1)
    expect(personalData.applications).toHaveLength(0)
    expect(personalData.clickedLinks).toHaveLength(1)
  })
})
