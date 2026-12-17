import 'server-only'
import { z } from 'zod'
import { getCentralAiConfig } from '@/lib/ai/ai-config'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { isValidTimeHm, parseTimeRange, timeToMinutes } from './timetable'

export interface ExtractedExamDraft {
  tempId: string
  subjectCode: string
  subjectName: string
  examName: string
  date: string
  startTime: string
  endTime: string
  durationMinutes: number
  roomNumber: string
  examType: 'internal' | 'semester' | 'competitive' | 'certification' | 'midterm' | 'final' | 'quiz' | 'practical' | 'viva' | 'entrance' | 'other'
  examTypeLabel: string
  examCategory: 'regular' | 'reappear' | 'improvement' | 'backlog' | 'other'
  eligibilityStatus: 'allowed' | 'not_allowed' | 'awaited' | 'unknown'
  eligibilitySource: string
  instructionStatus: 'available' | 'awaited'
  instructions: string
  confidence: number
  needsReview: boolean
  reviewReason: string
}

const aiExamSchema = z.object({
  warnings: z.array(z.string().max(300)).max(20).optional().default([]),
  exams: z
    .array(
      z.object({
        subjectCode: z.string().max(32).optional().default(''),
        subjectName: z.string().max(140).optional().default(''),
        examName: z.string().max(160).optional().default(''),
        date: z.string().max(40).optional().default(''),
        startTime: z.string().max(20).optional().default(''),
        endTime: z.string().max(20).optional().default(''),
        timeRange: z.string().max(40).optional().default(''),
        roomNumber: z.string().max(120).optional().default(''),
        examTypeLabel: z.string().max(100).optional().default(''),
        examCategory: z.string().max(40).optional().default('regular'),
        eligibilityStatus: z.string().max(40).optional().default('unknown'),
        instructionStatus: z.string().max(40).optional().default('available'),
        instructions: z.string().max(1500).optional().default(''),
        confidence: z.number().min(0).max(1).optional().default(0.85),
        unclearReason: z.string().max(240).optional().default(''),
      }),
    )
    .max(60),
})

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
}

export function normalizeExamDate(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s

  const dmySlash = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/)
  if (dmySlash) {
    const dd = dmySlash[1].padStart(2, '0')
    const mm = dmySlash[2].padStart(2, '0')
    return `${dmySlash[3]}-${mm}-${dd}`
  }

  const dMonY = s.match(/^(\d{1,2})[\s\-\/]([A-Za-z]+)[\s\-\/](\d{4})$/)
  if (dMonY) {
    const mm = MONTHS[dMonY[2].toLowerCase()]
    if (mm) return `${dMonY[3]}-${mm}-${dMonY[1].padStart(2, '0')}`
  }

  const monDY = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/)
  if (monDY) {
    const mm = MONTHS[monDY[1].toLowerCase()]
    if (mm) return `${monDY[3]}-${mm}-${monDY[2].padStart(2, '0')}`
  }

  return null
}

function mapExamType(label: string): ExtractedExamDraft['examType'] {
  const low = label.toLowerCase()
  if (low.includes('practical') || low.includes('lab')) return 'practical'
  if (low.includes('viva')) return 'viva'
  if (low.includes('mid')) return 'midterm'
  if (low.includes('end') || low.includes('final')) return 'final'
  if (low.includes('quiz')) return 'quiz'
  if (low.includes('internal')) return 'internal'
  if (low.includes('semester')) return 'semester'
  return 'other'
}

function mapExamCategory(raw: string): ExtractedExamDraft['examCategory'] {
  const low = raw.toLowerCase()
  if (low.includes('reappear') || low.includes('re-appear')) return 'reappear'
  if (low.includes('improve')) return 'improvement'
  if (low.includes('backlog')) return 'backlog'
  if (low.includes('regular')) return 'regular'
  return 'other'
}

function mapEligibilityStatus(raw: string): ExtractedExamDraft['eligibilityStatus'] {
  const low = raw.toLowerCase()
  if (low.includes('not allowed') || low.includes('not_allowed') || low.includes('detained') || low.includes('ineligible')) {
    return 'not_allowed'
  }
  if (low.includes('await') || low.includes('pending')) return 'awaited'
  if (low.includes('allowed') || low.includes('eligible')) return 'allowed'
  return 'unknown'
}

function normalizeExamItem(
  raw: z.infer<typeof aiExamSchema>['exams'][number],
  idx: number,
): ExtractedExamDraft {
  const dateYmd = normalizeExamDate(raw.date)
  let start = raw.startTime.trim()
  let end = raw.endTime.trim()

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
  if (!dateYmd) reasons.push('Exam date unclear — please verify')
  if (!isValidTimeHm(start)) reasons.push('Start time unclear — please verify')

  const code = raw.subjectCode.trim().toUpperCase()
  const subName = raw.subjectName.trim()
  if (!code && !subName) reasons.push('Subject code/name missing')

  const validStart = isValidTimeHm(start) ? start : ''
  const validEnd = isValidTimeHm(end) ? end : ''
  const durationMinutes =
    validStart && validEnd && timeToMinutes(validEnd) > timeToMinutes(validStart)
      ? timeToMinutes(validEnd) - timeToMinutes(validStart)
      : 120

  const typeLabel = raw.examTypeLabel.trim()
  const instr = raw.instructions.trim()
  const instrStatus: 'available' | 'awaited' =
    raw.instructionStatus.toLowerCase().includes('await') || (!instr && raw.instructionStatus.toLowerCase().includes('pending'))
      ? 'awaited'
      : instr
        ? 'available'
        : 'awaited'

  const elig = mapEligibilityStatus(raw.eligibilityStatus)
  const examName =
    raw.examName.trim() ||
    [code, subName, typeLabel].filter(Boolean).join(' — ') ||
    'Scheduled Examination'

  return {
    tempId: `ex_draft_${Date.now()}_${idx}`,
    subjectCode: code,
    subjectName: subName,
    examName,
    date: dateYmd ?? '',
    startTime: validStart,
    endTime: validEnd,
    durationMinutes,
    roomNumber: raw.roomNumber.trim(),
    examType: mapExamType(typeLabel || examName),
    examTypeLabel: typeLabel,
    examCategory: mapExamCategory(raw.examCategory),
    eligibilityStatus: elig,
    eligibilitySource: elig === 'unknown' ? '' : 'Imported schedule',
    instructionStatus: instrStatus,
    instructions: instr,
    confidence: raw.confidence,
    needsReview: reasons.length > 0 || raw.confidence < 0.7,
    reviewReason: reasons.join(' · '),
  }
}

/**
 * Deterministic fallback parser for structured / line-based university exam schedules.
 * Never invents missing subject names, rooms, dates, or instructions.
 */
export function parseExamScheduleDeterministic(rawText: string): ExtractedExamDraft[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 6)

  const results: ExtractedExamDraft[] = []
  const reportingInstrMatch = rawText.match(
    /Report\s+30\s+minutes\s+before\s+the\s+start\s+of\s+exam[^.\n]*\.?/i,
  )
  const sharedReportingInstr = reportingInstrMatch ? reportingInstrMatch[0].trim() : ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const codeMatch = line.match(/\b([A-Z]{2,5}\d{3,4}[A-Z]?)\b/)
    const dateMatch = line.match(
      /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\b/,
    )
    if (!codeMatch && !dateMatch) continue

    const timeRangeMatch = line.match(
      /\b(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?\s*[-–—to]+\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\b/i,
    )
    const roomMatch = line.match(/\b(?:Room|Venue|Hall|Block)?\s*([0-9]{2,3}-[0-9]{2,4}[A-Z]?|Block-[A-Z0-9-]+)\b/i)
    const isNotAllowed = /\b(not\s+allowed|detained|ineligible)\b/i.test(line)
    const isAwaited = /\bawaited\b/i.test(line)
    const isReappear = /\breappear\b/i.test(line)
    const isPractical = /\bpractical\b/i.test(line)
    const isTheory = /\btheory\b/i.test(line)

    const typeLabel = isPractical
      ? 'Practical End Term'
      : isTheory
        ? 'Theory End Term'
        : /\bmid\s*term\b/i.test(line)
          ? 'Mid Term'
          : ''

    results.push(
      normalizeExamItem(
        {
          subjectCode: codeMatch ? codeMatch[1] : '',
          subjectName: '',
          examName: '',
          date: dateMatch ? dateMatch[1] : '',
          startTime: '',
          endTime: '',
          timeRange: timeRangeMatch ? timeRangeMatch[1].replace(/\bto\b/i, '-') : '',
          roomNumber: roomMatch ? roomMatch[1] : '',
          examTypeLabel: typeLabel,
          examCategory: isReappear ? 'reappear' : 'regular',
          eligibilityStatus: isNotAllowed ? 'not_allowed' : isAwaited ? 'awaited' : 'unknown',
          instructionStatus: isAwaited && !sharedReportingInstr ? 'awaited' : sharedReportingInstr ? 'available' : 'awaited',
          instructions: sharedReportingInstr,
          confidence: 0.78,
          unclearReason: '',
        },
        results.length,
      ),
    )
  }

  return results
}

function tryParseJson(raw: string): unknown {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) {
    return JSON.parse(cleaned.slice(start, end + 1))
  }
  return JSON.parse(cleaned)
}

export async function extractExamsFromText(params: {
  userId: string
  rawText: string
}): Promise<{ exams: ExtractedExamDraft[]; warnings: string[]; provider: string }> {
  const cfg = getCentralAiConfig()
  if (!cfg.configured) {
    const fallback = parseExamScheduleDeterministic(params.rawText)
    return {
      exams: fallback,
      warnings:
        fallback.length > 0
          ? ['Parsed using local deterministic schedule parser. Please review all fields before importing.']
          : ['No exam entries detected automatically. You can add them manually.'],
      provider: 'local-deterministic',
    }
  }

  try {
    const prompt = [
      'Extract all examination schedule entries from the supplied text.',
      'Return ONLY valid JSON matching:',
      '{',
      '  "warnings": ["any ambiguous or missing details"],',
      '  "exams": [',
      '    {',
      '      "subjectCode": "e.g. CSD401",',
      '      "subjectName": "subject name if present else empty string",',
      '      "examName": "exam title if present else empty string",',
      '      "date": "YYYY-MM-DD",',
      '      "startTime": "HH:MM (24h)",',
      '      "endTime": "HH:MM (24h)",',
      '      "roomNumber": "room/venue if present else empty string",',
      '      "examTypeLabel": "e.g. Practical End Term, Theory End Term",',
      '      "examCategory": "regular|reappear|improvement|backlog|other",',
      '      "eligibilityStatus": "not_allowed|allowed|awaited|unknown",',
      '      "instructionStatus": "available|awaited",',
      '      "instructions": "exact instructions if present else empty string",',
      '      "confidence": 0.0_to_1.0,',
      '      "unclearReason": "empty if clear, else explain uncertainty"',
      '    }',
      '  ]',
      '}',
      'CRITICAL: Never invent missing subject names, rooms, dates, eligibility, or instructions. Leave missing fields empty.',
      `\nExam Schedule Text:\n"""\n${params.rawText.slice(0, 16_000)}\n"""`,
    ].join('\n')

    const completion = await runCentralAiCompletion({
      userId: params.userId,
      operation: 'document_extraction',
      systemPrompt: 'You are an accurate academic exam schedule parser. Output strictly valid JSON.',
      userPrompt: prompt,
      temperature: 0.1,
      maxTokens: 3500,
    })

    const parsed = aiExamSchema.safeParse(tryParseJson(completion.text))
    if (!parsed.success) {
      const fallback = parseExamScheduleDeterministic(params.rawText)
      return {
        exams: fallback,
        warnings: ['AI output needed review; used fallback parser. Verify fields before importing.'],
        provider: 'fallback',
      }
    }

    return {
      exams: parsed.data.exams.map((item, idx) => normalizeExamItem(item, idx)),
      warnings: parsed.data.warnings,
      provider: cfg.model,
    }
  } catch {
    const fallback = parseExamScheduleDeterministic(params.rawText)
    return {
      exams: fallback,
      warnings: ['AI parser unavailable; used deterministic parser. Verify fields before importing.'],
      provider: 'local-deterministic',
    }
  }
}
