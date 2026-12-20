import { describe, expect, it } from 'vitest'
import { parseTimetableFromOcrText } from '@/lib/academic/timetable-ai'
import { detectTimetableConflicts } from '@/lib/academic/timetable'
import { validateVaultUploadFile } from '@/lib/vault/validation'

describe('LifeFlow — Timetable Image OCR Parser & Validation', () => {
  it('extracts LPU-style Monday-Friday timetable slots independently and omits breaks', () => {
    const sampleOcr = [
      'Monday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Tuesday',
      '12:30-13:30 Break',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Wednesday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Thursday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
      'Friday',
      '13:30-14:20 38-914 - L - PEPS30 9W056',
      '14:20-15:10 38-914 - L - PETS65 9W056',
      '15:10-16:00 38-914 - L - PECS30 9W056',
      '16:00-16:50 38-915 - L - PETS64 9W056',
    ].join('\n')

    const parsed = parseTimetableFromOcrText(sampleOcr)
    expect(parsed).toHaveLength(20)
    expect(parsed[0]).toMatchObject({
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '13:30',
      endTime: '14:20',
      roomNumber: '38-914',
      classType: 'L',
      subjectCode: 'PEPS30',
      groupCode: '9W056',
      needsReview: false,
    })
    expect(parsed[3]).toMatchObject({
      dayOfWeek: 1,
      startTime: '16:00',
      endTime: '16:50',
      roomNumber: '38-915',
      subjectCode: 'PETS64',
    })
    expect(parsed.some((e) => e.subjectName.toLowerCase().includes('break'))).toBe(false)
  })

  it('flags unclear entries, detects overlaps/duplicates, and accepts WEBP timetable uploads', () => {
    const unclear = parseTimetableFromOcrText('Monday\n09:00-10:00 ???')
    expect(unclear).toHaveLength(1)
    expect(unclear[0].needsReview).toBe(true)

    const conflicts = detectTimetableConflicts([
      {
        id: '1',
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:00',
        endTime: '10:00',
        subjectCode: 'CS101',
        classType: 'L',
      },
      {
        id: '2',
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:30',
        endTime: '10:30',
        subjectCode: 'MA101',
        classType: 'L',
      },
    ])
    expect(conflicts.overlaps).toHaveLength(1)

    // Minimal valid RIFF WEBP header
    const webpBuf = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'latin1')
    const validated = validateVaultUploadFile('timetable.webp', webpBuf, 'image/webp')
    expect(validated.extension).toBe('webp')
    expect(validated.mimeType).toBe('image/webp')
  })
})
