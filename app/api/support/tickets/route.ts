/**
 * GET  /api/support/tickets  — list the authenticated user's tickets
 * POST /api/support/tickets  — create a new support ticket
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectDB }                 from '@/lib/db'
import { requireAuth }               from '@/lib/session'
import {
  handleRouteError, apiSuccess, badRequest,
} from '@/lib/api-response'
import { checkTicketCreateLimit, getClientIp } from '@/lib/auth/rate-limit'
import { sendNewTicketEmailToSupport }          from '@/lib/support/email'
import SupportTicket                            from '@/models/SupportTicket'
import Notification                             from '@/models/Notification'
import SystemIssue                              from '@/models/SystemIssue'
import {
  ALL_SUPPORT_CATEGORIES,
  HIGH_PRIORITY_REPORT_CATEGORIES,
} from '@/lib/support/constants'

export const dynamic = 'force-dynamic'

// ── GET — list own tickets ────────────────────────────────────────────────────

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const { searchParams } = req.nextUrl
    const status = searchParams.get('status') ?? ''
    const moduleFilter = searchParams.get('module') ?? ''
    const page   = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10))
    const limit  = Math.min(50, Math.max(1, parseInt(searchParams.get('limit') ?? '20', 10)))
    const skip   = (page - 1) * limit

    const filter: Record<string, unknown> = { userId }
    if (status && status !== 'all') filter.status = status
    if (moduleFilter && ['general', 'entertainment', 'playflow'].includes(moduleFilter)) {
      filter.module = moduleFilter
    }

    const [tickets, total] = await Promise.all([
      SupportTicket.find(filter)
        .select('subject module category priority status targetType targetId targetLabel assignedToName lastMessageAt userUnreadCount messageCount createdAt updatedAt')
        .sort({ lastMessageAt: -1, createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      SupportTicket.countDocuments(filter),
    ])

    return apiSuccess({
      tickets: (tickets as unknown as Record<string, unknown>[]).map(serializeTicketSummary),
      total,
      page,
      pages: Math.ceil(total / limit),
    })
  } catch (err) {
    return handleRouteError(err, '[support/tickets GET]')
  }
}

// ── POST — create ticket ──────────────────────────────────────────────────────

const VALID_CATEGORIES = new Set(ALL_SUPPORT_CATEGORIES)
const VALID_MODULES = new Set(['general', 'entertainment', 'playflow'])
const VALID_TARGET_TYPES = new Set(['user', 'player', 'room', 'content', 'message', 'match', 'leaderboard'])
const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent'])

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { userId, lifeFlowId, name: userName } = auth
    const ip = getClientIp(req)

    // Rate limit — keyed on server-verified userId (primary) and IP (secondary)
    const rl = checkTicketCreateLimit(ip, userId)
    if (!rl.allowed) {
      const retryAfterSec = Math.ceil((rl.resetAt - Date.now()) / 1000)
      return NextResponse.json(
        { error: { code: 'RATE_LIMITED', message: 'Too many tickets. Please wait before submitting another.', retryAfter: retryAfterSec } },
        { status: 429, headers: { 'Retry-After': String(retryAfterSec) } },
      )
    }

    // Parse and validate body
    let body: Record<string, unknown>
    try {
      body = await req.json()
    } catch {
      return badRequest('Invalid JSON body')
    }

    const subject     = (typeof body.subject     === 'string' ? body.subject.trim()     : '')
    const ticketModule = (typeof body.module     === 'string' && VALID_MODULES.has(body.module.trim()) ? body.module.trim() : 'general')
    const category    = (typeof body.category    === 'string' ? body.category.trim()    : '')
    const rawPriority = (typeof body.priority    === 'string' ? body.priority.trim()    : 'normal')
    const priority    = HIGH_PRIORITY_REPORT_CATEGORIES.has(category) && rawPriority === 'normal' ? 'high' : rawPriority
    const description = (typeof body.description === 'string' ? body.description.trim() : '')
    const targetType  = (typeof body.targetType  === 'string' && VALID_TARGET_TYPES.has(body.targetType.trim()) ? body.targetType.trim() : null)
    const targetId    = (typeof body.targetId    === 'string' && body.targetId.trim() ? body.targetId.trim().slice(0, 120) : null)
    const targetLabel = (typeof body.targetLabel === 'string' && body.targetLabel.trim() ? body.targetLabel.trim().slice(0, 200) : null)
    const contextMetadata = (body.contextMetadata && typeof body.contextMetadata === 'object' && !Array.isArray(body.contextMetadata))
      ? body.contextMetadata as Record<string, unknown>
      : {}
    const evidence = Array.isArray(body.evidence)
      ? body.evidence
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
          .slice(0, 5)
          .map((e) => ({
            id: String(e.id ?? '').slice(0, 80),
            fileName: String(e.fileName ?? 'evidence').slice(0, 140),
            mimeType: String(e.mimeType ?? 'application/octet-stream').slice(0, 80),
            sizeBytes: Number(e.sizeBytes ?? 0),
            storageKey: String(e.storageKey ?? '').slice(0, 260),
            uploadedBy: userId,
            uploadedAt: new Date(),
          }))
          .filter((e) => e.id && e.storageKey)
      : []

    if (!subject || subject.length < 5 || subject.length > 120)
      return badRequest('Subject must be 5–120 characters')
    if (!VALID_CATEGORIES.has(category))
      return badRequest('Invalid category')
    if (!VALID_PRIORITIES.has(priority))
      return badRequest('Invalid priority')
    if (!description || description.length < 10 || description.length > 2000)
      return badRequest('Description must be 10–2000 characters')

    await connectDB()

    // Create the ticket — persist BEFORE sending any notification
    // Use 'new + save' to avoid TypeScript's strict overload inference on .create()
    const ticketDoc = new SupportTicket({
      userId,
      lifeFlowId,
      userName,
      subject,
      module: ticketModule,
      category,
      priority,
      description,
      targetType,
      targetId,
      targetLabel,
      contextMetadata,
      evidence,
      status: 'open' as const,
      statusHistory: [{
        from: null,
        to: 'open',
        changedBy: userId,
        changedByRole: 'user' as const,
        timestamp: new Date(),
      }],
    })
    await ticketDoc.save()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ticket = ticketDoc.toObject() as any as Record<string, unknown> & {
      _id: { toString(): string }; createdAt: Date
    }

    const ticketId = ticket._id.toString()

    // Set idempotency key for email
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (SupportTicket.updateOne as any)(
      { _id: ticketDoc._id },
      { $set: { emailNotificationKey: `ticket-created:${ticketId}` } }
    )

    // Create an in-app notification for the submitting user as confirmation (idempotent)
    await (Notification.create as (doc: unknown) => Promise<unknown>)({
      userId,
      lifeFlowId,
      title: 'Support ticket submitted',
      message: `Your ticket "${subject}" has been received. We'll respond shortly.`,
      type: 'support',
      idempotencyKey: `ticket-created-user:${ticketId}`,
      deepLink: ticketModule === 'entertainment' ? '/entertainment/home' : ticketModule === 'playflow' ? '/playflow/home' : '/profile',
    }).catch(() => undefined)

    // Notify admins when a serious or high-priority report arrives (avoiding duplicates)
    if (priority === 'urgent' || priority === 'high' || HIGH_PRIORITY_REPORT_CATEGORIES.has(category)) {
      void (SystemIssue.updateOne as (filter: unknown, update: unknown, opts: unknown) => Promise<unknown>)(
        { title: `Report Alert [${ticketModule.toUpperCase()}]: ${ticketId}` },
        {
          $setOnInsert: {
            source: 'support_report',
            severity: priority === 'urgent' ? 'critical' : 'high',
            title: `Report Alert [${ticketModule.toUpperCase()}]: ${ticketId}`,
            message: `${category} (${priority}) reported by ${lifeFlowId}: ${subject}`,
            status: 'open',
            metadata: { ticketId, module: ticketModule, category, priority, targetType, targetId },
          },
        },
        { upsert: true },
      ).catch(() => undefined)
    }

    // Send email to support team (non-fatal — fire-and-forget after persist)
    const emailResult = await sendNewTicketEmailToSupport({
      ticketId,
      subject,
      category,
      priority,
      userName,
      userEmail: auth.email,
      createdAt: ticket.createdAt as Date,
    })

    // Record email delivery status on the ticket
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (SupportTicket.updateOne as any)(
      { _id: ticketDoc._id },
      {
        $set: {
          emailNotificationSent:  emailResult.ok,
          emailNotificationError: emailResult.ok ? null : (emailResult.error ?? 'Unknown error'),
        },
      }
    )

    return apiSuccess({ ticket: serializeTicketFull(ticket) }, 201)
  } catch (err) {
    return handleRouteError(err, '[support/tickets POST]')
  }
}

// ── Serializers ───────────────────────────────────────────────────────────────

function serializeTicketSummary(t: Record<string, unknown>) {
  return {
    _id:             String(t._id),
    subject:         t.subject,
    module:          t.module ?? 'general',
    category:        t.category,
    priority:        t.priority,
    status:          t.status,
    targetType:      t.targetType ?? null,
    targetId:        t.targetId ?? null,
    targetLabel:     t.targetLabel ?? null,
    assignedToName:  t.assignedToName ?? null,
    lastMessageAt:   t.lastMessageAt ? new Date(t.lastMessageAt as Date).toISOString() : null,
    userUnreadCount: t.userUnreadCount ?? 0,
    messageCount:    t.messageCount   ?? 0,
    createdAt:       new Date(t.createdAt as Date).toISOString(),
    updatedAt:       new Date(t.updatedAt as Date).toISOString(),
  }
}

function serializeTicketFull(t: { _id: { toString(): string }; [k: string]: unknown }) {
  return {
    _id:             t._id.toString(),
    subject:         t.subject,
    module:          t.module ?? 'general',
    category:        t.category,
    priority:        t.priority,
    description:     t.description,
    status:          t.status,
    targetType:      t.targetType ?? null,
    targetId:        t.targetId ?? null,
    targetLabel:     t.targetLabel ?? null,
    contextMetadata: t.contextMetadata ?? {},
    evidence:        Array.isArray(t.evidence) ? t.evidence : [],
    assignedTo:      t.assignedTo ?? null,
    assignedToName:  t.assignedToName ?? null,
    lastMessageAt:   t.lastMessageAt ? new Date(t.lastMessageAt as Date).toISOString() : null,
    userUnreadCount: t.userUnreadCount ?? 0,
    messageCount:    t.messageCount   ?? 0,
    createdAt:       new Date(t.createdAt as Date).toISOString(),
    updatedAt:       new Date(t.updatedAt as Date).toISOString(),
  }
}
