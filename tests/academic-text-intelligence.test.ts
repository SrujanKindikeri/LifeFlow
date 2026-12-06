import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import {
  extractAcademicDocument,
  extractAcademicTextOnly,
  isExtractedTextSufficient,
} from '@/lib/academic/document-intelligence/extractor'

let mongod: MongoMemoryServer

describe('LifeFlow — Text-First AI Understanding for Academic Smart Scan', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(() => {
    vi.restoreAllMocks()
    process.env.NVIDIA_API_KEY = 'nvapi-test-key'
    process.env.NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1'
    process.env.NVIDIA_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b'
    delete process.env.PADDLE_OCR_SERVICE_URL
  })

  it('determines text sufficiency accurately', () => {
    expect(isExtractedTextSufficient('short', 0.9)).toBe(false)
    expect(isExtractedTextSufficient('A'.repeat(100), 0.4)).toBe(false)
    expect(isExtractedTextSufficient('Timing | Monday | Tuesday\n09:00-09:50 | Lecture / G:All C:CSE316 / R: 34-601 | Lecture / G:All C:INT213 / R: 34-502', 0.88)).toBe(true)
  })

  it('sends ONLY extracted text (no image_url) to Nemotron when PDF/text extraction is sufficient', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                classifications: ['attendance_report'],
                classificationConfidence: 0.94,
                fields: [
                  { targetModule: 'attendance', recordGroupKey: 'att_1', fieldName: 'subjectCode', value: 'CSE316', confidence: 0.95 },
                  { targetModule: 'attendance', recordGroupKey: 'att_1', fieldName: 'classesConducted', value: 40, confidence: 0.92 },
                  { targetModule: 'attendance', recordGroupKey: 'att_1', fieldName: 'classesAttended', value: 36, confidence: 0.92 },
                  { targetModule: 'attendance', recordGroupKey: 'att_1', fieldName: 'attendancePercentage', value: 90, confidence: 0.95 },
                  { targetModule: 'attendance', recordGroupKey: 'att_1', fieldName: 'reportingPeriod', value: 'Aug-Nov 2026', confidence: 0.88 },
                ],
              }),
            },
          },
        ],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const samplePdfText =
      'BT (Attendance Report Aug-Nov 2026 CSE316 Operating Systems Conducted: 40 Attended: 36 Attendance: 90%) Tj ET'
    const pdfBuf = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nstream\n${samplePdfText}\nendstream\n%%EOF`, 'latin1')

    const out = await extractAcademicDocument({
      documentId: 'doc_pdf_1',
      filename: 'attendance.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuf,
      institutionHint: 'Lovely Professional University',
    })

    expect(out.usedVisionFallback).toBe(false)
    expect(out.classifications).toContain('attendance_report')
    expect(out.fields.length).toBe(5)

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as {
      messages: Array<{ role: string; content: unknown }>
    }
    const userMsg = body.messages.find((m) => m.role === 'user')
    expect(typeof userMsg?.content).toBe('string')
  })

  it('processes manual/edited text directly via Nemotron for timetable, grade cards, assignments, syllabus, and exam schedules', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                classifications: ['exam_schedule', 'syllabus_document'],
                classificationConfidence: 0.91,
                fields: [
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'subjectCode', value: 'CSE316', confidence: 0.95 },
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'title', value: 'Mid Term Exam - Operating Systems', confidence: 0.93 },
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'examDate', value: '2026-10-15', confidence: 0.96 },
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'startTime', value: '09:30', confidence: 0.9 },
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'endTime', value: '12:30', confidence: 0.9 },
                  { targetModule: 'exams', recordGroupKey: 'exam_1', fieldName: 'venue', value: 'Block 34-601', confidence: 0.89 },
                ],
              }),
            },
          },
        ],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const out = await extractAcademicTextOnly({
      filename: 'pasted-exam.txt',
      text: 'CSE316 Mid Term Exam - Operating Systems on 2026-10-15 from 09:30 to 12:30 at Block 34-601.',
      institutionHint: 'Lovely Professional University',
      ocrEngine: 'manual-text',
    })

    expect(out.ocrEngine).toBe('manual-text')
    expect(out.usedVisionFallback).toBe(false)
    expect(out.extractedText).toContain('CSE316 Mid Term Exam')
    expect(out.fields.some((f) => f.fieldName === 'venue' && f.originalValue === 'Block 34-601')).toBe(true)
  })
})
