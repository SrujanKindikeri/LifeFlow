import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { getClientIpTrusted } from '@/lib/ip'
import { shouldUseSecureCookie } from '@/lib/session'
import {
  DAILY_ATTENDANCE_COOKIE_NAME,
  inspectDailyTimetableAccess,
  markDailyTimetableAttendance,
  sealDailyAttendanceCookie,
} from '@/lib/academic/email-attendance'

export const dynamic = 'force-dynamic'

const markSchema = z.object({
  timetableEntryId: z.string().min(12).max(64),
  status: z.enum(['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave']),
  token: z.string().min(32).max(256).optional(),
})

function publicAttendanceView(info: Extract<Awaited<ReturnType<typeof inspectDailyTimetableAccess>>, { valid: true }>) {
  return {
    studentName: info.studentName,
    date: info.date,
    timezone: info.timezone,
    deadlineAt: info.deadlineAt,
    deadlineLabel: info.deadlineLabel,
    deadlinePassed: info.deadlinePassed,
    remainingMs: info.remainingMs,
    confirmedCount: info.confirmedCount,
    totalCount: info.totalCount,
    allConfirmed: info.allConfirmed,
    classes: info.classes,
  }
}

export async function GET(req: NextRequest) {
  const ip = getClientIpTrusted(req) ?? 'unknown'
  const rl = checkRateLimit({ key: `daily-att-get:${ip}`, limit: 30, windowMs: 60_000 })
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })
  }

  const rawToken = req.nextUrl.searchParams.get('token')?.trim() ?? ''
  const cookieValue = req.cookies.get(DAILY_ATTENDANCE_COOKIE_NAME)?.value ?? null
  if (rawToken.length < 32 && !cookieValue) {
    return NextResponse.json({ error: 'Missing or invalid attendance access link.' }, { status: 400 })
  }

  await connectDB()
  // Read-only inspection: never modifies attendance on GET
  const info = await inspectDailyTimetableAccess({
    rawToken: rawToken || null,
    cookieValue,
  })
  if (!info.valid) {
    return NextResponse.json({ error: 'Invalid or expired attendance access link.' }, { status: 404 })
  }

  const res = NextResponse.json({ attendance: publicAttendanceView(info) })

  if (rawToken.length >= 32 && !info.deadlinePassed) {
    const sealed = await sealDailyAttendanceCookie({
      tokenHash: info.tokenHash,
      userId: info.userId,
      date: info.date,
      expiresAtMs: info.expiresAtMs,
    })
    res.cookies.set(DAILY_ATTENDANCE_COOKIE_NAME, sealed, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: shouldUseSecureCookie(req.headers),
      maxAge: Math.max(60, Math.ceil(info.remainingMs / 1000)),
    })
  }

  return res
}

export async function POST(req: NextRequest) {
  const ip = getClientIpTrusted(req) ?? 'unknown'
  const rl = checkRateLimit({ key: `daily-att-post:${ip}`, limit: 30, windowMs: 60_000 })
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = markSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }

  const cookieValue = req.cookies.get(DAILY_ATTENDANCE_COOKIE_NAME)?.value ?? null
  await connectDB()

  const result = await markDailyTimetableAttendance({
    rawToken: parsed.data.token ?? null,
    cookieValue,
    timetableEntryId: parsed.data.timetableEntryId,
    chosenStatus: parsed.data.status,
    ip,
    userAgent: req.headers.get('user-agent') ?? undefined,
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.statusCode })
  }

  const refreshed = await inspectDailyTimetableAccess({
    rawToken: parsed.data.token ?? null,
    cookieValue,
  })

  return NextResponse.json({
    success: true,
    updated: {
      entryId: result.entryId,
      subjectCode: result.subjectCode,
      subjectName: result.subjectName,
      status: result.status,
      date: result.date,
      confirmedAt: result.confirmedAt,
    },
    attendance: refreshed.valid ? publicAttendanceView(refreshed) : null,
  })
}
