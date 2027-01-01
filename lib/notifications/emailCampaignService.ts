import mongoose from 'mongoose'
import User from '@/models/User'
import EmailCampaign, { type IEmailCampaign } from '@/models/EmailCampaign'
import EmailCampaignRecipient, {
  type IEmailCampaignRecipient,
} from '@/models/EmailCampaignRecipient'
import { getNotificationService } from '@/lib/notifications'
import { isValidEmailAddress } from '@/lib/notifications/smtp.provider'
import { buildUnsubscribeUrl } from '@/lib/notifications/unsubscribe'
import { getAppUrl } from '@/lib/env'
import logger from '@/lib/logger'

export const NEW_YEAR_2027_CAMPAIGN_KEY = 'happy-new-year-2027'
export const NEW_YEAR_2027_NAME = 'Happy New Year 2027'
export const NEW_YEAR_2027_DESCRIPTION =
  'Personalized New Year 2027 wishes sent to all eligible, verified LifeFlow users.'
export const NEW_YEAR_2027_SUBJECT =
  'Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead'

export const NEW_YEAR_2027_TEMPLATE = `Dear {{user_name}},

Happy New Year 2027! 🎉

A new year brings new opportunities, fresh beginnings, and countless possibilities.

Thank you for being part of LifeFlow. We genuinely appreciate having you with us.

May this year bring you happiness, good health, personal growth, success, and meaningful moments.

Keep growing, keep achieving, and make 2027 a year worth remembering.

Wishing you and your loved ones a fantastic New Year!

Warm regards,
Team LifeFlow
Your Life, Better Flow.`

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function renderCampaignEmail(params: {
  userName: string
  subject?: string
  bodyTemplate?: string
  title?: string
  unsubscribeUrl?: string
}): { subject: string; text: string; html: string } {
  const safeDisplayName = params.userName.trim() || 'LifeFlow Member'
  const subjectTemplate = (params.subject ?? '').trim() || NEW_YEAR_2027_SUBJECT
  const rawBody = (params.bodyTemplate ?? '').trim() || NEW_YEAR_2027_TEMPLATE

  const subject = subjectTemplate.replace(/\{\{user_name\}\}/g, safeDisplayName)
  const text = rawBody.replace(/\{\{user_name\}\}/g, safeDisplayName)
  const heading = (params.title ?? '').trim() || subject.replace(/^\[TEST\]\s*/i, '')

  const paragraphsHtml = rawBody
    .split(/\r?\n\s*\r?\n/)
    .map((block) => {
      const lines = block
        .split(/\r?\n/)
        .map((line) =>
          escapeHtml(line).replace(
            /\{\{user_name\}\}/g,
            `<strong>${escapeHtml(safeDisplayName)}</strong>`,
          ),
        )
        .join('<br />')
      return `<p style="margin:0 0 16px;">${lines}</p>`
    })
    .join('\n      ')

  const unsubscribeFooter = params.unsubscribeUrl
    ? `<p style="margin:24px 0 0;font-size:12px;color:#64748b;">Don't want to receive LifeFlow community emails? <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#2563eb;text-decoration:underline;">Unsubscribe</a></p>`
    : ''

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,0.06);">
    <div style="background:linear-gradient(135deg,#2563eb,#4f46e5);padding:28px 32px;color:#ffffff;">
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">LifeFlow</p>
      <h1 style="margin:0;font-size:24px;line-height:1.3;font-weight:800;">${escapeHtml(heading)}</h1>
    </div>
    <div style="padding:28px 32px;font-size:15px;line-height:1.7;color:#1e293b;">
      ${paragraphsHtml}
      ${unsubscribeFooter}
    </div>
  </div>
</body>
</html>`

  return { subject, text, html }
}

export function renderNewYear2027Email(params: {
  userName: string
  unsubscribeUrl?: string
}): { subject: string; text: string; html: string } {
  return renderCampaignEmail({
    userName: params.userName,
    subject: NEW_YEAR_2027_SUBJECT,
    bodyTemplate: NEW_YEAR_2027_TEMPLATE,
    title: 'Happy New Year 2027! 🎉',
    unsubscribeUrl: params.unsubscribeUrl,
  })
}

export async function getEligibleCampaignUsers(filterEmails?: string[]) {
  const query: Record<string, unknown> = {
    accountStatus: 'active',
    emailVerified: true,
    'emailNotifications.enabled': { $ne: false },
  }

  if (Array.isArray(filterEmails) && filterEmails.length > 0) {
    query.email = {
      $in: filterEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => isValidEmailAddress(e)),
    }
  }

  const docs = await User.find(query)
    .select('_id name email')
    .lean<Array<{ _id: mongoose.Types.ObjectId; name?: string; email?: string }>>()

  const seenEmails = new Set<string>()
  const eligible: Array<{ userId: mongoose.Types.ObjectId; name: string; email: string }> = []

  for (const u of docs) {
    const email = (u.email ?? '').trim().toLowerCase()
    if (!isValidEmailAddress(email)) continue
    if (seenEmails.has(email)) continue
    seenEmails.add(email)
    eligible.push({
      userId: u._id,
      name: (u.name ?? '').trim() || 'LifeFlow Member',
      email,
    })
  }

  return eligible
}

export async function getCampaignAudienceStats() {
  const [totalRegisteredUsers, validEmailRaw, eligibleUsers] = await Promise.all([
    User.countDocuments({}),
    User.find({ accountStatus: 'active' })
      .select('email')
      .lean<Array<{ email?: string }>>(),
    getEligibleCampaignUsers(),
  ])

  const validEmailUsers = validEmailRaw.filter((u) => isValidEmailAddress(u.email ?? '')).length

  return {
    totalRegisteredUsers,
    validEmailUsers,
    eligibleUsersCount: eligibleUsers.length,
  }
}

export async function refreshCampaignCounts(
  campaignId: mongoose.Types.ObjectId | string,
): Promise<IEmailCampaign | null> {
  const objId = typeof campaignId === 'string' ? new mongoose.Types.ObjectId(campaignId) : campaignId
  const agg = await EmailCampaignRecipient.aggregate<{ _id: string; count: number }>([
    { $match: { campaignId: objId } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])

  const counts: Record<string, number> = {}
  for (const row of agg) counts[row._id] = row.count

  const pendingCount = (counts.pending ?? 0) + (counts.sending ?? 0)
  const sentCount = counts.sent ?? 0
  const failedCount = counts.failed ?? 0
  const skippedCount = counts.skipped ?? 0
  const totalRecipients = pendingCount + sentCount + failedCount + skippedCount

  let nextStatus: IEmailCampaign['status'] = 'sending'
  let completedAt: Date | null = null
  if (totalRecipients === 0) {
    nextStatus = 'completed'
    completedAt = new Date()
  } else if (pendingCount === 0) {
    nextStatus = failedCount > 0 ? 'completed_with_errors' : 'completed'
    completedAt = new Date()
  }

  return EmailCampaign.findByIdAndUpdate(
    objId,
    {
      $set: {
        totalRecipients,
        pendingCount,
        sentCount,
        failedCount,
        skippedCount,
        status: nextStatus,
        ...(completedAt ? { completedAt } : { completedAt: null }),
        lastProcessedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  )
}

export async function saveDraftCampaign(params: {
  campaignId?: string
  adminId: string
  adminName: string
  name: string
  description?: string
  subject: string
  bodyTemplate: string
}): Promise<IEmailCampaign> {
  const name = params.name.trim()
  const subject = params.subject.trim()
  const bodyTemplate = params.bodyTemplate.trim()
  const description = (params.description ?? '').trim()

  if (params.campaignId && mongoose.Types.ObjectId.isValid(params.campaignId)) {
    const existing = await EmailCampaign.findById(params.campaignId)
    if (!existing) {
      throw new Error('Campaign not found.')
    }
    if (existing.status !== 'draft') {
      throw new Error('Only draft campaigns can be edited.')
    }
    existing.name = name
    existing.description = description
    existing.subject = subject
    existing.bodyTemplate = bodyTemplate
    await existing.save()
    return existing
  }

  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'campaign'

  return EmailCampaign.create({
    campaignKey: `${slug}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    description,
    subject,
    bodyTemplate,
    status: 'draft',
    isTestRun: false,
    createdByAdminId: params.adminId,
    createdByName: params.adminName,
    totalRecipients: 0,
    pendingCount: 0,
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    completedAt: null,
  })
}

export async function launchEmailCampaign(params: {
  adminId: string
  adminName: string
  campaignId?: string
  campaignKey?: string
  name?: string
  description?: string
  subject?: string
  bodyTemplate?: string
  testEmails?: string[]
}): Promise<{
  campaign: IEmailCampaign
  alreadyLaunched: boolean
  newlyQueued: number
}> {
  const isTestRun = Array.isArray(params.testEmails) && params.testEmails.length > 0

  let existing: IEmailCampaign | null = null
  if (params.campaignId && mongoose.Types.ObjectId.isValid(params.campaignId) && !isTestRun) {
    existing = await EmailCampaign.findById(params.campaignId)
  }

  const campaignKey = isTestRun
    ? `${params.campaignKey || NEW_YEAR_2027_CAMPAIGN_KEY}-test-${Date.now()}`
    : existing?.campaignKey || params.campaignKey || NEW_YEAR_2027_CAMPAIGN_KEY

  if (!existing && !isTestRun) {
    existing = await EmailCampaign.findOne({ campaignKey })
  }

  const wasDraft = existing?.status === 'draft'

  if (existing && !isTestRun) {
    // Idempotency: do not duplicate campaign or re-send to already-sent users
    if (existing.status === 'queued' || existing.status === 'sending' || existing.status === 'completed') {
      return { campaign: existing, alreadyLaunched: true, newlyQueued: 0 }
    }
  }

  const eligible = await getEligibleCampaignUsers(isTestRun ? params.testEmails : undefined)
  const now = new Date()

  const resolvedName = (params.name ?? existing?.name ?? NEW_YEAR_2027_NAME).trim()
  const resolvedDescription = (params.description ?? existing?.description ?? NEW_YEAR_2027_DESCRIPTION).trim()
  const resolvedSubject = (params.subject ?? existing?.subject ?? NEW_YEAR_2027_SUBJECT).trim()
  const resolvedBody = (params.bodyTemplate ?? existing?.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE).trim()

  if (existing && existing.status === 'draft') {
    existing.name = resolvedName
    existing.description = resolvedDescription
    existing.subject = resolvedSubject
    existing.bodyTemplate = resolvedBody
    existing.status = eligible.length > 0 ? 'queued' : 'completed'
    existing.startedAt = now
    existing.completedAt = eligible.length === 0 ? now : null
    await existing.save()
  }

  const campaign =
    existing ??
    (await EmailCampaign.create({
      campaignKey,
      name: isTestRun ? `${resolvedName} (Test Group)` : resolvedName,
      description: resolvedDescription,
      subject: resolvedSubject,
      bodyTemplate: resolvedBody,
      status: eligible.length > 0 ? 'queued' : 'completed',
      isTestRun,
      createdByAdminId: params.adminId,
      createdByName: params.adminName,
      totalRecipients: eligible.length,
      pendingCount: eligible.length,
      sentCount: 0,
      failedCount: 0,
      skippedCount: 0,
      startedAt: now,
      completedAt: eligible.length === 0 ? now : null,
    }))

  let newlyQueued = 0
  if (eligible.length > 0) {
    const docs = eligible.map((u) => ({
      campaignId: campaign._id,
      userId: u.userId,
      name: u.name,
      email: u.email,
      status: 'pending' as const,
      attempts: 0,
      maxAttempts: 3,
      nextRetryAt: now,
    }))
    try {
      const inserted = await EmailCampaignRecipient.insertMany(docs, { ordered: false })
      newlyQueued = inserted.length
    } catch (err) {
      // Duplicate key errors are expected on idempotent re-runs
      const insertedCount = (err as { insertedDocs?: unknown[] })?.insertedDocs?.length ?? 0
      newlyQueued = insertedCount
    }
  }

  const refreshed = (await refreshCampaignCounts(campaign._id)) ?? campaign
  return {
    campaign: refreshed,
    alreadyLaunched: Boolean(existing && !wasDraft),
    newlyQueued,
  }
}

export async function sendAdminTestEmail(params: {
  adminId: string
  adminName: string
  adminEmail: string
  name?: string
  subject?: string
  bodyTemplate?: string
  testEmails?: string[]
}): Promise<{
  campaign: IEmailCampaign
  batch: { processed: number; sent: number; failed: number; skipped: number }
}> {
  const requested = (params.testEmails && params.testEmails.length > 0
    ? params.testEmails
    : [params.adminEmail]
  )
    .map((e) => e.trim().toLowerCase())
    .filter((e) => isValidEmailAddress(e))

  const uniqueEmails = Array.from(new Set(requested))
  if (uniqueEmails.length === 0) {
    throw new Error('No valid test email address provided.')
  }

  // Look up matching User records for personalization if available; otherwise use adminName/email local part
  const userDocs = await User.find({ email: { $in: uniqueEmails } })
    .select('_id name email')
    .lean<Array<{ _id: mongoose.Types.ObjectId; name?: string; email?: string }>>()
  const userByEmail = new Map(
    userDocs.map((u) => [(u.email ?? '').trim().toLowerCase(), u]),
  )

  const resolvedName = (params.name ?? NEW_YEAR_2027_NAME).trim()
  const resolvedSubject = (params.subject ?? NEW_YEAR_2027_SUBJECT).trim()
  const resolvedBody = (params.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE).trim()

  const now = new Date()
  const campaign = await EmailCampaign.create({
    campaignKey: `${NEW_YEAR_2027_CAMPAIGN_KEY}-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${resolvedName} (Test Email)`,
    description: NEW_YEAR_2027_DESCRIPTION,
    subject: `[TEST] ${resolvedSubject}`,
    bodyTemplate: resolvedBody,
    status: 'queued',
    isTestRun: true,
    createdByAdminId: params.adminId,
    createdByName: params.adminName,
    totalRecipients: uniqueEmails.length,
    pendingCount: uniqueEmails.length,
    sentCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: now,
    completedAt: null,
  })

  const docs = uniqueEmails.map((email) => {
    const matchedUser = userByEmail.get(email)
    const fallbackName =
      email === params.adminEmail.trim().toLowerCase()
        ? params.adminName
        : email.split('@')[0] || 'LifeFlow Admin'
    return {
      campaignId: campaign._id,
      userId: matchedUser?._id ?? new mongoose.Types.ObjectId(),
      name: (matchedUser?.name ?? '').trim() || fallbackName,
      email,
      status: 'pending' as const,
      attempts: 0,
      maxAttempts: 2,
      nextRetryAt: now,
    }
  })

  await EmailCampaignRecipient.insertMany(docs, { ordered: false })

  const batch = await processEmailCampaignBatch({
    campaignId: String(campaign._id),
    batchSize: uniqueEmails.length,
  })
  const refreshed = (await EmailCampaign.findById(campaign._id)) ?? campaign

  return { campaign: refreshed, batch }
}

export async function retryFailedCampaignRecipients(campaignId: string): Promise<{
  campaign: IEmailCampaign | null
  requeuedCount: number
}> {
  if (!mongoose.Types.ObjectId.isValid(campaignId)) {
    return { campaign: null, requeuedCount: 0 }
  }
  const objId = new mongoose.Types.ObjectId(campaignId)
  const now = new Date()

  const res = await EmailCampaignRecipient.updateMany(
    { campaignId: objId, status: 'failed' },
    {
      $set: {
        status: 'pending',
        nextRetryAt: now,
        maxAttempts: 5,
      },
    },
  )

  const campaign = await refreshCampaignCounts(objId)
  return { campaign, requeuedCount: res.modifiedCount ?? 0 }
}

async function processSingleCampaignRecipient(
  recipient: IEmailCampaignRecipient,
  notifier: Awaited<ReturnType<typeof getNotificationService>>,
  meta: { isTestRun: boolean; subject: string; bodyTemplate: string },
): Promise<'sent' | 'failed' | 'skipped' | 'retrying'> {
  if (!isValidEmailAddress(recipient.email)) {
    await EmailCampaignRecipient.updateOne(
      { _id: recipient._id },
      { $set: { status: 'skipped', lastError: 'Invalid email address' } },
    )
    return 'skipped'
  }

  let unsubscribeUrl: string | undefined
  let headers: Record<string, string> | undefined
  if (!meta.isTestRun) {
    try {
      unsubscribeUrl = buildUnsubscribeUrl(String(recipient.userId), 'all', getAppUrl())
      headers = {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      }
    } catch {
      // Non-fatal in test environments without UNSUBSCRIBE_SECRET / APP_URL
    }
  } else {
    headers = { 'X-LifeFlow-Test-Run': 'true' }
  }

  const rendered = renderCampaignEmail({
    userName: recipient.name,
    subject: meta.subject,
    bodyTemplate: meta.bodyTemplate,
    unsubscribeUrl,
  })

  const subject =
    meta.isTestRun && !rendered.subject.startsWith('[TEST]')
      ? `[TEST] ${rendered.subject}`
      : rendered.subject

  const result = await notifier.send({
    to: recipient.email,
    subject,
    text: rendered.text,
    html: rendered.html,
    category: 'email_campaign',
    ...(headers ? { headers } : {}),
  })

  if (result.ok) {
    await EmailCampaignRecipient.updateOne(
      { _id: recipient._id },
      {
        $set: {
          status: 'sent',
          messageId: result.messageId ?? null,
          provider: result.provider ?? null,
          sentAt: new Date(),
          lastError: null,
        },
      },
    )
    return 'sent'
  }

  if (result.suppressed) {
    await EmailCampaignRecipient.updateOne(
      { _id: recipient._id },
      {
        $set: {
          status: 'skipped',
          provider: result.provider ?? null,
          lastError: result.error ?? 'Suppressed by unsubscribe/bounce policy',
        },
      },
    )
    return 'skipped'
  }

  const isRetryable =
    (result.errorCategory === 'transient' || result.errorCategory === 'timeout') &&
    recipient.attempts < recipient.maxAttempts

  if (isRetryable) {
    const backoffMs = Math.min(300_000, 15_000 * Math.pow(3, recipient.attempts - 1))
    await EmailCampaignRecipient.updateOne(
      { _id: recipient._id },
      {
        $set: {
          status: 'pending',
          nextRetryAt: new Date(Date.now() + backoffMs),
          lastError: (result.error ?? 'Temporary SMTP failure').slice(0, 300),
          provider: result.provider ?? null,
        },
      },
    )
    return 'retrying'
  }

  await EmailCampaignRecipient.updateOne(
    { _id: recipient._id },
    {
      $set: {
        status: 'failed',
        lastError: (result.error ?? 'Email delivery failed').slice(0, 300),
        provider: result.provider ?? null,
      },
    },
  )
  return 'failed'
}

export async function processEmailCampaignBatch(params?: {
  campaignId?: string
  batchSize?: number
  concurrency?: number
}): Promise<{
  processed: number
  sent: number
  failed: number
  skipped: number
}> {
  const batchSize = Math.max(1, Math.min(50, params?.batchSize ?? 15))
  const concurrency = Math.max(1, Math.min(5, params?.concurrency ?? 3))
  const now = new Date()
  const staleThreshold = new Date(now.getTime() - 5 * 60_000)

  // Resume interrupted campaigns safely: recover recipients stuck in 'sending' for > 5 minutes
  const staleFilter: Record<string, unknown> = {
    status: 'sending',
    updatedAt: { $lte: staleThreshold },
  }
  if (params?.campaignId && mongoose.Types.ObjectId.isValid(params.campaignId)) {
    staleFilter.campaignId = new mongoose.Types.ObjectId(params.campaignId)
  }
  const staleRecipients = await EmailCampaignRecipient.find(staleFilter)
    .select('_id attempts maxAttempts campaignId')
    .lean<Array<{ _id: mongoose.Types.ObjectId; attempts: number; maxAttempts: number; campaignId: mongoose.Types.ObjectId }>>()

  if (staleRecipients.length > 0) {
    const retryableIds = staleRecipients
      .filter((r) => r.attempts < r.maxAttempts)
      .map((r) => r._id)
    const exhaustedIds = staleRecipients
      .filter((r) => r.attempts >= r.maxAttempts)
      .map((r) => r._id)

    if (retryableIds.length > 0) {
      await EmailCampaignRecipient.updateMany(
        { _id: { $in: retryableIds } },
        { $set: { status: 'pending', nextRetryAt: now, lastError: 'Recovered from interrupted worker' } },
      )
    }
    if (exhaustedIds.length > 0) {
      await EmailCampaignRecipient.updateMany(
        { _id: { $in: exhaustedIds } },
        { $set: { status: 'failed', lastError: 'Interrupted while sending (max attempts reached)' } },
      )
    }
  }

  const notifier = await getNotificationService()

  const filter: Record<string, unknown> = {
    status: 'pending',
    nextRetryAt: { $lte: now },
  }
  if (params?.campaignId && mongoose.Types.ObjectId.isValid(params.campaignId)) {
    filter.campaignId = new mongoose.Types.ObjectId(params.campaignId)
  }

  let processed = 0
  let sent = 0
  let failed = 0
  let skipped = 0
  const touchedCampaignIds = new Set<string>(
    staleRecipients.map((r) => String(r.campaignId)),
  )
  const campaignMetaCache = new Map<
    string,
    { isTestRun: boolean; subject: string; bodyTemplate: string }
  >()

  async function getCampaignMeta(campaignId: string) {
    if (campaignMetaCache.has(campaignId)) return campaignMetaCache.get(campaignId)!
    const doc = await EmailCampaign.findById(campaignId)
      .select('isTestRun subject bodyTemplate')
      .lean<{ isTestRun?: boolean; subject?: string; bodyTemplate?: string } | null>()
    const val = {
      isTestRun: Boolean(doc?.isTestRun),
      subject: doc?.subject ?? NEW_YEAR_2027_SUBJECT,
      bodyTemplate: doc?.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE,
    }
    campaignMetaCache.set(campaignId, val)
    return val
  }

  while (processed < batchSize) {
    const chunkTarget = Math.min(concurrency, batchSize - processed)
    const claimed: IEmailCampaignRecipient[] = []
    for (let i = 0; i < chunkTarget; i += 1) {
      const recipient = await EmailCampaignRecipient.findOneAndUpdate(
        filter,
        { $set: { status: 'sending' }, $inc: { attempts: 1 } },
        { sort: { nextRetryAt: 1, createdAt: 1 }, returnDocument: 'after' },
      ).lean<IEmailCampaignRecipient | null>()
      if (!recipient) break
      claimed.push(recipient)
    }

    if (claimed.length === 0) break

    const outcomes = await Promise.all(
      claimed.map(async (recipient) => {
        const cid = String(recipient.campaignId)
        touchedCampaignIds.add(cid)
        const meta = await getCampaignMeta(cid)
        return processSingleCampaignRecipient(recipient, notifier, meta)
      }),
    )

    processed += claimed.length
    for (const outcome of outcomes) {
      if (outcome === 'sent') sent += 1
      else if (outcome === 'failed') failed += 1
      else if (outcome === 'skipped') skipped += 1
    }
  }

  for (const cid of touchedCampaignIds) {
    await refreshCampaignCounts(cid)
  }

  if (processed > 0) {
    logger.info('[email-campaign] Processed batch', { processed, sent, failed, skipped })
  }

  return { processed, sent, failed, skipped }
}
