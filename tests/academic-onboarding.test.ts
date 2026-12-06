import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'

vi.mock('server-only', () => ({}))

const mockState = vi.hoisted(() => ({
  headersMap: new Map<string, string>(),
  cookiesMap: new Map<string, string>(),
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers(Array.from(mockState.headersMap.entries())),
  cookies: async () => ({
    get: (name: string) => {
      const val = mockState.cookiesMap.get(name)
      return val !== undefined ? { name, value: val } : undefined
    },
    getAll: () =>
      Array.from(mockState.cookiesMap.entries()).map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      mockState.cookiesMap.set(name, value)
    },
    delete: (name: string) => {
      mockState.cookiesMap.delete(name)
    },
  }),
}))

import { sealSessionData } from '@/lib/session'
import { ensureIndianInstitutionsSeeded } from '@/lib/academic/indian-institutions-seed'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import VaultDocument from '@/models/VaultDocument'

import { GET as institutionsGet, POST as institutionsPost } from '@/app/api/academic/institutions/route'
import { GET as profileGet, PUT as profilePut, PATCH as profilePatch } from '@/app/api/academic/profile/route'
import {
  GET as idCardGet,
  POST as idCardPost,
  DELETE as idCardDelete,
} from '@/app/api/academic/profile/id-card/route'

function clearAuth() {
  mockState.headersMap.clear()
  mockState.cookiesMap.clear()
}

async function setAuthUser(user: { _id: { toString(): string }; publicId: string; name: string; email: string; sessionVersion: number }) {
  clearAuth()
  const sealed = await sealSessionData({
    userId: user._id.toString(),
    lifeFlowId: user.publicId,
    name: user.name,
    email: user.email,
    sessionVersion: user.sessionVersion,
    isLoggedIn: true,
    loginAt: Date.now(),
    lastActiveAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', sealed)
  mockState.headersMap.set('x-lifeflow-platform', 'web')
}

function jsonReq(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
])

describe('LifeFlow Academic — Student Onboarding, Directory, Vault ID Card & Security', () => {
  beforeAll(async () => {
    await startDb()
    process.env.VAULT_MASTER_KEY = Buffer.alloc(32, 7).toString('base64')
  })
  afterAll(async () => {
    await stopDb()
  })
  beforeEach(async () => {
    await clearDb()
    clearAuth()
  })

  it('rejects unauthenticated access to Academic profile, directory, and ID card endpoints', async () => {
    const r1 = await profileGet()
    const r2 = await institutionsGet(new NextRequest('http://localhost:3000/api/academic/institutions'))
    const r3 = await idCardGet(new NextRequest('http://localhost:3000/api/academic/profile/id-card?side=front'))
    expect(r1.status).toBe(401)
    expect(r2.status).toBe(401)
    expect(r3.status).toBe(401)
  })

  it('searches Indian institutions, supports manual unverified entry, and prevents duplicates', async () => {
    const user = await createUser({ email: 'student1@example.com' })
    await setAuthUser(user)
    await ensureIndianInstitutionsSeeded()

    const searchRes = await institutionsGet(
      new NextRequest('http://localhost:3000/api/academic/institutions?q=Stephen&state=Delhi'),
    )
    expect(searchRes.status).toBe(200)
    const searchData = await searchRes.json()
    expect(searchData.states).toHaveLength(36)
    expect(searchData.institutions.some((i: { name: string; affiliatedUniversityName?: string }) =>
      i.name.includes("St. Stephen's College") && i.affiliatedUniversityName === 'University of Delhi',
    )).toBe(true)

    const manualPayload = {
      name: 'Sample Engineering Institute',
      type: 'affiliated_college',
      state: 'Karnataka',
      city: 'Mysuru',
      affiliatedUniversityName: 'Visvesvaraya Technological University',
    }
    const m1 = await institutionsPost(jsonReq('http://localhost:3000/api/academic/institutions', 'POST', manualPayload))
    expect(m1.status).toBe(201)
    const m1Data = await m1.json()
    expect(m1Data.institution.verificationStatus).toBe('manual_unverified')
    expect(m1Data.duplicate).toBe(false)

    // Duplicate manual entry returns existing record without creating a duplicate
    const m2 = await institutionsPost(jsonReq('http://localhost:3000/api/academic/institutions', 'POST', manualPayload))
    expect(m2.status).toBe(200)
    const m2Data = await m2.json()
    expect(m2Data.duplicate).toBe(true)
    expect(m2Data.institution._id).toBe(m1Data.institution._id)
  })

  it('supports incomplete onboarding draft recovery, completion, institution switch preservation, and graduation', async () => {
    const user = await createUser({ email: 'student2@example.com', name: 'Aarav Sharma' })
    await setAuthUser(user)

    // Save incomplete draft
    const draftRes = await profilePut(
      jsonReq('http://localhost:3000/api/academic/profile', 'PUT', {
        state: 'Maharashtra',
        universityName: 'Savitribai Phule Pune University',
        onboardingStep: 2,
        onboardingCompleted: false,
      }),
    )
    expect(draftRes.status).toBe(200)
    const draftJson = await draftRes.json()
    expect(draftJson.profile.onboardingCompleted).toBe(false)
    expect(draftJson.profile.onboardingStep).toBe(2)

    // Complete onboarding
    const completeRes = await profilePut(
      jsonReq('http://localhost:3000/api/academic/profile', 'PUT', {
        country: 'India',
        state: 'Maharashtra',
        universityName: 'Savitribai Phule Pune University',
        collegeName: 'Pune Institute of Computer Technology',
        institutionType: 'affiliated_college',
        fullName: 'Aarav Sharma',
        enrollmentNumber: '24BCE1042',
        degree: 'B.E.',
        department: 'Computer Engineering',
        admissionYear: 2024,
        expectedGraduationYear: 2028,
        academicYear: '2026-27',
        currentSemester: 'Semester 5',
        gradingSystem: 'cgpa_10',
        maxGpaScale: 10,
        attendanceTargetPercent: 75,
        onboardingStep: 4,
        onboardingCompleted: true,
      }),
    )
    expect(completeRes.status).toBe(200)
    const completeJson = await completeRes.json()
    expect(completeJson.profile.onboardingCompleted).toBe(true)
    expect(completeJson.institution).toBeTruthy()
    expect(completeJson.semester).toBeTruthy()

    // No duplicate profiles for the same user
    expect(await AcademicProfile.countDocuments({ userId: user._id })).toBe(1)

    // Changing institution without confirmation is blocked
    const unconfirmed = await profilePatch(
      jsonReq('http://localhost:3000/api/academic/profile', 'PATCH', {
        action: 'change_institution',
        confirmChange: false,
        data: { universityName: 'University of Mumbai' },
      }),
    )
    expect(unconfirmed.status).toBe(400)

    // Confirmed institution change preserves history and semesters
    const confirmed = await profilePatch(
      jsonReq('http://localhost:3000/api/academic/profile', 'PATCH', {
        action: 'change_institution',
        confirmChange: true,
        reason: 'Transfer',
        data: { universityName: 'University of Mumbai', collegeName: 'VJTI' },
      }),
    )
    expect(confirmed.status).toBe(200)
    const confirmedJson = await confirmed.json()
    expect(confirmedJson.profile.institutionHistory).toHaveLength(1)
    expect(confirmedJson.profile.institutionHistory[0].universityName).toBe('Savitribai Phule Pune University')
    expect(await AcademicSemester.countDocuments({ userId: user._id })).toBeGreaterThanOrEqual(1)

    // Mark graduated preserves records
    const gradRes = await profilePatch(
      jsonReq('http://localhost:3000/api/academic/profile', 'PATCH', { action: 'mark_graduated' }),
    )
    expect(gradRes.status).toBe(200)
    expect((await gradRes.json()).profile.studentStatus).toBe('graduated')
  })

  it('encrypts Student ID cards in Secure Document Vault, enforces cross-account isolation, and supports delete', async () => {
    const userA = await createUser({ email: 'alice@example.com' })
    const userB = await createUser({ email: 'bob@example.com' })
    await setAuthUser(userA)

    const form = new FormData()
    form.append('side', 'front')
    form.append('file', new File([VALID_PNG_BYTES], 'id-front.png', { type: 'image/png' }))
    const uploadReq = new NextRequest('http://localhost:3000/api/academic/profile/id-card', {
      method: 'POST',
      body: form,
    })
    const uploadRes = await idCardPost(uploadReq)
    expect(uploadRes.status).toBe(201)
    const uploadJson = await uploadRes.json()
    expect(uploadJson.document.tags).toContain('student-id')

    // User A can preview inline
    const previewA = await idCardGet(new NextRequest('http://localhost:3000/api/academic/profile/id-card?side=front&mode=inline'))
    expect(previewA.status).toBe(200)
    expect(previewA.headers.get('cache-control')).toContain('no-store')

    // User B cannot access User A's ID card or profile
    await setAuthUser(userB)
    const previewB = await idCardGet(new NextRequest('http://localhost:3000/api/academic/profile/id-card?side=front&mode=inline'))
    expect(previewB.status).toBe(404)

    // User A deletes ID card cleanly
    await setAuthUser(userA)
    const delRes = await idCardDelete(new NextRequest('http://localhost:3000/api/academic/profile/id-card?side=front', { method: 'DELETE' }))
    expect(delRes.status).toBe(200)
    const activeDocs = await VaultDocument.countDocuments({ userId: userA._id, deleted: false })
    expect(activeDocs).toBe(0)
  })
})
