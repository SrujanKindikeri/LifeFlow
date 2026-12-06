import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { deterministicExtractFields, classifyDocumentFromText } from '@/lib/academic/document-intelligence/extractor'
import { validateExtractedBatchFields } from '@/lib/academic/document-intelligence/validator'
import { detectTimetableConflicts, parseLpuTimetableCell, parseTimeRange } from '@/lib/academic/timetable'
import { clearSemesterTimetable, createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AcademicSemester from '@/models/AcademicSemester'
import CalendarEvent from '@/models/CalendarEvent'
import type { IExtractedAcademicField } from '@/models/AcademicImportBatch'

let mongod: MongoMemoryServer

// Realistic 23-entry LPU Timetable (Mon: 4, Tue: 5, Wed: 4, Thu: 5, Fri: 5, Sat: 0, Sun: 0)
// Includes consecutive 50-min periods with same subject & room, L/P types, G:All/G:1/G:2, and R:34-xxx
const LPU_23_ENTRY_SPATIAL_TABLE = [
  'Lovely Professional University - Class Timetable',
  'Timing | Monday | Tuesday | Wednesday | Thursday | Friday | Saturday | Sunday',
  '09:00-09:50 | Lecture / G:All C:CSE316 / R: 34-601 | Lecture / G:All C:INT213 / R: 34-502 | Lecture / G:All C:CSE316 / R: 34-601 | Lecture / G:All C:MTH174 / R: 38-204 | Lecture / G:All C:CSE322 / R: 34-603 | - | -',
  '09:50-10:40 | Lecture / G:All C:CSE316 / R: 34-601 | Lecture / G:All C:INT213 / R: 34-502 | Lecture / G:All C:MTH174 / R: 38-204 | Lecture / G:All C:CSE322 / R: 34-603 | Lecture / G:All C:CSE316 / R: 34-601 | - | -',
  '11:00-11:50 | Practical / G:1 C:CSE316 / R: 34-602 | Lecture / G:All C:PEL130 / R: 28-105 | Practical / G:1 C:INT213 / R: 34-505 | Lecture / G:All C:PEA305 / R: 34-401 | Lecture / G:All C:MTH174 / R: 38-204 | - | -',
  '11:50-12:40 | Practical / G:1 C:CSE316 / R: 34-602 | Lecture / G:All C:MTH174 / R: 38-204 | Practical / G:1 C:INT213 / R: 34-505 | Practical / G:2 C:CSE322 / R: 34-604 | Lecture / G:All C:PEL130 / R: 28-105 | - | -',
  '02:00 PM-02:50 PM | - | Lecture / G:All C:PEA305 / R: 34-401 | - | Practical / G:2 C:CSE322 / R: 34-604 | Lecture / G:All C:INT213 / R: 34-502 | - | -',
].join('\n')

function groupTimetableFields(fields: IExtractedAcademicField[]) {
  const byGroup = new Map<string, IExtractedAcademicField[]>()
  for (const f of fields) {
    if (f.targetModule !== 'timetable') continue
    const arr = byGroup.get(f.recordGroupKey) ?? []
    arr.push(f)
    byGroup.set(f.recordGroupKey, arr)
  }
  return Array.from(byGroup.values()).map((grp) => {
    const get = (name: string) => {
      const f = grp.find((x) => x.fieldName === name)
      return f ? String(f.originalValue) : undefined
    }
    return {
      dayOfWeek: get('dayOfWeek')!,
      startTime: get('startTime')!,
      endTime: get('endTime')!,
      subjectCode: get('subjectCode')!,
      roomNumber: get('roomNumber'),
      classType: get('classType') || 'L',
      groupCode: get('groupCode'),
      sourceText: grp[0]?.sourceText,
      confidence: grp[0]?.confidence ?? 0.85,
    }
  })
}

describe('LifeFlow Academic Timetable Smart Scan & Calendar Integration', () => {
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
      AcademicTimetableEntry.deleteMany({}),
      AcademicSemester.deleteMany({}),
      CalendarEvent.deleteMany({}),
    ])
  })

  it('parses LPU time ranges and cell formats without confusing room, group, or subject codes', () => {
    expect(parseTimeRange('09-10 AM')).toEqual({ startTime: '09:00', endTime: '10:00' })
    expect(parseTimeRange('12-01 PM')).toEqual({ startTime: '12:00', endTime: '13:00' })
    expect(parseTimeRange('02:00 PM - 02:50 PM')).toEqual({ startTime: '14:00', endTime: '14:50' })

    const lec = parseLpuTimetableCell('Lecture / G:All C:CSE316 / R: 34-601')
    expect(lec).toEqual({
      classType: 'L',
      groupCode: 'All',
      subjectCode: 'CSE316',
      roomNumber: '34-601',
    })

    const prac = parseLpuTimetableCell('Practical / G:1 C:CSE316 / R: 34-602')
    expect(prac).toEqual({
      classType: 'P',
      groupCode: '1',
      subjectCode: 'CSE316',
      roomNumber: '34-602',
    })
  })

  it('extracts all 23 LPU timetable entries with exact weekday counts and preserves consecutive 50-min periods', () => {
    const cls = classifyDocumentFromText(LPU_23_ENTRY_SPATIAL_TABLE, 'lpu-timetable.png')
    expect(cls.classifications).toContain('academic_timetable')

    const rawFields = deterministicExtractFields(LPU_23_ENTRY_SPATIAL_TABLE, cls.classifications, 1)
    const batchFields: IExtractedAcademicField[] = rawFields.map((f, idx) => ({
      fieldId: `f_${idx}`,
      documentId: 'doc_lpu_1',
      sourceFilename: 'lpu-timetable.png',
      pageNumber: f.pageNumber ?? 1,
      sourceText: f.sourceText,
      targetModule: f.targetModule,
      recordGroupKey: f.recordGroupKey,
      fieldName: f.fieldName,
      originalValue: f.originalValue,
      confidence: f.confidence,
      validationStatus: 'valid',
      approvalStatus: 'pending',
    }))

    const validated = validateExtractedBatchFields(batchFields, {
      existingSubjectCodes: new Set(),
      maxGpaScale: 10,
      minAttendanceTarget: 75,
    })

    // No invalid fields, duplicates, or false overlaps on consecutive 50-min slots
    expect(validated.conflicts).toHaveLength(0)
    expect(validated.fields.some((f) => f.validationStatus === 'invalid')).toBe(false)

    const slots = groupTimetableFields(validated.fields)
    expect(slots).toHaveLength(23)

    const byDay = (day: string) => slots.filter((s) => s.dayOfWeek === day)
    expect(byDay('Monday')).toHaveLength(4)
    expect(byDay('Tuesday')).toHaveLength(5)
    expect(byDay('Wednesday')).toHaveLength(4)
    expect(byDay('Thursday')).toHaveLength(5)
    expect(byDay('Friday')).toHaveLength(5)
    expect(byDay('Saturday')).toHaveLength(0)
    expect(byDay('Sunday')).toHaveLength(0)

    // Consecutive 50-min periods on Monday (CSE316 in 34-601 at 09:00-09:50 & 09:50-10:40) are NOT merged
    const monCse = byDay('Monday').filter((s) => s.subjectCode === 'CSE316' && s.classType === 'L')
    expect(monCse).toHaveLength(2)
    expect(monCse.map((s) => `${s.startTime}-${s.endTime}`)).toEqual(['09:00-09:50', '09:50-10:40'])
  })

  it('detects overlapping classes and duplicate entries without flagging consecutive periods', () => {
    const slots = [
      { dayOfWeek: 1, dayName: 'Monday', startTime: '09:00', endTime: '09:50', subjectCode: 'CSE316', roomNumber: '34-601', classType: 'L' as const, groupCode: 'All' },
      // Legitimate consecutive period
      { dayOfWeek: 1, dayName: 'Monday', startTime: '09:50', endTime: '10:40', subjectCode: 'CSE316', roomNumber: '34-601', classType: 'L' as const, groupCode: 'All' },
      // Overlapping class on Monday
      { dayOfWeek: 1, dayName: 'Monday', startTime: '09:30', endTime: '10:20', subjectCode: 'MTH174', roomNumber: '38-204', classType: 'L' as const, groupCode: 'All' },
      // Exact duplicate of first period
      { dayOfWeek: 1, dayName: 'Monday', startTime: '09:00', endTime: '09:50', subjectCode: 'CSE316', roomNumber: '34-601', classType: 'L' as const, groupCode: 'All' },
    ]
    const res = detectTimetableConflicts(slots)
    expect(res.duplicates).toHaveLength(1)
    expect(res.overlaps.length).toBeGreaterThanOrEqual(2)
  })

  it('persists 23 timetable entries + LifeFlow Calendar class events, prevents duplicates, and supports replacement without touching personal events', async () => {
    const userId = new mongoose.Types.ObjectId().toString()
    const sem = await AcademicSemester.create({
      userId,
      lifeFlowId: 'LF-TEST-1',
      academicYear: '2026-27',
      name: 'Autumn 2026',
      startDate: '2026-08-03',
      endDate: '2026-12-18',
      isActive: true,
    })

    // Existing personal calendar event must remain untouched
    await CalendarEvent.create({
      userId,
      lifeFlowId: 'LF-TEST-1',
      title: 'Dentist Appointment',
      category: 'personal',
      startAt: new Date('2026-12-07T10:00:00Z'),
      endAt: new Date('2026-12-07T11:00:00Z'),
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      startTime: '15:30',
      endTime: '16:30',
      allDay: false,
      timezone: 'Asia/Kolkata',
    })

    const rawFields = deterministicExtractFields(LPU_23_ENTRY_SPATIAL_TABLE, ['academic_timetable'], 1)
    const slots = groupTimetableFields(
      rawFields.map((f, idx) => ({
        fieldId: `f_${idx}`,
        documentId: 'doc_lpu_1',
        sourceFilename: 'lpu-timetable.png',
        pageNumber: 1,
        sourceText: f.sourceText,
        targetModule: f.targetModule,
        recordGroupKey: f.recordGroupKey,
        fieldName: f.fieldName,
        originalValue: f.originalValue,
        confidence: f.confidence,
        validationStatus: 'valid',
        approvalStatus: 'approved',
      })),
    )

    for (const s of slots) {
      const created = await createTimetableEntryWithCalendar({
        userId,
        lifeFlowId: 'LF-TEST-1',
        semesterId: sem._id.toString(),
        ...s,
        sourceDocumentId: 'doc_lpu_1',
        sourceFilename: 'lpu-timetable.png',
      })
      expect(created.created).toBe(true)
    }

    expect(await AcademicTimetableEntry.countDocuments({ userId })).toBe(23)
    expect(await CalendarEvent.countDocuments({ userId, category: 'class' })).toBe(23)
    expect(await CalendarEvent.countDocuments({ userId, category: 'personal' })).toBe(1)

    // Repeated upload of same slots must skip duplicates
    const dupRes = await createTimetableEntryWithCalendar({
      userId,
      lifeFlowId: 'LF-TEST-1',
      semesterId: sem._id.toString(),
      ...slots[0],
    })
    expect(dupRes.skippedDuplicate).toBe(true)
    expect(await AcademicTimetableEntry.countDocuments({ userId })).toBe(23)

    // Replace timetable clears class events & timetable entries, preserving personal events
    const cleared = await clearSemesterTimetable({ userId, semesterId: sem._id.toString() })
    expect(cleared).toBe(23)
    expect(await AcademicTimetableEntry.countDocuments({ userId })).toBe(0)
    expect(await CalendarEvent.countDocuments({ userId, category: 'class' })).toBe(0)
    expect(await CalendarEvent.countDocuments({ userId, category: 'personal' })).toBe(1)
  })
})
