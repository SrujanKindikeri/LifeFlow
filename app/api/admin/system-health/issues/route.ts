import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAdmin, hasRole, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import SystemIssue from '@/models/SystemIssue'
import ModuleEvent from '@/models/ModuleEvent'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

function sanitizeText(text: string | null | undefined): string | null {
  if (!text) return null
  return text
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/(mongodb(\+srv)?|smtps?|https?):\/\/[^@\s]+@/gi, '$1://[REDACTED]@')
    .slice(0, 500)
}

function mapModuleToCategory(mod: string): 'Personal' | 'Expenses' | 'Academic' {
  if (mod === 'expenses' || mod === 'subscriptions') return 'Expenses'
  if (mod === 'academic' || mod === 'study' || mod === 'classes' || mod === 'assignments' || mod === 'exams') {
    return 'Academic'
  }
  return 'Personal'
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const scopeParam = searchParams.get('scope') || 'all'
    const issueTypeParam = searchParams.get('issueType') || 'all'
    const statusParam = searchParams.get('status') || 'all'
    const userIdParam = (searchParams.get('userId') || '').trim()
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '25', 10) || 25))
    const skip = (page - 1) * limit

    const baseFilter: Record<string, unknown> = {}

    if (fromParam || toParam) {
      const range: Record<string, Date> = {}
      if (fromParam) {
        const d = new Date(fromParam)
        if (!Number.isNaN(d.getTime())) range.$gte = d
      }
      if (toParam) {
        const d = new Date(toParam)
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999)
          range.$lte = d
        }
      }
      if (Object.keys(range).length > 0) {
        baseFilter.timestamp = range
      }
    }

    if (userIdParam) {
      if (mongoose.Types.ObjectId.isValid(userIdParam)) {
        baseFilter.userId = new mongoose.Types.ObjectId(userIdParam)
      } else {
        baseFilter.lifeFlowId = {
          $regex: userIdParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          $options: 'i',
        }
      }
    }

    const [
      total,
      userCount,
      globalCount,
      openCount,
      reviewedCount,
      resolvedCount,
      byTypeAgg,
      moduleFailuresAgg,
    ] = await Promise.all([
      SystemIssue.countDocuments(baseFilter),
      SystemIssue.countDocuments({ ...baseFilter, scope: 'user' }),
      SystemIssue.countDocuments({ ...baseFilter, scope: 'global' }),
      SystemIssue.countDocuments({ ...baseFilter, status: 'open' }),
      SystemIssue.countDocuments({ ...baseFilter, status: 'reviewed' }),
      SystemIssue.countDocuments({ ...baseFilter, status: 'resolved' }),
      SystemIssue.aggregate([
        { $match: baseFilter },
        { $group: { _id: '$issueType', count: { $sum: 1 } } },
      ]),
      ModuleEvent.aggregate([
        {
          $match: {
            outcome: 'failure',
            ...(baseFilter.timestamp ? { createdAt: baseFilter.timestamp } : {}),
          },
        },
        { $group: { _id: '$module', count: { $sum: 1 } } },
      ]),
    ])

    const listFilter: Record<string, unknown> = { ...baseFilter }
    if (scopeParam === 'user' || scopeParam === 'global') {
      listFilter.scope = scopeParam
    }
    if (issueTypeParam && issueTypeParam !== 'all') {
      listFilter.issueType = issueTypeParam
    }
    if (statusParam === 'open' || statusParam === 'reviewed' || statusParam === 'resolved') {
      listFilter.status = statusParam
    }

    const [rows, filteredTotal] = await Promise.all([
      SystemIssue.find(listFilter)
        .sort({ timestamp: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SystemIssue.countDocuments(listFilter),
    ])

    const userIds = Array.from(
      new Set(
        rows
          .map((r) => (r.userId ? String(r.userId) : null))
          .filter((id): id is string => Boolean(id))
      )
    )
    const users = userIds.length > 0
      ? await User.find({ _id: { $in: userIds } }).select('publicId name email accountStatus').lean()
      : []
    const userMap = new Map(
      users.map((u) => [
        String(u._id),
        {
          lifeFlowId: u.publicId || 'LF-UNKNOWN',
          userName: u.name || 'Unknown User',
          userEmail: u.email || null,
          accountStatus: u.accountStatus || 'active',
        },
      ])
    )

    const issues = rows.map((r) => {
      const uInfo = r.userId ? userMap.get(String(r.userId)) : undefined
      return {
        issueId: String(r._id),
        scope: r.scope,
        userId: r.userId ? String(r.userId) : null,
        lifeFlowId: r.lifeFlowId || uInfo?.lifeFlowId || null,
        userName: uInfo?.userName || (r.scope === 'global' ? 'Global Infrastructure' : 'Unknown User'),
        userEmail: uInfo?.userEmail || null,
        accountStatus: uInfo?.accountStatus || null,
        category: r.category || null,
        featureKey: r.featureKey || null,
        issueType: r.issueType,
        errorCategory: r.errorCategory || null,
        correlationId: r.correlationId || null,
        failureReason: sanitizeText(r.failureReason),
        status: r.status,
        reviewedByAdminId: r.reviewedByAdminId ? String(r.reviewedByAdminId) : null,
        reviewedAt: r.reviewedAt || null,
        resolutionNote: r.resolutionNote || null,
        history: r.history || [],
        timestamp: r.timestamp || r.createdAt,
      }
    })

    const moduleFailuresByCategory = { Personal: 0, Expenses: 0, Academic: 0 }
    for (const row of moduleFailuresAgg) {
      const cat = mapModuleToCategory(String(row._id || ''))
      moduleFailuresByCategory[cat] += Number(row.count || 0)
    }

    const byIssueType: Record<string, number> = {}
    for (const row of byTypeAgg) {
      if (row._id) byIssueType[String(row._id)] = Number(row.count || 0)
    }

    return NextResponse.json({
      summary: {
        total,
        userCount,
        globalCount,
        openCount,
        reviewedCount,
        resolvedCount,
        byIssueType,
        moduleFailuresByCategory,
      },
      issues,
      pagination: {
        page,
        limit,
        total: filteredTotal,
        totalPages: Math.max(1, Math.ceil(filteredTotal / limit)),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: { code: 'FORBIDDEN', message: 'Insufficient permissions to update system issues.' } },
        { status: 403 }
      )
    }

    const body = await req.json().catch(() => ({}))
    const issueId = typeof body.issueId === 'string' ? body.issueId.trim() : ''
    const status = body.status as string
    const resolutionNote = typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 500) : ''

    if (!issueId || !mongoose.Types.ObjectId.isValid(issueId)) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Valid issueId is required.' } },
        { status: 400 }
      )
    }

    if (status !== 'reviewed' && status !== 'resolved') {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'status must be reviewed or resolved.' } },
        { status: 400 }
      )
    }

    await connectDB()
    const now = new Date()
    const updated = await SystemIssue.findByIdAndUpdate(
      issueId,
      {
        $set: {
          status,
          reviewedByAdminId: String(admin.adminId),
          reviewedAt: now,
          ...(resolutionNote ? { resolutionNote } : {}),
        },
        $push: {
          history: {
            action: status,
            adminId: String(admin.adminId),
            note: resolutionNote || `Marked as ${status}`,
            timestamp: now,
          },
        },
      },
      { new: true }
    )

    if (!updated) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'System issue not found.' } },
        { status: 404 }
      )
    }

    await writeAuditLog({
      actor: admin,
      action: 'admin_issue_reviewed',
      result: 'success',
      target: { type: 'system_issue', id: issueId },
      metadata: {
        status,
        scope: updated.scope,
        issueType: updated.issueType,
        lifeFlowId: updated.lifeFlowId || null,
        resolutionNote: resolutionNote || null,
      },
    })

    return NextResponse.json({
      ok: true,
      issueId,
      status: updated.status,
      reviewedAt: updated.reviewedAt,
      resolutionNote: updated.resolutionNote || null,
      history: updated.history || [],
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
