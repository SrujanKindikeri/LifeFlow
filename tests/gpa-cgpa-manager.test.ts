import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'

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
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'
import {
  DEFAULT_GRADE_SCALE_10,
  calculateWeightedGpa,
  evaluateAcademicPassStatus,
  resolveGradeFromPercentage,
  resolvePointsFromGradeLetter,
} from '@/lib/academic/engine'
import { POST as foundationPost, PATCH as foundationPatch } from '@/app/api/academic/foundation/route'
import {
  GET as gpaGet,
  POST as gpaPost,
  PATCH as gpaPatch,
  DELETE as gpaDelete,
} from '@/app/api/academic/gpa/route'

async function asUser(user: { _id: unknown; name: string; email: string; lifeFlowId?: string }) {
  mockState.cookiesMap.clear()
  const token = await sealSessionData({
    userId: String(user._id),
    name: user.name,
    email: user.email,
    lifeFlowId: user.lifeFlowId ?? 'LF-TEST-1',
    isLoggedIn: true,
    loginAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', token)
}

function makeReq(url: string, method = 'GET', body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function verifyAcademicProfileFor(user: { _id: unknown; lifeFlowId?: string }) {
  await AcademicProfile.create({
    userId: user._id,
    lifeFlowId: user.lifeFlowId ?? 'LF-TEST-1',
    institutionName: 'Lovely Professional University',
    courseOrProgram: 'B.Tech CSE',
    academicYear: '2026-27',
    gradingSystem: 'cgpa_10',
    maxGpaScale: 10,
    verificationStatus: 'verified',
    onboardingCompleted: true,
  })
}

describe('Academic Hub — Live GPA & CGPA Manager', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
  })

  it('1-3. Converts marks to standard grades (O..E), resolves manual grades, and computes credit-weighted GPA', () => {
    expect(resolveGradeFromPercentage(95, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'O', points: 10 })
    expect(resolveGradeFromPercentage(89.5, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'A+', points: 9 })
    expect(resolveGradeFromPercentage(72, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'A', points: 8 })
    expect(resolveGradeFromPercentage(60, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'B+', points: 7 })
    expect(resolveGradeFromPercentage(55, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'B', points: 6 })
    expect(resolveGradeFromPercentage(47, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'C', points: 5 })
    expect(resolveGradeFromPercentage(42.5, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'D', points: 4 })
    expect(resolveGradeFromPercentage(39.9, DEFAULT_GRADE_SCALE_10)).toEqual({ letter: 'E', points: 0 })

    expect(resolvePointsFromGradeLetter('D', DEFAULT_GRADE_SCALE_10)).toBe(4)
    expect(resolvePointsFromGradeLetter('E', DEFAULT_GRADE_SCALE_10)).toBe(0)

    // Weighted GPA: (4*10 + 2*6) / (4+2) = 52 / 6 = 8.67 (not simple avg (10+6)/2 = 8.0)
    const calc = calculateWeightedGpa([
      { semesterId: 's1', subjectName: 'DSA', credits: 4, gradePoints: 10, gradeLetter: 'O' },
      { semesterId: 's1', subjectName: 'EVS', credits: 2, gradePoints: 6, gradeLetter: 'B' },
      { semesterId: 's1', subjectName: 'Audit', credits: 0, gradePoints: 10, gradeLetter: 'O' },
    ])
    expect(calc.totalCredits).toBe(6)
    expect(calc.gpa).toBe(8.67)
    expect(calc.subjectCount).toBe(2)

    // Empty / zero-credit safe handling
    expect(calculateWeightedGpa([])).toMatchObject({ gpa: 0, totalCredits: 0, subjectCount: 0 })
  })

  it('4. Evaluates Theory, Theory+Practical, Practical-only passing criteria and handles missing details', () => {
    expect(evaluateAcademicPassStatus(null).status).toBe('unavailable')
    expect(evaluateAcademicPassStatus({ courseType: 'theory', caObtained: 25, caMax: 30 }).status).toBe(
      'unavailable',
    )

    // Theory pass via combined MTE + ETE >= 30% & overall >= 40%
    const theoryPass = evaluateAcademicPassStatus({
      courseType: 'theory',
      caObtained: 22,
      caMax: 25,
      attendanceObtained: 5,
      attendanceMax: 5,
      mteObtained: 10,
      mteMax: 20,
      eteObtained: 12,
      eteMax: 50, // 24% ETE alone, but (10+12)/(20+50)=31.43% >= 30%, overall=49/100=49% >= 40%
    })
    expect(theoryPass.status).toBe('pass')

    // Theory + Practical fail when Practical ETE < 30%
    const tpFail = evaluateAcademicPassStatus({
      courseType: 'theory_practical',
      caObtained: 25,
      caMax: 25,
      eteObtained: 40,
      eteMax: 50,
      practicalEteObtained: 5,
      practicalEteMax: 25, // 20% < 30%
    })
    expect(tpFail.status).toBe('fail')

    // Practical-only pass
    const pracPass = evaluateAcademicPassStatus({
      courseType: 'practical',
      caObtained: 25,
      caMax: 50,
      practicalEteObtained: 20,
      practicalEteMax: 50, // 40% >= 30%, overall = 45% >= 40%
    })
    expect(pracPass.status).toBe('pass')
  })

  it('5-12. Full API lifecycle: multi-term TGPA/CGPA, edits, validation, dedup, term reset, persistence & isolation', async () => {
    const userA = await createUser({ email: 'gpa.a@lifeflow.test', name: 'Student A' })
    const userB = await createUser({ email: 'gpa.b@lifeflow.test', name: 'Student B' })
    await User.updateMany(
      {},
      { $set: { acceptedTermsVersion: CURRENT_TERMS_VERSION, acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION } },
    )
    await verifyAcademicProfileFor(userA)
    await verifyAcademicProfileFor(userB)

    await asUser(userA)

    // Add Term 1 & Term 2
    const t1Res = await foundationPost(
      makeReq('http://localhost/api/academic/foundation', 'POST', {
        entity: 'semester',
        data: { academicYear: '2026-27', name: 'Term 1', isActive: true },
      }),
    )
    expect(t1Res.status).toBe(201)
    const term1 = (await t1Res.json()).semester

    const t2Res = await foundationPost(
      makeReq('http://localhost/api/academic/foundation', 'POST', {
        entity: 'semester',
        data: { academicYear: '2026-27', name: 'Term 2', isActive: false },
      }),
    )
    expect(t2Res.status).toBe(201)
    const term2 = (await t2Res.json()).semester

    // Rename Term 2
    const renRes = await foundationPatch(
      makeReq('http://localhost/api/academic/foundation', 'PATCH', {
        entity: 'semester',
        id: term2._id,
        data: { name: 'Term 2 (Spring)' },
      }),
    )
    expect(renRes.status).toBe(200)
    expect((await renRes.json()).semester.name).toBe('Term 2 (Spring)')

    // Add subjects to Term 1 (marks-based + manual grade + duplicate lastMutationId guard)
    const s1Res = await gpaPost(
      makeReq('http://localhost/api/academic/gpa', 'POST', {
        semesterId: term1._id,
        subjectName: 'Algorithms',
        credits: 4,
        marksObtained: 92.5,
        maxMarks: 100,
        lastMutationId: 'mut-alg-1',
      }),
    )
    expect(s1Res.status).toBe(201)
    const alg = (await s1Res.json()).grade
    expect(alg.gradeLetter).toBe('O')
    expect(alg.gradePoints).toBe(10)

    // Repeat submission with same lastMutationId returns existing record
    const dupRes = await gpaPost(
      makeReq('http://localhost/api/academic/gpa', 'POST', {
        semesterId: term1._id,
        subjectName: 'Algorithms',
        credits: 4,
        marksObtained: 92.5,
        maxMarks: 100,
        lastMutationId: 'mut-alg-1',
      }),
    )
    expect(dupRes.status).toBe(200)
    expect((await dupRes.json()).deduplicated).toBe(true)

    const s2Res = await gpaPost(
      makeReq('http://localhost/api/academic/gpa', 'POST', {
        semesterId: term1._id,
        subjectName: 'Database Systems',
        credits: 3,
        gradeLetter: 'A',
      }),
    )
    expect(s2Res.status).toBe(201)
    const dbGrade = (await s2Res.json()).grade
    expect(dbGrade.gradePoints).toBe(8)

    // Invalid marks > 100 rejected
    const badRes = await gpaPost(
      makeReq('http://localhost/api/academic/gpa', 'POST', {
        semesterId: term1._id,
        subjectName: 'Bad Subject',
        credits: 3,
        marksObtained: 125,
        maxMarks: 100,
      }),
    )
    expect(badRes.status).toBe(400)

    // Add Term 2 subject
    const s3Res = await gpaPost(
      makeReq('http://localhost/api/academic/gpa', 'POST', {
        semesterId: term2._id,
        subjectName: 'Operating Systems',
        credits: 5,
        marksObtained: 84,
        maxMarks: 100,
      }),
    )
    expect(s3Res.status).toBe(201)

    // Check cumulative CGPA = (4*10 + 3*8 + 5*9) / (4+3+5) = (40+24+45)/12 = 109/12 = 9.08
    let getJson = await (await gpaGet(makeReq('http://localhost/api/academic/gpa'))).json()
    expect(getJson.overallCgpa.gpa).toBe(9.08)
    expect(getJson.overallCgpa.totalCredits).toBe(12)

    // Edit credits & marks on Database Systems -> credits 2, marks 75 (A = 8)
    const patchRes = await gpaPatch(
      makeReq('http://localhost/api/academic/gpa', 'PATCH', {
        id: dbGrade._id,
        data: { credits: 2, marksObtained: 75, maxMarks: 100 },
      }),
    )
    expect(patchRes.status).toBe(200)

    getJson = await (await gpaGet(makeReq('http://localhost/api/academic/gpa'))).json()
    // (4*10 + 2*8 + 5*9) / 11 = 101 / 11 = 9.18
    expect(getJson.overallCgpa.gpa).toBe(9.18)

    // Persistence across fresh login
    await asUser(userA)
    const afterLoginJson = await (await gpaGet(makeReq('http://localhost/api/academic/gpa'))).json()
    expect(afterLoginJson.grades.length).toBe(3)
    expect(afterLoginJson.overallCgpa.gpa).toBe(9.18)

    // Cross-user isolation: User B cannot read or mutate User A's records
    await asUser(userB)
    const bGpa = await (await gpaGet(makeReq('http://localhost/api/academic/gpa'))).json()
    expect(bGpa.grades).toHaveLength(0)

    const bPatch = await gpaPatch(
      makeReq('http://localhost/api/academic/gpa', 'PATCH', {
        id: dbGrade._id,
        data: { credits: 1 },
      }),
    )
    expect(bPatch.status).toBe(404)

    const bReset = await gpaDelete(
      makeReq(`http://localhost/api/academic/gpa?semesterId=${term1._id}&resetTerm=true`, 'DELETE'),
    )
    expect(bReset.status).toBe(404)

    // User A removes one subject and resets Term 1
    await asUser(userA)
    const delOne = await gpaDelete(makeReq(`http://localhost/api/academic/gpa?id=${dbGrade._id}`, 'DELETE'))
    expect(delOne.status).toBe(200)

    const resetRes = await gpaDelete(
      makeReq(`http://localhost/api/academic/gpa?semesterId=${term1._id}&resetTerm=true`, 'DELETE'),
    )
    expect(resetRes.status).toBe(200)
    expect((await resetRes.json()).deletedCount).toBe(1)

    const finalJson = await (await gpaGet(makeReq('http://localhost/api/academic/gpa'))).json()
    expect(finalJson.grades).toHaveLength(1)
    expect(finalJson.overallCgpa.gpa).toBe(9)
  })
})
