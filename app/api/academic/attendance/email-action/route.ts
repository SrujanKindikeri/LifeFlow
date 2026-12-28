import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { checkRateLimit } from '@/lib/auth/rate-limit'
import { getClientIpTrusted } from '@/lib/ip'
import {
  confirmAttendanceEmailToken,
  inspectAttendanceEmailToken,
} from '@/lib/academic/email-attendance'

export const dynamic = 'force-dynamic'

const confirmSchema = z.object({
  token: z.string().min(32, 'Invalid token').max(256),
  status: z.enum(['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave']),
  allowCorrection: z.boolean().optional().default(false),
})

export async function GET(req: NextRequest) {
  const ip = getClientIpTrusted(req) ?? 'unknown'
  const rl = checkRateLimit({ key: `email-attendance-get:${ip}`, limit: 30, windowMs: 60_000 })
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })
  }

  const token = req.nextUrl.searchParams.get('token')?.trim() ?? ''
  if (token.length < 32) {
    return NextResponse.json({ error: 'Invalid attendance token' }, { status: 400 })
  }

  await connectDB()
  // Read-only inspection: never marks attendance on GET (email scanners safe)
  const info = await inspectAttendanceEmailToken(token)
  if (!info.valid) {
    return NextResponse.json({ error: 'Invalid or expired attendance link' }, { status: 404 })
  }

  return NextResponse.json({ attendance: info })
}

export async function POST(req: NextRequest) {
  const ip = getClientIpTrusted(req) ?? 'unknown'
  const rl = checkRateLimit({ key: `email-attendance-post:${ip}`, limit: 20, windowMs: 60_000 })
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = confirmSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }

  await connectDB()
  const result = await confirmAttendanceEmailToken({
    rawToken: parsed.data.token.trim(),
    chosenStatus: parsed.data.status,
    allowCorrection: parsed.data.allowCorrection,
    ip,
    userAgent: req.headers.get('user-agent') ?? undefined,
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.statusCode })
  }

  return NextResponse.json({
    success: true,
    attendance: {
      status: result.status,
      subjectCode: result.subjectCode,
      subjectName: result.subjectName,
      date: result.date,
      startTime: result.startTime,
      endTime: result.endTime,
      submittedAt: result.submittedAt,
    },
  })
}
