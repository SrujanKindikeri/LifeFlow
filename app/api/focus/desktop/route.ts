import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { getTodayYmd } from '@/lib/academic/server'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import AcademicProfile from '@/models/AcademicProfile'
import DesktopFocusSummary from '@/models/DesktopFocusSummary'
import User from '@/models/User'

const appBreakdownItemSchema = z.object({
  appName: z.string().trim().min(1).max(80),
  category: z.enum(['study', 'productive', 'distracted', 'neutral']),
  seconds: z.number().min(0).max(86400),
})

const upsertSummarySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalActiveSeconds: z.number().min(0).max(86400),
  productiveSeconds: z.number().min(0).max(86400),
  studySeconds: z.number().min(0).max(86400),
  websiteStudySeconds: z.number().min(0).max(86400).default(0),
  distractedSeconds: z.number().min(0).max(86400),
  idleSeconds: z.number().min(0).max(86400),
  completedFocusSessions: z.number().int().min(0).max(500).default(0),
  totalInterruptions: z.number().int().min(0).max(500).default(0),
  websiteTrackingEnabled: z.boolean().default(false),
  appBreakdown: z.array(appBreakdownItemSchema).max(50).default([]),
})

const categoryEnum = z.enum(['study', 'productive', 'distracted', 'neutral'])

const patchPrefsSchema = z.object({
  desktopFocusEnabled: z.boolean().optional(),
  websiteTrackingEnabled: z.boolean().optional(),
  studyTrackingPaused: z.boolean().optional(),
  excludedApps: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  dailyStudyGoalMinutes: z.number().int().min(0).max(1440).optional(),
  weeklyStudyGoalMinutes: z.number().int().min(0).max(10080).optional(),
  focusRetentionDays: z.number().int().min(7).max(365).optional(),
  idleThresholdSeconds: z.number().int().min(30).max(1800).optional(),
  appCategories: z.record(z.string().trim().min(1).max(80), categoryEnum).optional(),
})

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const daysParam = Math.min(90, Math.max(1, Number(req.nextUrl.searchParams.get('days') || 30)))
    const [globalEnabled, user, profile] = await Promise.all([
      isDesktopIntelligenceEnabled(),
      User.findById(userId).select('timezone').lean(),
      AcademicProfile.findOne({ userId })
        .select(
          'desktopFocusEnabled websiteTrackingEnabled studyTrackingPaused excludedApps dailyStudyGoalMinutes weeklyStudyGoalMinutes focusRetentionDays idleThresholdSeconds appCategories',
        )
        .lean(),
    ])

    const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
    const [y, m, d] = todayYmd.split('-').map(Number)
    const fromDt = new Date(Date.UTC(y, m - 1, d - (daysParam - 1)))
    const fromYmd = `${fromDt.getUTCFullYear()}-${String(fromDt.getUTCMonth() + 1).padStart(2, '0')}-${String(fromDt.getUTCDate()).padStart(2, '0')}`

    const summaries = await DesktopFocusSummary.find({
      userId,
      date: { $gte: fromYmd, $lte: todayYmd },
    })
      .sort({ date: -1 })
      .lean()

    const serialized = summaries.map((s) => ({
      _id: s._id.toString(),
      date: s.date,
      totalActiveSeconds: s.totalActiveSeconds,
      productiveSeconds: s.productiveSeconds,
      studySeconds: s.studySeconds,
      websiteStudySeconds: s.websiteStudySeconds,
      distractedSeconds: s.distractedSeconds,
      idleSeconds: s.idleSeconds,
      completedFocusSessions: s.completedFocusSessions,
      totalInterruptions: s.totalInterruptions,
      websiteTrackingEnabled: s.websiteTrackingEnabled,
      appBreakdown: s.appBreakdown ?? [],
    }))

    return NextResponse.json({
      globalEnabled,
      disabledMessage: globalEnabled
        ? null
        : 'Desktop Intelligence has been disabled by your administrator.',
      todayYmd,
      summaries: serialized,
      preferences: {
        desktopFocusEnabled: Boolean(profile?.desktopFocusEnabled),
        websiteTrackingEnabled: Boolean(profile?.websiteTrackingEnabled),
        studyTrackingPaused: Boolean(profile?.studyTrackingPaused),
        excludedApps: Array.isArray(profile?.excludedApps) ? profile.excludedApps : [],
        dailyStudyGoalMinutes: Number(profile?.dailyStudyGoalMinutes ?? 120),
        weeklyStudyGoalMinutes: Number(profile?.weeklyStudyGoalMinutes ?? 600),
        focusRetentionDays: Number(profile?.focusRetentionDays ?? 90),
        idleThresholdSeconds: Number(profile?.idleThresholdSeconds ?? 120),
        appCategories:
          profile?.appCategories && typeof profile.appCategories === 'object'
            ? (profile.appCategories as Record<string, string>)
            : {},
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load desktop focus analytics' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    if (!(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
        { status: 403 },
      )
    }
    const body = await req.json()
    const parsed = upsertSummarySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId })
      .select('desktopFocusEnabled studyTrackingPaused focusRetentionDays')
      .lean()

    if (profile?.studyTrackingPaused) {
      return NextResponse.json({ error: 'Focus tracking is paused' }, { status: 409 })
    }

    const d = parsed.data
    const doc = await DesktopFocusSummary.findOneAndUpdate(
      { userId, date: d.date },
      {
        $set: {
          lifeFlowId,
          totalActiveSeconds: Math.round(d.totalActiveSeconds),
          productiveSeconds: Math.round(d.productiveSeconds),
          studySeconds: Math.round(d.studySeconds),
          websiteStudySeconds: Math.round(d.websiteStudySeconds),
          distractedSeconds: Math.round(d.distractedSeconds),
          idleSeconds: Math.round(d.idleSeconds),
          completedFocusSessions: d.completedFocusSessions,
          totalInterruptions: d.totalInterruptions,
          websiteTrackingEnabled: d.websiteTrackingEnabled,
          appBreakdown: d.appBreakdown.map((a) => ({
            appName: a.appName,
            category: a.category,
            seconds: Math.round(a.seconds),
          })),
        },
      },
      { upsert: true, new: true },
    )

    // Respect data retention window
    const retentionDays = Math.min(365, Math.max(7, Number(profile?.focusRetentionDays ?? 90)))
    const cutoffDt = new Date(Date.now() - retentionDays * 86400_000)
    const cutoffYmd = cutoffDt.toISOString().slice(0, 10)
    await DesktopFocusSummary.deleteMany({ userId, date: { $lt: cutoffYmd } })

    return NextResponse.json({ ok: true, id: doc._id.toString() })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to save desktop focus summary' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    if (!(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
        { status: 403 },
      )
    }
    const body = await req.json()
    const parsed = patchPrefsSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const updates: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(parsed.data)) {
      if (v !== undefined) updates[k] = v
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 })
    }

    const updated = await AcademicProfile.findOneAndUpdate(
      { userId },
      { $set: updates, $setOnInsert: { lifeFlowId } },
      { upsert: true, new: true },
    ).lean()

    // Recalculate historical summaries when user changes app category classifications
    if (parsed.data.appCategories) {
      const catMap = parsed.data.appCategories
      const docs = await DesktopFocusSummary.find({ userId })
      for (const doc of docs) {
        let studySec = 0
        let prodSec = 0
        let distSec = 0
        let changed = false
        const nextBreakdown = (doc.appBreakdown ?? []).map((item) => {
          const override = catMap[item.appName.toLowerCase()] ?? catMap[item.appName]
          const cat = override ?? item.category
          if (cat !== item.category) changed = true
          if (cat === 'study') studySec += item.seconds
          else if (cat === 'productive') prodSec += item.seconds
          else if (cat === 'distracted') distSec += item.seconds
          return { appName: item.appName, category: cat, seconds: item.seconds }
        })
        if (changed || nextBreakdown.length > 0) {
          doc.studySeconds = studySec
          doc.productiveSeconds = prodSec
          doc.distractedSeconds = distSec
          doc.appBreakdown = nextBreakdown
          await doc.save()
        }
      }
    }

    return NextResponse.json({
      preferences: {
        desktopFocusEnabled: Boolean(updated?.desktopFocusEnabled),
        websiteTrackingEnabled: Boolean(updated?.websiteTrackingEnabled),
        studyTrackingPaused: Boolean(updated?.studyTrackingPaused),
        excludedApps: Array.isArray(updated?.excludedApps) ? updated.excludedApps : [],
        dailyStudyGoalMinutes: Number(updated?.dailyStudyGoalMinutes ?? 120),
        weeklyStudyGoalMinutes: Number(updated?.weeklyStudyGoalMinutes ?? 600),
        focusRetentionDays: Number(updated?.focusRetentionDays ?? 90),
        idleThresholdSeconds: Number(updated?.idleThresholdSeconds ?? 120),
        appCategories:
          updated?.appCategories && typeof updated.appCategories === 'object'
            ? (updated.appCategories as Record<string, string>)
            : {},
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update focus preferences' }, { status: 500 })
  }
}

export async function DELETE() {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const res = await DesktopFocusSummary.deleteMany({ userId })
    return NextResponse.json({ ok: true, deletedCount: res.deletedCount ?? 0 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to clear focus history' }, { status: 500 })
  }
}
