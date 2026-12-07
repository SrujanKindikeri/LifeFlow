import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { evaluatePlacementEligibility } from '@/lib/academic/placement-eligibility'
import { hasRole } from '@/lib/admin-auth'
import { notifyPlacementUsers, syncPlacementOpportunityLifecycle } from '@/lib/academic/placement-server'
import AcademicProfile from '@/models/AcademicProfile'
import Notification from '@/models/Notification'
import PlacementApplication from '@/models/PlacementApplication'
import PlacementOpportunity from '@/models/PlacementOpportunity'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('LifeFlow Centralized Placement Management System', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      PlacementOpportunity.deleteMany({}),
      PlacementApplication.deleteMany({}),
      Notification.deleteMany({}),
    ])
  })

  it('enforces RBAC separation between placement_admin, admin, and super_admin', () => {
    expect(hasRole('placement_admin', 'admin')).toBe(false)
    expect(hasRole('placement_admin', 'super_admin')).toBe(false)
    expect(hasRole('admin', 'admin')).toBe(true)
    expect(hasRole('super_admin', 'super_admin')).toBe(true)
  })

  it('evaluates eligibility deterministically and returns needs_verification when student info is missing', () => {
    const rules = {
      minCgpa: 7.5,
      eligibleDegrees: ['B.Tech'],
      eligibleBranches: ['CSE', 'IT'],
      eligibleGraduationYears: [2027],
      requiredSkills: ['TypeScript', 'React'],
      maxActiveBacklogs: 0,
    }

    // Missing CGPA and activeBacklogs -> MUST be needs_verification, never eligible
    const missingRes = evaluatePlacementEligibility(
      {
        degree: 'B.Tech',
        branch: 'CSE',
        expectedGraduationYear: 2027,
        cgpa: null,
        activeBacklogs: null,
        skills: ['TypeScript'],
        onboardingCompleted: true,
      },
      rules,
    )
    expect(missingRes.status).toBe('needs_verification')
    expect(missingRes.missingChecks.length).toBeGreaterThanOrEqual(2)
    expect(missingRes.matchedSkills).toEqual(['TypeScript'])
    expect(missingRes.missingSkills).toEqual(['React'])

    // Failing CGPA -> not_eligible
    const failRes = evaluatePlacementEligibility(
      {
        degree: 'B.Tech',
        branch: 'CSE',
        expectedGraduationYear: 2027,
        cgpa: 6.8,
        activeBacklogs: 0,
        skills: ['TypeScript', 'React'],
        onboardingCompleted: true,
      },
      rules,
    )
    expect(failRes.status).toBe('not_eligible')

    // All criteria satisfied -> eligible
    const passRes = evaluatePlacementEligibility(
      {
        degree: 'B.Tech',
        branch: 'CSE',
        expectedGraduationYear: 2027,
        cgpa: 8.4,
        activeBacklogs: 0,
        skills: ['TypeScript', 'React'],
        onboardingCompleted: true,
      },
      rules,
    )
    expect(passRes.status).toBe('eligible')
  })

  it('persists opportunities, syncs scheduled/expired lifecycle, prevents duplicate applications, and notifies eligible users', async () => {
    const user = await User.create({
      name: 'Riya Sharma',
      email: 'riya@example.com',
      passwordHash: 'hash',
      publicId: 'LF-RIYA01',
      notificationPreferences: { inApp: true },
    })

    await AcademicProfile.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      onboardingCompleted: true,
      onboardingStep: 4,
      country: 'India',
      state: 'Punjab',
      institutionType: 'private_university',
      universityName: 'Lovely Professional University',
      fullName: 'Riya Sharma',
      enrollmentNumber: '12304567',
      degree: 'B.Tech',
      department: 'CSE',
      branch: 'CSE',
      admissionYear: 2023,
      expectedGraduationYear: 2027,
      academicYear: '2026-27',
      currentSemester: 'Semester 7',
      studentStatus: 'active',
      gradingSystem: 'cgpa_10',
      maxGpaScale: 10,
      attendanceTargetPercent: 75,
    })

    const pastOpen = new Date(Date.now() - 3600_000)
    const futureDeadline = new Date(Date.now() + 5 * 86400_000)
    const opp = await PlacementOpportunity.create({
      companyName: 'Acme Cloud Corp',
      title: 'SDE Intern',
      description: 'Build cloud services.',
      location: 'Bengaluru',
      workMode: 'hybrid',
      employmentType: 'internship',
      eligibleDegrees: ['B.Tech'],
      eligibleBranches: ['CSE'],
      eligibleGraduationYears: [2027],
      applicationOpenAt: pastOpen,
      applicationDeadline: futureDeadline,
      status: 'scheduled',
      createdByAdminId: 'admin_1',
    })

    await syncPlacementOpportunityLifecycle()
    const refreshed = await PlacementOpportunity.findById(opp._id).lean()
    expect(refreshed?.status).toBe('published')

    // Notify users
    const sent = await notifyPlacementUsers({
      opportunity: opp,
      title: `New Drive: ${opp.companyName}`,
      message: `${opp.title} is open.`,
      onlyEligible: false,
    })
    expect(sent).toBe(1)
    expect(await Notification.countDocuments({ userId: user._id })).toBe(1)

    // Duplicate application prevention via unique compound index
    await PlacementApplication.syncIndexes()
    await PlacementApplication.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      opportunityId: opp._id,
      status: 'applied',
      appliedAt: new Date(),
    })

    await expect(
      PlacementApplication.create({
        userId: user._id,
        lifeFlowId: user.publicId,
        opportunityId: opp._id,
        status: 'applied',
      }),
    ).rejects.toThrow()
  })
})
