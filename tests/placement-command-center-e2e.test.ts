import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

const mockAdminCtx = {
  adminId: 'admin-1',
  email: 'admin@lifeflow.app',
  name: 'Placement Admin',
  role: 'placement_admin' as const,
}

let currentAuthUser: { userId: string; lifeFlowId: string; email: string } | null = null
let allowAdmin = true

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/admin-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/admin-auth')>('@/lib/admin-auth')
  const { NextResponse } = await import('next/server')
  return {
    ...actual,
    requirePlacementAdmin: vi.fn(async () => {
      if (!allowAdmin) {
        const err = new Error('Forbidden') as Error & { statusCode: number }
        err.statusCode = 403
        throw err
      }
      return mockAdminCtx
    }),
    requirePermission: vi.fn(async () => {
      if (!allowAdmin) {
        const err = new Error('Forbidden') as Error & { statusCode: number }
        err.statusCode = 403
        throw err
      }
      return mockAdminCtx
    }),
    handleAdminAuthError: vi.fn((err: unknown) => {
      const code = (err as { statusCode?: number })?.statusCode ?? 500
      const msg = err instanceof Error ? err.message : 'Internal error'
      return NextResponse.json({ error: msg }, { status: code })
    }),
    writeAuditLog: vi.fn().mockResolvedValue(undefined),
  }
})
vi.mock('@/lib/session', () => ({
  requireAuth: vi.fn(async () => {
    if (!currentAuthUser) {
      const err = new Error('Unauthorized')
      ;(err as Error & { statusCode: number }).statusCode = 401
      throw err
    }
    return currentAuthUser
  }),
}))
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn().mockResolvedValue({ ok: true }),
  })),
}))

import { POST as adminCreateOpp, PATCH as adminPatchOpp } from '@/app/api/admin/placement/opportunities/route'
import { GET as studentListOpps, POST as studentOppAction } from '@/app/api/academic/placement/route'
import { GET as studentOppDetails } from '@/app/api/academic/placement/[placementId]/route'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicGrade from '@/models/AcademicGrade'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('Central Command Centre Placement Management E2E', () => {
  let eligibleUserId: string
  let ineligibleUserId: string

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    allowAdmin = true
    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      AcademicSemester.deleteMany({}),
      AcademicGrade.deleteMany({}),
      PlacementOpportunity.deleteMany({}),
      PlacementApplication.deleteMany({}),
      PersonalPlacementDrive.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])

    const [eligibleUser, ineligibleUser] = await Promise.all([
      User.create({
        name: 'Eligible Student',
        email: 'eligible@student.edu',
        passwordHash: 'hash',
        publicId: 'LF-ELIG01',
        notificationPreferences: { inApp: true, email: true, academicReminders: true, pushAndInAppEnabled: true },
        emailNotifications: { enabled: true },
      }),
      User.create({
        name: 'Ineligible Student',
        email: 'ineligible@student.edu',
        passwordHash: 'hash',
        publicId: 'LF-INEL01',
        notificationPreferences: { inApp: true, email: true, academicReminders: true, pushAndInAppEnabled: true },
        emailNotifications: { enabled: true },
      }),
    ])

    eligibleUserId = String(eligibleUser._id)
    ineligibleUserId = String(ineligibleUser._id)

    await Promise.all([
      AcademicProfile.create({
        userId: eligibleUser._id,
        lifeFlowId: 'LF-ELIG01',
        fullName: 'Eligible Student',
        enrollmentNumber: 'ENR001',
        universityName: 'Test University',
        degree: 'B.Tech',
        branch: 'CSE',
        expectedGraduationYear: 2027,
        onboardingCompleted: true,
        verificationStatus: 'verified',
      }),
      AcademicProfile.create({
        userId: ineligibleUser._id,
        lifeFlowId: 'LF-INEL01',
        fullName: 'Ineligible Student',
        enrollmentNumber: 'ENR002',
        universityName: 'Test University',
        degree: 'MBA',
        branch: 'Finance',
        expectedGraduationYear: 2026,
        onboardingCompleted: true,
        verificationStatus: 'verified',
      }),
    ])

    const [sem1, sem2] = await Promise.all([
      AcademicSemester.create({ userId: eligibleUser._id, lifeFlowId: 'LF-ELIG01', name: 'Sem 1', academicYear: '2026-2027', orderIndex: 1 }),
      AcademicSemester.create({ userId: ineligibleUser._id, lifeFlowId: 'LF-INEL01', name: 'Sem 1', academicYear: '2025-2026', orderIndex: 1 }),
    ])

    await Promise.all([
      AcademicGrade.create({
        userId: eligibleUser._id,
        lifeFlowId: 'LF-ELIG01',
        semesterId: sem1._id,
        subjectName: 'Algorithms',
        credits: 4,
        gradePoints: 9,
        gradeLetter: 'A+',
        includeInGpa: true,
      }),
      AcademicGrade.create({
        userId: ineligibleUser._id,
        lifeFlowId: 'LF-INEL01',
        semesterId: sem2._id,
        subjectName: 'Accounting',
        credits: 4,
        gradePoints: 6,
        gradeLetter: 'C',
        includeInGpa: true,
      }),
    ])
  })

  it('supports draft -> publish -> eligible notification -> new-tab details -> confirm apply -> personal tracker dedup -> close', async () => {
    // 1. Non-admin cannot create opportunity
    allowAdmin = false
    const unauthRes = await adminCreateOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({ companyName: 'Acme', title: 'SDE', description: 'Build' }),
      }),
    )
    expect(unauthRes.status).toBe(403)

    // 2. Admin creates a draft placement drive with responsibilities & additionalInstructions
    allowAdmin = true
    const createRes = await adminCreateOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'Acme Tech',
          title: 'Software Engineer',
          description: 'Build distributed systems.',
          responsibilities: 'Design APIs\nWrite tests',
          additionalInstructions: 'Bring your portfolio link.',
          employmentType: 'full_time',
          workMode: 'hybrid',
          location: 'Bengaluru',
          ctcDisplay: '18 LPA',
          minCgpa: 7.5,
          eligibleDegrees: 'B.Tech',
          eligibleBranches: 'CSE',
          eligibleGraduationYears: '2027',
          applicationUrl: 'https://careers.acme.example/apply',
          applicationDeadline: '2027-05-01',
          status: 'draft',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const createdJson = await createRes.json()
    const oppId = createdJson.opportunity._id as string
    expect(createdJson.opportunity.status).toBe('draft')
    expect(createdJson.opportunity.responsibilities).toEqual(['Design APIs', 'Write tests'])

    // 3. Eligible student cannot see draft in list or details
    currentAuthUser = { userId: eligibleUserId, lifeFlowId: 'LF-ELIG01', email: 'eligible@student.edu' }
    const draftListRes = await studentListOpps(new NextRequest('http://localhost/api/academic/placement'))
    expect(draftListRes.status).toBe(200)
    expect((await draftListRes.json()).opportunities).toHaveLength(0)

    const draftDetailRes = await studentOppDetails(
      new NextRequest(`http://localhost/api/academic/placement/${oppId}`),
      { params: Promise.resolve({ placementId: oppId }) },
    )
    expect(draftDetailRes.status).toBe(404)

    // 4. Admin publishes -> eligible student notified, ineligible student NOT notified
    const publishRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: oppId, status: 'published' }),
      }),
    )
    expect(publishRes.status).toBe(200)

    const eligNotifs = await Notification.find({ userId: eligibleUserId }).lean()
    const ineligNotifs = await Notification.find({ userId: ineligibleUserId }).lean()
    expect(eligNotifs).toHaveLength(1)
    expect(ineligNotifs).toHaveLength(0)

    const emailLogs = await NotificationLog.find({ userId: eligibleUserId, type: 'PLACEMENT_NEW_OPPORTUNITY' }).lean()
    expect(emailLogs).toHaveLength(1)

    // 5. Eligible student sees it and opens full details
    const listRes = await studentListOpps(new NextRequest('http://localhost/api/academic/placement'))
    const listJson = await listRes.json()
    expect(listJson.opportunities).toHaveLength(1)
    expect(listJson.opportunities[0]._id).toBe(oppId)

    const detailRes = await studentOppDetails(
      new NextRequest(`http://localhost/api/academic/placement/${oppId}`),
      { params: Promise.resolve({ placementId: oppId }) },
    )
    expect(detailRes.status).toBe(200)
    const detailJson = await detailRes.json()
    expect(detailJson.opportunity.applicationUrl).toBe('https://careers.acme.example/apply')
    expect(detailJson.opportunity.additionalInstructions).toBe('Bring your portfolio link.')

    // 6. Ineligible student is blocked (403) from restricted details
    currentAuthUser = { userId: ineligibleUserId, lifeFlowId: 'LF-INEL01', email: 'ineligible@student.edu' }
    const ineligListRes = await studentListOpps(new NextRequest('http://localhost/api/academic/placement'))
    expect((await ineligListRes.json()).opportunities).toHaveLength(0)

    const ineligDetailRes = await studentOppDetails(
      new NextRequest(`http://localhost/api/academic/placement/${oppId}`),
      { params: Promise.resolve({ placementId: oppId }) },
    )
    expect(ineligDetailRes.status).toBe(403)
    expect((await ineligDetailRes.json()).restricted).toBe(true)

    // 7. Eligible student tracks & confirms application -> PersonalPlacementDrive synced without duplicates
    currentAuthUser = { userId: eligibleUserId, lifeFlowId: 'LF-ELIG01', email: 'eligible@student.edu' }
    const trackRes = await studentOppAction(
      new NextRequest('http://localhost/api/academic/placement', {
        method: 'POST',
        body: JSON.stringify({ opportunityId: oppId, action: 'track' }),
      }),
    )
    expect(trackRes.status).toBe(201)

    const applyRes = await studentOppAction(
      new NextRequest('http://localhost/api/academic/placement', {
        method: 'POST',
        body: JSON.stringify({ opportunityId: oppId, action: 'apply' }),
      }),
    )
    expect(applyRes.status).toBe(201)

    const personalDrives = await PersonalPlacementDrive.find({ userId: eligibleUserId, sourceOpportunityId: oppId }).lean()
    expect(personalDrives).toHaveLength(1)
    expect(personalDrives[0].status).toBe('applied')

    // 8. Admin closes listing -> student sees closed status, personal tracker preserved
    const closeRes = await adminPatchOpp(
      new NextRequest('http://localhost/api/admin/placement/opportunities', {
        method: 'PATCH',
        body: JSON.stringify({ id: oppId, status: 'closed' }),
      }),
    )
    expect(closeRes.status).toBe(200)

    const closedDetailRes = await studentOppDetails(
      new NextRequest(`http://localhost/api/academic/placement/${oppId}`),
      { params: Promise.resolve({ placementId: oppId }) },
    )
    expect(closedDetailRes.status).toBe(200)
    expect((await closedDetailRes.json()).opportunity.status).toBe('closed')
  })
})
