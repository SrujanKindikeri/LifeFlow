import 'server-only'
import { z } from 'zod'
import { getCentralAiConfig } from '@/lib/ai/ai-config'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { callPaddleOcrService, isPaddleOcrConfigured } from './document-intelligence/ocr-client'
import { inspectPdfBuffer } from './document-intelligence/extractor'
import {
  isValidTimeHm,
  normalizeClassType,
  normalizeWeekday,
  parseTimeRange,
  timeToMinutes,
  type TimetableClassType,
} from './timetable'

export interface ExtractedTimetableDraftEntry {
  tempId: string
  dayOfWeek: number
  dayName: string
  startTime: string
  endTime: string
  subjectCode: string
  subjectName: string
  roomNumber: string
  facultyName: string
  credits: number | null
  classType: TimetableClassType
  groupCode: string
  academicTerm: string
  dateRange: string
  confidence: number
  needsReview: boolean
  reviewReason: string
}

export interface TimetableImageExtractionResult {
  aiProvider: string
  aiStatus: 'extracted' | 'needs_review' | 'failed'
  academicTerm: string
  entries: ExtractedTimetableDraftEntry[]
  warnings: string[]
  ocrTextPreview: string
}

const aiTimetableSchema = z.object({
  academicTerm: z.string().max(80).optional().default(''),
  warnings: z.array(z.string().max(300)).max(20).optional().default([]),
  entries: z
    .array(
      z.object({
        day: z.union([z.string(), z.number()]),
        startTime: z.string().max(20).optional().default(''),
        endTime: z.string().max(20).optional().default(''),
        timeRange: z.string().max(40).optional().default(''),
        subjectCode: z.string().max(32).optional().default(''),
        subjectName: z.string().max(140).optional().default(''),
        roomNumber: z.string().max(60).optional().default(''),
        facultyName: z.string().max(120).optional().default(''),
        credits: z.number().min(0).max(30).nullable().optional().default(null),
        classType: z.string().max(12).optional().default('L'),
        groupCode: z.string().max(40).optional().default(''),
        academicTerm: z.string().max(80).optional().default(''),
        dateRange: z.string().max(80).optional().default(''),
        confidence: z.number().min(0).max(1).optional().default(0.8),
        unclearReason: z.string().max(240).optional().default(''),
      }),
    )
    .max(120),
})

function tryParseJson(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1))
    }
    throw new Error('AI response was not valid JSON')
  }
}

export function normalizeExtractedTimetableEntry(
  raw: {
    day: string | number
    startTime?: string
    endTime?: string
    timeRange?: string
    subjectCode?: string
    subjectName?: string
    roomNumber?: string
    facultyName?: string
    credits?: number | null
    classType?: string
    groupCode?: string
    academicTerm?: string
    dateRange?: string
    confidence?: number
    unclearReason?: string
  },
  idx: number,
  fallbackTerm = '',
): ExtractedTimetableDraftEntry {
  const wd = normalizeWeekday(raw.day)
  let start = (raw.startTime ?? '').trim()
  let end = (raw.endTime ?? '').trim()

  if ((!isValidTimeHm(start) || !isValidTimeHm(end)) && raw.timeRange) {
    const parsed = parseTimeRange(raw.timeRange)
    if (parsed) {
      start = parsed.startTime
      end = parsed.endTime
    }
  } else if (raw.startTime && raw.endTime && (!isValidTimeHm(start) || !isValidTimeHm(end))) {
    const parsed = parseTimeRange(`${raw.startTime} - ${raw.endTime}`)
    if (parsed) {
      start = parsed.startTime
      end = parsed.endTime
    }
  }

  const reasons: string[] = []
  if (raw.unclearReason?.trim()) reasons.push(raw.unclearReason.trim())
  if (!wd) reasons.push('Day of week unclear — please verify')
  if (!isValidTimeHm(start) || !isValidTimeHm(end) || timeToMinutes(start) >= timeToMinutes(end)) {
    reasons.push('Start/end time unclear — please verify')
  }

  const code = (raw.subjectCode ?? '').trim().toUpperCase()
  const name = (raw.subjectName ?? '').trim()
  if (!code && !name) {
    reasons.push('Subject name/code missing — please fill in')
  }

  const conf = typeof raw.confidence === 'number' ? raw.confidence : 0.8
  if (conf < 0.7 && reasons.length === 0) {
    reasons.push('Low extraction confidence — please verify')
  }

  return {
    tempId: `tt_draft_${Date.now()}_${idx}`,
    dayOfWeek: wd ? wd.dayOfWeek : 1,
    dayName: wd ? wd.dayName : 'Monday',
    startTime: isValidTimeHm(start) ? start : '09:00',
    endTime: isValidTimeHm(end) ? end : '10:00',
    subjectCode: code || (name ? name.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase() : 'SUBJ'),
    subjectName: name,
    roomNumber: (raw.roomNumber ?? '').trim(),
    facultyName: (raw.facultyName ?? '').trim(),
    credits: typeof raw.credits === 'number' && Number.isFinite(raw.credits) ? raw.credits : null,
    classType: normalizeClassType(raw.classType),
    groupCode: (raw.groupCode ?? '').trim(),
    academicTerm: (raw.academicTerm ?? '').trim() || fallbackTerm,
    dateRange: (raw.dateRange ?? '').trim(),
    confidence: conf,
    needsReview: reasons.length > 0,
    reviewReason: reasons.join(' · '),
  }
}

export async function extractTimetableFromImage(params: {
  userId: string
  filename: string
  mimeType: string
  buffer: Buffer
}): Promise<TimetableImageExtractionResult> {
  const warnings: string[] = []
  let ocrText = ''
  const isPdf = params.mimeType === 'application/pdf' || params.filename.toLowerCase().endsWith('.pdf')

  if (isPdf) {
    const pdfCheck = inspectPdfBuffer(params.buffer)
    if (!pdfCheck.valid) {
      return {
        aiProvider: 'local-pdf',
        aiStatus: 'failed',
        academicTerm: '',
        entries: [],
        warnings: [pdfCheck.error || 'Invalid or encrypted PDF file.'],
        ocrTextPreview: '',
      }
    }
    ocrText = pdfCheck.text
  }

  if ((!isPdf || ocrText.trim().length < 25) && isPaddleOcrConfigured()) {
    try {
      const ocrRes = await callPaddleOcrService({
        documentId: `tt_${Date.now()}`,
        filename: params.filename,
        mimeType: params.mimeType,
        buffer: params.buffer,
      })
      if (ocrRes.ok && ocrRes.payload?.fullText) {
        ocrText = ocrRes.payload.fullText
      }
    } catch {
      warnings.push('OCR pre-pass unavailable; using direct visual extraction.')
    }
  }

  const cfg = getCentralAiConfig()
  if (!cfg.configured || (isPdf && !ocrText.trim())) {
    return {
      aiProvider: 'local-manual',
      aiStatus: 'needs_review',
      academicTerm: '',
      entries: [],
      warnings: [
        isPdf && !ocrText.trim()
          ? 'This scanned PDF had no embedded text and OCR is not configured. Your file is saved—you can add classes manually.'
          : 'AI Vision provider is not configured on this server. Your original timetable file has been saved securely—you can add classes manually below.',
      ],
      ocrTextPreview: ocrText.slice(0, 400),
    }
  }

  try {
    const prompt = [
      'Extract every class slot from this university/college timetable image (such as LPU or other university grids).',
      'Handle merged cells across time slots, multiple days, overlapping entries, and L/P/T class types.',
      'Return ONLY valid JSON matching:',
      '{',
      '  "academicTerm": "string or empty",',
      '  "warnings": ["any unreadable or ambiguous parts"],',
      '  "entries": [',
      '    {',
      '      "day": "Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday",',
      '      "startTime": "HH:MM (24h)",',
      '      "endTime": "HH:MM (24h)",',
      '      "subjectCode": "e.g. CSE101",',
      '      "subjectName": "full subject name if visible, else empty",',
      '      "roomNumber": "room/building if visible, else empty",',
      '      "facultyName": "faculty name if visible, else empty",',
      '      "classType": "L|P|T",',
      '      "groupCode": "section/group if visible, else empty",',
      '      "academicTerm": "term if visible, else empty",',
      '      "confidence": 0.0_to_1.0,',
      '      "unclearReason": "explain if any field was blurry, cropped, or ambiguous; empty if clear"',
      '    }',
      '  ]',
      '}',
      'CRITICAL: Never invent or guess missing fields. Leave missing fields as empty string and set unclearReason.',
      ocrText ? `\nOCR Text Hint:\n${ocrText.slice(0, 6000)}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const completion = await runCentralAiCompletion({
      userId: params.userId,
      operation: 'document_extraction',
      systemPrompt:
        'You are an accurate academic timetable parser. Output strictly valid JSON with no markdown prose.',
      userPrompt: prompt,
      ...(isPdf ? {} : { imageBase64: params.buffer.toString('base64'), imageMimeType: params.mimeType }),
      temperature: 0.1,
      maxTokens: 3500,
    })

    const parsedJson = tryParseJson(completion.text)
    const validated = aiTimetableSchema.safeParse(parsedJson)
    if (!validated.success) {
      return {
        aiProvider: cfg.model,
        aiStatus: 'needs_review',
        academicTerm: '',
        entries: [],
        warnings: ['AI output format needed manual review. Please add or verify your classes below.'],
        ocrTextPreview: ocrText.slice(0, 400),
      }
    }

    const fallbackTerm = validated.data.academicTerm.trim()
    const entries = validated.data.entries.map((item, idx) =>
      normalizeExtractedTimetableEntry(item, idx, fallbackTerm),
    )

    const allWarnings = [...warnings, ...validated.data.warnings]
    const hasReview = entries.some((e) => e.needsReview) || entries.length === 0

    return {
      aiProvider: cfg.model,
      aiStatus: entries.length === 0 ? 'needs_review' : hasReview ? 'needs_review' : 'extracted',
      academicTerm: fallbackTerm,
      entries,
      warnings: allWarnings,
      ocrTextPreview: ocrText.slice(0, 400),
    }
  } catch (err) {
    return {
      aiProvider: cfg.model,
      aiStatus: 'failed',
      academicTerm: '',
      entries: [],
      warnings: [
        `AI extraction could not complete automatically (${err instanceof Error ? err.message : 'unknown error'}). Your original timetable image is saved and you can add classes manually.`,
      ],
      ocrTextPreview: ocrText.slice(0, 400),
    }
  }
}
