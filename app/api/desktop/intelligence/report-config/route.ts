import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { sendDesktopIntelligenceReportForUser } from '@/lib/desktopIntelligenceReport'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import { requireAuth } from '@/lib/session'
import DesktopDailyReportConfig from '@/models/DesktopDailyReportConfig'
import User from '@/models/User'

const patchConfigSchema = z.object({
  enabled: z.boolean().optional(),
  deliveryEmail: z.string().trim().email().max(200).optional(),
  deliveryTime: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  sections: z
    .object({
      desktopUsage: z.boolean().optional(),
      studyAnalytics: z.boolean().optional(),
      tasksAndHabits: z.boolean().optional(),
      academicPerformance: z.boolean().optional(),
      aiRecommendations: z.boolean().optional(),
      systemHealthWarnings: z.boolean().optional(),
    })
    .optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
        { status: 403 },
      )
    }
    const body = await req.json()
    const parsed = patchConfigSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const user = await User.findById(auth.userId).select('email timezone').lean()
    const existing = await DesktopDailyReportConfig.findOne({ userId: auth.userId }).lean()

    const nextSections = {
      desktopUsage: parsed.data.sections?.desktopUsage ?? existing?.sections?.desktopUsage ?? true,
      studyAnalytics: parsed.data.sections?.studyAnalytics ?? existing?.sections?.studyAnalytics ?? true,
      tasksAndHabits: parsed.data.sections?.tasksAndHabits ?? existing?.sections?.tasksAndHabits ?? true,
      academicPerformance:
        parsed.data.sections?.academicPerformance ?? existing?.sections?.academicPerformance ?? true,
      aiRecommendations:
        parsed.data.sections?.aiRecommendations ?? existing?.sections?.aiRecommendations ?? true,
      systemHealthWarnings:
        parsed.data.sections?.systemHealthWarnings ?? existing?.sections?.systemHealthWarnings ?? false,
    }

    const updated = await DesktopDailyReportConfig.findOneAndUpdate(
      { userId: auth.userId },
      {
        $set: {
          lifeFlowId: auth.lifeFlowId,
          enabled: parsed.data.enabled ?? existing?.enabled ?? false,
          deliveryEmail: parsed.data.deliveryEmail ?? existing?.deliveryEmail ?? user?.email ?? '',
          deliveryTime: parsed.data.deliveryTime ?? existing?.deliveryTime ?? '08:00',
          timezone: parsed.data.timezone ?? existing?.timezone ?? user?.timezone ?? 'Asia/Kolkata',
          sections: nextSections,
        },
      },
      { upsert: true, new: true },
    ).lean()

    return NextResponse.json({ reportConfig: updated })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST() {
  try {
    const auth = await requireAuth()
    if (!(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
        { status: 403 },
      )
    }
    const result = await sendDesktopIntelligenceReportForUser(auth.userId, { manual: true })
    if (!result.ok) {
      return NextResponse.json({ error: result.error || 'Failed to send report' }, { status: 400 })
    }
    return NextResponse.json(result)
  } catch (err) {
    return handleApiAuthError(err)
  }
}
