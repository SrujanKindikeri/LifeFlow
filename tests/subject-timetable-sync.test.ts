import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const mocks = vi.hoisted(() => ({
  existingSubjects: [] as Array<{
    _id: string
    userId: string
    lifeFlowId: string
    semesterId: string
    name: string
    code: string
    facultyName?: string
    credits?: number
    status?: string
  }>,
  createdSubjects: [] as Array<Record<string, unknown>>,
  updatedSubjects: [] as Array<{ filter: Record<string, unknown>; update: Record<string, unknown> }>,
  updatedTimetableEntries: [] as Array<{ filter: Record<string, unknown>; update: Record<string, unknown> }>,
}))

vi.mock('@/models/AcademicSemester', () => ({
  default: {
    findOne: vi.fn(() => ({
      select: vi.fn(() => ({
        lean: vi.fn(async () => ({ _id: 'sem-1' })),
      })),
    })),
  },
}))

vi.mock('@/models/AcademicSubject', () => ({
  default: {
    find: vi.fn(() => ({
      lean: vi.fn(async () => mocks.existingSubjects),
    })),
    create: vi.fn(async (doc: Record<string, unknown>) => {
      const id = `sub-${mocks.existingSubjects.length + mocks.createdSubjects.length + 1}`
      const saved = { _id: id, ...doc }
      mocks.createdSubjects.push(saved)
      mocks.existingSubjects.push(saved as (typeof mocks.existingSubjects)[number])
      return {
        ...saved,
        toObject: () => saved,
      }
    }),
    updateOne: vi.fn(async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      mocks.updatedSubjects.push({ filter, update })
      return { modifiedCount: 1 }
    }),
  },
}))

vi.mock('@/models/AcademicTimetableEntry', () => ({
  default: {
    updateMany: vi.fn(async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      mocks.updatedTimetableEntries.push({ filter, update })
      return { modifiedCount: 1 }
    }),
  },
}))

import {
  normalizeSubjectCode,
  normalizeSubjectName,
  syncSubjectsFromTimetableEntries,
} from '@/lib/academic/subject-sync'

describe('Automatic Subject Creation from Timetable', () => {
  beforeEach(() => {
    mocks.existingSubjects = []
    mocks.createdSubjects = []
    mocks.updatedSubjects = []
    mocks.updatedTimetableEntries = []
  })

  it('normalizes subject codes and names consistently', () => {
    expect(normalizeSubjectCode(' peps 30 ')).toBe('PEPS30')
    expect(normalizeSubjectCode('Cs-201')).toBe('CS-201')
    expect(normalizeSubjectName('  Soft   Skills  ')).toBe('soft skills')
  })

  it('creates only ONE subject when PEPS30 repeats across 5 weekdays and different times', async () => {
    const entries = [
      { subjectCode: 'PEPS30', subjectName: 'Soft Skills', facultyName: 'Dr. Rao' },
      { subjectCode: 'peps30', subjectName: 'Soft Skills' },
      { subjectCode: ' PEPS 30 ', subjectName: '  Soft  Skills  ' },
      { subjectCode: 'PEPS30', subjectName: 'Soft Skills', facultyName: 'Dr. Rao' },
      { subjectCode: 'PEPS30', subjectName: 'Soft Skills' },
    ]

    const result = await syncSubjectsFromTimetableEntries({
      userId: 'user-1',
      lifeFlowId: 'lf-1',
      semesterId: 'sem-1',
      entries,
    })

    expect(result.subjectsCreatedCount).toBe(1)
    expect(result.subjectsMatchedCount).toBe(0)
    expect(mocks.createdSubjects).toHaveLength(1)
    expect(mocks.createdSubjects[0]).toMatchObject({
      code: 'PEPS30',
      name: 'Soft Skills',
      facultyName: 'Dr. Rao',
    })
    expect(result.subjectIdByCode.get('PEPS30')).toBe('sub-1')
    expect(mocks.updatedTimetableEntries).toHaveLength(1)
    expect(mocks.updatedTimetableEntries[0].filter).toMatchObject({
      subjectCode: 'PEPS30',
      semesterId: 'sem-1',
    })
  })

  it('deduplicates re-imports by normalized code or name without overwriting manual edits', async () => {
    mocks.existingSubjects.push({
      _id: 'sub-existing',
      userId: 'user-1',
      lifeFlowId: 'lf-1',
      semesterId: 'sem-1',
      code: 'PEPS30',
      name: 'Professional Soft Skills (Edited)',
      facultyName: 'Prof. Mehta (Manual)',
    })

    const result = await syncSubjectsFromTimetableEntries({
      userId: 'user-1',
      lifeFlowId: 'lf-1',
      semesterId: 'sem-1',
      entries: [
        {
          subjectCode: ' peps 30 ',
          subjectName: 'Soft Skills',
          facultyName: 'Dr. Other',
        },
      ],
    })

    expect(result.subjectsCreatedCount).toBe(0)
    expect(result.subjectsMatchedCount).toBe(1)
    expect(result.subjectsUpdatedCount).toBe(0)
    expect(mocks.createdSubjects).toHaveLength(0)
    expect(mocks.updatedSubjects).toHaveLength(0)
    expect(result.subjectIdByCode.get('PEPS30')).toBe('sub-existing')
  })

  it('fills missing facultyName on existing subject without overwriting name', async () => {
    mocks.existingSubjects.push({
      _id: 'sub-missing-fac',
      userId: 'user-1',
      lifeFlowId: 'lf-1',
      semesterId: 'sem-1',
      code: 'PETS65',
      name: 'Aptitude Training',
    })

    const result = await syncSubjectsFromTimetableEntries({
      userId: 'user-1',
      lifeFlowId: 'lf-1',
      semesterId: 'sem-1',
      entries: [
        {
          subjectCode: 'pets65',
          subjectName: 'Aptitude Training',
          facultyName: 'Prof. Nair',
        },
      ],
    })

    expect(result.subjectsCreatedCount).toBe(0)
    expect(result.subjectsMatchedCount).toBe(1)
    expect(result.subjectsUpdatedCount).toBe(1)
    expect(mocks.updatedSubjects).toHaveLength(1)
    expect(mocks.updatedSubjects[0].update).toEqual({
      $set: { facultyName: 'Prof. Nair' },
    })
  })
})
