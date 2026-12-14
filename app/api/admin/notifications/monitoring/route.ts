import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAdmin, handleAdminAuthError } from '@/lib/admin-auth'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

function sanitizeErrorText(text: string | null | undefined): string | null {
  if (!text) return null
  return text
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/(mongodb(\+srv)?|smtps?|https?):\/\/[^@\s]+@/gi, '$1://[REDACTED]@')
    .slice(0, 400)
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const statusParam = searchParams.get('status') || 'all'
    const channelParam = searchParams.get('channel') || 'all'
    const userIdParam = (searchParams.get('userId') || '').trim()
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '25', 10) || 25))
    const skip = (page - 1) * limit

    const baseFilter: Record<string, unknown> = {}

    if (fromParam || toParam) {
      const dateRange: Record<string, Date> = {}
      if (fromParam) {
        const d = new Date(fromParam)
        if (!Number.isNaN(d.getTime())) dateRange.$gte = d
      }
      if (toParam) {
        const d = new Date(toParam)
        if (!Number.isNaN(d.getTime())) {
          d.setHours(23, 59, 59, 999)
          dateRange.$lte = d
        }
      }
      if (Object.keys(dateRange).length > 0) {
        baseFilter.createdAt = dateRange
      }
    }

    if (channelParam && channelParam !== 'all') {
      if (channelParam === 'email') {
        baseFilter.$or = [{ channel: 'email' }, { channel: { $exists: false } }, { channel: null }]
      } else if (channelParam === 'web_push' || channelParam === 'android_push') {
        baseFilter.channel = channelParam
      }
    }

    if (userIdParam) {
      if (mongoose.Types.ObjectId.isValid(userIdParam)) {
        baseFilter.userId = new mongoose.Types.ObjectId(userIdParam)
      } else {
        const matchedUsers = await User.find({
          publicId: { $regex: userIdParam.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' },
        })
          .select('_id')
          .limit(50)
          .lean()
        const ids = matchedUsers.map((u) => u._id)
        baseFilter.userId = { $in: ids }
      }
    }

    const [
      total,
      acceptedByProvider,
      delivered,
      bounced,
      complained,
      deferred,
      failed,
      pending,
      retrying,
      deadLetter,
    ] = await Promise.all([
      NotificationLog.countDocuments(baseFilter),
      NotificationLog.countDocuments({ ...baseFilter, status: 'sent_to_smtp' }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'delivered' }),
      NotificationLog.countDocuments({ ...baseFilter, status: { $in: ['bounced', 'rejected'] } }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'complained' }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'deferred' }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'failed' }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'pending', attempts: { $lte: 0 } }),
      NotificationLog.countDocuments({
        ...baseFilter,
        $or: [
          { status: 'processing' },
          { status: 'pending', attempts: { $gt: 0 } },
        ],
      }),
      NotificationLog.countDocuments({ ...baseFilter, status: 'dead_letter' }),
    ])

    const deliverySuccessPct =
      total > 0 ? Math.round(((delivered + acceptedByProvider) / total) * 1000) / 10 : 100

    const listFilter: Record<string, unknown> = { ...baseFilter }
    if (statusParam === 'failed') {
      listFilter.status = 'failed'
    } else if (statusParam === 'dead_letter') {
      listFilter.status = 'dead_letter'
    } else if (statusParam === 'failed_or_dead') {
      listFilter.status = { $in: ['failed', 'dead_letter'] }
    } else if (statusParam === 'delivered') {
      listFilter.status = 'delivered'
    } else if (statusParam === 'bounced') {
      listFilter.status = { $in: ['bounced', 'rejected'] }
    } else if (statusParam === 'complained') {
      listFilter.status = 'complained'
    } else if (statusParam === 'deferred') {
      listFilter.status = 'deferred'
    } else if (statusParam === 'pending') {
      listFilter.status = 'pending'
      listFilter.attempts = { $lte: 0 }
    } else if (statusParam === 'retrying') {
      const existingOr = listFilter.$or as Record<string, unknown>[] | undefined
      delete listFilter.$or
      const retryOr = [{ status: 'processing' }, { status: 'pending', attempts: { $gt: 0 } }]
      if (existingOr) {
        listFilter.$and = [{ $or: existingOr }, { $or: retryOr }]
      } else {
        listFilter.$or = retryOr
      }
    } else if (statusParam === 'sent_to_smtp') {
      listFilter.status = 'sent_to_smtp'
    }

    const [rows, filteredTotal] = await Promise.all([
      NotificationLog.find(listFilter)
        .sort({ lastAttemptAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      NotificationLog.countDocuments(listFilter),
    ])

    const userIds = Array.from(
      new Set(
        rows
          .map((r) => (r.userId ? String(r.userId) : null))
          .filter((id): id is string => Boolean(id))
      )
    )

    const users = userIds.length > 0
      ? await User.find({ _id: { $in: userIds } })
          .select('publicId name email accountStatus')
          .lean()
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

    const notifications = rows.map((row) => {
      const uInfo = row.userId ? userMap.get(String(row.userId)) : undefined
      return {
        notificationId: String(row._id),
        userId: row.userId ? String(row.userId) : null,
        lifeFlowId: uInfo?.lifeFlowId || 'LF-UNKNOWN',
        userName: uInfo?.userName || 'Unknown User',
        userEmail: uInfo?.userEmail || null,
        accountStatus: uInfo?.accountStatus || 'unknown',
        notificationType: row.type,
        triggeringEvent: row.type,
        emailSubject: row.emailSubject || null,
        channel: row.channel || 'email',
        provider: row.provider || null,
        providerMessageId: row.providerMessageId || null,
        status: row.status,
        canRetry:
          ['failed', 'deferred', 'dead_letter'].includes(row.status) &&
          (row.channel || 'email') === 'email',
        failureReason: sanitizeErrorText(row.errorMessage),
        errorCategory: row.errorCategory || null,
        providerResponse: sanitizeErrorText(row.providerResponse),
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        lastAttemptAt: row.lastAttemptAt || row.createdAt,
        nextRetryAt: row.nextRetryAt || null,
        sentAt: row.sentAt || null,
        forDate: row.forDate,
        attemptHistory: (row.attemptHistory || []).map((a) => ({
          attemptNumber: a.attemptNumber,
          attemptedAt: a.timestamp,
          status: a.status,
          errorMessage: sanitizeErrorText(a.errorMessage),
          providerResponse: sanitizeErrorText(a.providerResponse),
        })),
        retryHistory: row.retryHistory || [],
      }
    })

    return NextResponse.json({
      summary: {
        total,
        acceptedByProvider,
        delivered,
        bounced,
        complained,
        deferred,
        failed,
        pending,
        retrying,
        deadLetter,
        deliverySuccessPct,
      },
      notifications,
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
