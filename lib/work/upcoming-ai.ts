import { getCentralAiConfig } from '@/lib/ai/ai-config'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'

export type UpcomingParsedIntent = 'expected_earning' | 'upcoming_duty' | 'ambiguous'

export interface UpcomingEarningPreview {
  type: 'expected_earning'
  amount: number | null
  currency: string
  sourceName: string
  expectedDate: string | null // YYYY-MM-DD
  description: string
  reminderTiming: 'same_day' | '1_day_before' | 'custom' | 'none'
  reminderTime: string
}

export interface UpcomingDutyPreview {
  type: 'upcoming_duty'
  title: string
  description: string
  scheduledDate: string | null // YYYY-MM-DD
  startTime: string | null // HH:mm
  endTime: string | null // HH:mm
  location: string
  priority: 'low' | 'medium' | 'high' | 'urgent'
  recurrence: 'none' | 'weekly'
  reminderTiming: '15_min_before' | '1_hour_before' | '1_day_before' | 'custom' | 'none'
}

export interface UpcomingAiParseResult {
  intent: UpcomingParsedIntent
  needsClarification: boolean
  clarificationQuestion: string | null
  missingFields: string[]
  preview: UpcomingEarningPreview | UpcomingDutyPreview | null
  aiUsed: boolean
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thurs: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
}

export function getTodayDateInTimezone(now: Date, timezone = 'UTC'): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    return fmt.format(now) // YYYY-MM-DD
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

export function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days))
  return dt.toISOString().slice(0, 10)
}

function getWeekdayOfYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay()
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function parseDateFromNaturalText(text: string, baseYmd: string): string | null {
  const lower = text.toLowerCase()

  const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/)
  if (isoMatch) return isoMatch[1]

  if (/\btoday\b/.test(lower)) return baseYmd
  if (/\btomorrow\b/.test(lower)) return addDaysToYmd(baseYmd, 1)
  if (/\byesterday\b/.test(lower)) return addDaysToYmd(baseYmd, -1)

  const monthNames = Object.keys(MONTHS).join('|')
  const mdRegex = new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i')
  const mdMatch = text.match(mdRegex)
  if (mdMatch) {
    const month = MONTHS[mdMatch[1].toLowerCase()]
    const day = Number(mdMatch[2])
    const baseYear = Number(baseYmd.slice(0, 4))
    let year = mdMatch[3] ? Number(mdMatch[3]) : baseYear
    if (month && day >= 1 && day <= 31) {
      let candidate = formatYmd(year, month, day)
      if (!mdMatch[3] && candidate < baseYmd) {
        year += 1
        candidate = formatYmd(year, month, day)
      }
      return candidate
    }
  }

  const dmRegex = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:,?\\s*(\\d{4}))?\\b`, 'i')
  const dmMatch = text.match(dmRegex)
  if (dmMatch) {
    const day = Number(dmMatch[1])
    const month = MONTHS[dmMatch[2].toLowerCase()]
    const baseYear = Number(baseYmd.slice(0, 4))
    let year = dmMatch[3] ? Number(dmMatch[3]) : baseYear
    if (month && day >= 1 && day <= 31) {
      let candidate = formatYmd(year, month, day)
      if (!dmMatch[3] && candidate < baseYmd) {
        year += 1
        candidate = formatYmd(year, month, day)
      }
      return candidate
    }
  }

  const wdNames = Object.keys(WEEKDAYS).join('|')
  const wdRegex = new RegExp(`\\b(?:(next|this|every)\\s+)?(${wdNames})\\b`, 'i')
  const wdMatch = text.match(wdRegex)
  if (wdMatch) {
    const qualifier = (wdMatch[1] ?? '').toLowerCase()
    const targetDow = WEEKDAYS[wdMatch[2].toLowerCase()]
    if (typeof targetDow === 'number') {
      const currentDow = getWeekdayOfYmd(baseYmd)
      let diff = (targetDow - currentDow + 7) % 7
      if (qualifier === 'next') {
        diff = diff === 0 ? 7 : diff + (targetDow <= currentDow ? 0 : 7)
        if (diff <= 0) diff += 7
      } else if (diff === 0) {
        diff = qualifier === 'this' ? 0 : 7
      }
      return addDaysToYmd(baseYmd, diff)
    }
  }

  return null
}

export function parseTimeRangeFromNaturalText(text: string): {
  startTime: string | null
  endTime: string | null
} {
  const to24h = (hourRaw: number, minRaw: number, ampm?: string): string | null => {
    let h = hourRaw
    const m = minRaw
    if (m < 0 || m > 59) return null
    if (ampm) {
      const ap = ampm.toLowerCase()
      if (ap === 'pm' && h < 12) h += 12
      if (ap === 'am' && h === 12) h = 0
    }
    if (h < 0 || h > 23) return null
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }

  const addOneHour = (hhmm: string): string => {
    const [h, m] = hhmm.split(':').map(Number)
    const nextH = (h + 1) % 24
    return `${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }

  const rangeMatch = text.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i,
  )
  if (rangeMatch) {
    const endAp = rangeMatch[6]
    const startAp = rangeMatch[3] || endAp
    const start = to24h(Number(rangeMatch[1]), Number(rangeMatch[2] ?? '0'), startAp)
    const end = to24h(Number(rangeMatch[4]), Number(rangeMatch[5] ?? '0'), endAp)
    if (start && end) return { startTime: start, endTime: end }
  }

  const singleAmPm = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
  if (singleAmPm) {
    const start = to24h(Number(singleAmPm[1]), Number(singleAmPm[2] ?? '0'), singleAmPm[3])
    if (start) return { startTime: start, endTime: addOneHour(start) }
  }

  const time24 = text.match(/\b(?:at\s+)(\d{1,2}):(\d{2})\b/i)
  if (time24) {
    const start = to24h(Number(time24[1]), Number(time24[2]))
    if (start) return { startTime: start, endTime: addOneHour(start) }
  }

  return { startTime: null, endTime: null }
}

export function parseAmountFromNaturalText(
  text: string,
  defaultCurrency = 'INR',
): { amount: number | null; currency: string } {
  const rupeeMatch = text.match(/(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i)
  if (rupeeMatch) {
    const n = Number(rupeeMatch[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) return { amount: n, currency: 'INR' }
  }

  const usdMatch = text.match(/(?:\$|usd)\s*([\d,]+(?:\.\d{1,2})?)/i)
  if (usdMatch) {
    const n = Number(usdMatch[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) return { amount: n, currency: 'USD' }
  }

  const eurMatch = text.match(/(?:€|eur)\s*([\d,]+(?:\.\d{1,2})?)/i)
  if (eurMatch) {
    const n = Number(eurMatch[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) return { amount: n, currency: 'EUR' }
  }

  const suffixMatch = text.match(/\b([\d,]+(?:\.\d{1,2})?)\s*(?:rupees|inr|rs|dollars|usd)\b/i)
  if (suffixMatch) {
    const n = Number(suffixMatch[1].replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) {
      return {
        amount: n,
        currency: /dollar|usd/i.test(suffixMatch[0]) ? 'USD' : 'INR',
      }
    }
  }

  return { amount: null, currency: defaultCurrency || 'INR' }
}

function deterministicParse(params: {
  message: string
  baseYmd: string
  currency: string
}): UpcomingAiParseResult {
  const text = params.message.trim()
  const lower = text.toLowerCase()

  const { amount, currency } = parseAmountFromNaturalText(text, params.currency)
  const parsedDate = parseDateFromNaturalText(text, params.baseYmd)
  const { startTime, endTime } = parseTimeRangeFromNaturalText(text)
  const isRecurringWeekly = /\bevery\s+(?:sunday|sun|monday|mon|tuesday|tue|tues|wednesday|wed|thursday|thu|thurs|friday|fri|saturday|sat)\b/i.test(
    text,
  )

  const looksLikeEarning =
    amount !== null ||
    /\b(expect|expecting|earning|earnings|payment|pay|salary|invoice|freelance|client|from\s+[A-Z]|receive|receivable)\b/i.test(
      text,
    )
  const looksLikeDuty =
    /\b(duty|shift|meeting|appointment|remind\s+me|schedule|work\s+duty|call|session|standup)\b/i.test(
      lower,
    ) || Boolean(startTime)

  if (looksLikeEarning && (!looksLikeDuty || amount !== null)) {
    const fromMatch = text.match(/\bfrom\s+([A-Za-z][A-Za-z0-9\s.&'-]{1,40}?)(?:\s+(?:on|next|tomorrow|today|for|at|before|by|expected)\b|[.,!?]|$)/i)
    const freelanceMatch = text.match(/\b(freelance[^,.\n]{0,40})/i)
    const sourceName =
      fromMatch?.[1]?.trim() ||
      (freelanceMatch ? 'Freelance Client' : '') ||
      'Expected Payment'

    const missingFields: string[] = []
    if (amount === null) missingFields.push('amount')
    if (!parsedDate) missingFields.push('expectedDate')

    const clarificationParts: string[] = []
    if (amount === null) clarificationParts.push('the expected amount')
    if (!parsedDate) clarificationParts.push('the expected payment date')

    return {
      intent: 'expected_earning',
      needsClarification: missingFields.length > 0,
      clarificationQuestion:
        missingFields.length > 0
          ? `Please confirm ${clarificationParts.join(' and ')} before I save this expected earning.`
          : null,
      missingFields,
      preview: {
        type: 'expected_earning',
        amount,
        currency,
        sourceName,
        expectedDate: parsedDate,
        description: text.slice(0, 240),
        reminderTiming: 'same_day',
        reminderTime: '09:00',
      },
      aiUsed: false,
    }
  }

  if (looksLikeDuty) {
    let title = 'Work Duty'
    const meetingMatch = text.match(/\b(?:about|my|for)\s+(?:my\s+)?([A-Za-z0-9\s&-]{2,45}?)(?:\s+(?:on|at|tomorrow|today|next|every)\b|[.,!?]|$)/i)
    if (/\bmeeting\b/i.test(lower)) {
      title = meetingMatch?.[1]?.trim() ? capitalizeFirst(meetingMatch[1].trim()) : 'Meeting'
    } else if (/\bwork\s+duty\b/i.test(lower)) {
      title = 'Work Duty'
    } else if (meetingMatch?.[1]?.trim()) {
      title = capitalizeFirst(meetingMatch[1].trim())
    }

    const locMatch = text.match(/\b(?:at|in)\s+(?!\d)(?:the\s+)?([A-Za-z][A-Za-z0-9\s-]{2,35}?)(?:\s+(?:on|at|tomorrow|today)\b|[.,!?]|$)/i)
    const location =
      locMatch?.[1] && !/^(am|pm|meeting|duty)$/i.test(locMatch[1].trim())
        ? locMatch[1].trim()
        : ''

    const priority: 'low' | 'medium' | 'high' | 'urgent' = /\burgent|asap|critical\b/i.test(lower)
      ? 'urgent'
      : /\bimportant|high\b/i.test(lower)
        ? 'high'
        : 'medium'

    const missingFields: string[] = []
    if (!parsedDate) missingFields.push('scheduledDate')
    if (!startTime) missingFields.push('startTime')

    const clarificationParts: string[] = []
    if (!parsedDate) clarificationParts.push('the date')
    if (!startTime) clarificationParts.push('the start time')

    return {
      intent: 'upcoming_duty',
      needsClarification: missingFields.length > 0,
      clarificationQuestion:
        missingFields.length > 0
          ? `Please provide ${clarificationParts.join(' and ')} for "${title}" before saving.`
          : null,
      missingFields,
      preview: {
        type: 'upcoming_duty',
        title,
        description: text.slice(0, 240),
        scheduledDate: parsedDate,
        startTime,
        endTime,
        location,
        priority,
        recurrence: isRecurringWeekly ? 'weekly' : 'none',
        reminderTiming: '1_hour_before',
      },
      aiUsed: false,
    }
  }

  return {
    intent: 'ambiguous',
    needsClarification: true,
    clarificationQuestion:
      'Is this an Expected Earning (with amount & date) or an Upcoming Duty (with date & time)? Please include the details.',
    missingFields: ['type', 'date'],
    preview: null,
    aiUsed: false,
  }
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

export async function parseUpcomingNaturalLanguage(params: {
  message: string
  now?: Date
  timezone?: string
  currency?: string
}): Promise<UpcomingAiParseResult> {
  const now = params.now ?? new Date()
  const timezone = params.timezone || 'UTC'
  const baseYmd = getTodayDateInTimezone(now, timezone)
  const currency = params.currency || 'INR'

  const fallback = deterministicParse({
    message: params.message,
    baseYmd,
    currency,
  })

  const cfg = getCentralAiConfig()
  if (!cfg.configured) {
    return fallback
  }

  try {
    const aiRes = await runCentralAiCompletion({
      operation: 'assistant_chat',
      systemPrompt: `You extract structured Work & Earnings Upcoming entries from a user's message.
Today's date in user's timezone (${timezone}) is ${baseYmd}. Default currency is ${currency}.
Respond ONLY with valid JSON matching:
{
  "intent": "expected_earning" | "upcoming_duty" | "ambiguous",
  "amount": number | null,
  "currency": string,
  "sourceName": string,
  "title": string,
  "description": string,
  "date": "YYYY-MM-DD" | null,
  "startTime": "HH:mm" | null,
  "endTime": "HH:mm" | null,
  "location": string,
  "priority": "low" | "medium" | "high" | "urgent",
  "recurrence": "none" | "weekly"
}`,
      userPrompt: params.message,
      maxTokens: 320,
      temperature: 0.1,
    })

    if (!aiRes.text) return fallback
    const jsonMatch = aiRes.text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return fallback
    const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>

    if (parsed.intent === 'expected_earning') {
      const prev = fallback.preview?.type === 'expected_earning' ? fallback.preview : null
      const amount = typeof parsed.amount === 'number' && parsed.amount > 0 ? parsed.amount : prev?.amount ?? null
      const expectedDate =
        typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
          ? parsed.date
          : prev?.expectedDate ?? null
      const missingFields: string[] = []
      if (amount === null) missingFields.push('amount')
      if (!expectedDate) missingFields.push('expectedDate')
      return {
        intent: 'expected_earning',
        needsClarification: missingFields.length > 0,
        clarificationQuestion:
          missingFields.length > 0
            ? `Please confirm ${missingFields.join(' and ')} before saving this expected earning.`
            : null,
        missingFields,
        preview: {
          type: 'expected_earning',
          amount,
          currency: typeof parsed.currency === 'string' && parsed.currency ? parsed.currency : currency,
          sourceName:
            (typeof parsed.sourceName === 'string' && parsed.sourceName.trim()) ||
            prev?.sourceName ||
            'Expected Payment',
          expectedDate,
          description:
            (typeof parsed.description === 'string' && parsed.description.trim()) ||
            params.message.trim(),
          reminderTiming: 'same_day',
          reminderTime: '09:00',
        },
        aiUsed: true,
      }
    }

    if (parsed.intent === 'upcoming_duty') {
      const prev = fallback.preview?.type === 'upcoming_duty' ? fallback.preview : null
      const scheduledDate =
        typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
          ? parsed.date
          : prev?.scheduledDate ?? null
      const startTime =
        typeof parsed.startTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.startTime)
          ? parsed.startTime
          : prev?.startTime ?? null
      const endTime =
        typeof parsed.endTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.endTime)
          ? parsed.endTime
          : prev?.endTime ?? null
      const title =
        (typeof parsed.title === 'string' && parsed.title.trim()) || prev?.title || 'Work Duty'
      const missingFields: string[] = []
      if (!scheduledDate) missingFields.push('scheduledDate')
      if (!startTime) missingFields.push('startTime')
      return {
        intent: 'upcoming_duty',
        needsClarification: missingFields.length > 0,
        clarificationQuestion:
          missingFields.length > 0
            ? `Please provide ${missingFields.join(' and ')} for "${title}" before saving.`
            : null,
        missingFields,
        preview: {
          type: 'upcoming_duty',
          title,
          description:
            (typeof parsed.description === 'string' && parsed.description.trim()) ||
            params.message.trim(),
          scheduledDate,
          startTime,
          endTime,
          location: typeof parsed.location === 'string' ? parsed.location.trim() : prev?.location ?? '',
          priority:
            parsed.priority === 'low' ||
            parsed.priority === 'medium' ||
            parsed.priority === 'high' ||
            parsed.priority === 'urgent'
              ? parsed.priority
              : prev?.priority ?? 'medium',
          recurrence: parsed.recurrence === 'weekly' ? 'weekly' : prev?.recurrence ?? 'none',
          reminderTiming: '1_hour_before',
        },
        aiUsed: true,
      }
    }

    return fallback
  } catch {
    return fallback
  }
}
