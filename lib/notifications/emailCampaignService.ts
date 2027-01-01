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

export function renderNewYear2027Email(params: {
  userName: string
  unsubscribeUrl?: string
}): { subject: string; text: string; html: string } {
  const safeDisplayName = params.userName.trim() || 'LifeFlow Member'
  const text = NEW_YEAR_2027_TEMPLATE.replace(/\{\{user_name\}\}/g, safeDisplayName)

  const unsubscribeFooter = params.unsubscribeUrl
    ? `<p style="margin:24px 0 0;font-size:12px;color:#64748b;">Don't want to receive LifeFlow community emails? <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#2563eb;text-decoration:underline;">Unsubscribe</a></p>`
    : ''

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(NEW_YEAR_2027_SUBJECT)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,0.06);">
    <div style="background:linear-gradient(135deg,#2563eb,#4f46e5);padding:28px 32px;color:#ffffff;">
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">LifeFlow</p>
      <h1 style="margin:0;font-size:24px;line-height:1.3;font-weight:800;">Happy New Year 2027! 🎉</h1>
    </div>
    <div style="padding:28px 32px;font-size:15px;line-height:1.7;color:#1e293b;">
      <p style="margin:0 0 16px;">Dear <strong>${escapeHtml(safeDisplayName)}</strong>,</p>
      <p style="margin:0 0 16px;">Happy New Year 2027! 🎉</p>
      <p style="margin:0 0 16px;">A new year brings new opportunities, fresh beginnings, and countless possibilities.</p>
      <p style="margin:0 0 16px;">Thank you for being part of LifeFlow. We genuinely appreciate having you with us.</p>
      <p style="margin:0 0 16px;">May this year bring you happiness, good health, personal growth, success, and meaningful moments.</p>
      <p style="margin:0 0 16px;">Keep growing, keep achieving, and make 2027 a year worth remembering.</p>
      <p style="margin:0 0 20px;">Wishing you and your loved ones a fantastic New Year!</p>
      <p style="margin:0;">Warm regards,<br /><strong>Team LifeFlow</strong><br /><span style="color:#475569;font-size:13px;">Your Life, Better Flow.</span></p>
      ${unsubscribeFooter}
    </div>
  </div>
</body>
</html>`

  return { subject: NEW_YEAR_2027_SUBJECT, text, html }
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

export async function launchEmailCampaign(params: {
  adminId: string
  adminName: string
  campaignKey?: string
  testEmails?: string[]
}): Promise<{
  campaign: IEmailCampaign
  alreadyLaunched: boolean
  newlyQueued: number
}> {
  const isTestRun = Array.isArray(params.testEmails) && params.testEmails.length > 0
  const campaignKey = isTestRun
    ? `${params.campaignKey || NEW_YEAR_2027_CAMPAIGN_KEY}-test-${Date.now()}`
    : params.campaignKey || NEW_YEAR_2027_CAMPAIGN_KEY

  const existing = await EmailCampaign.findOne({ campaignKey })
  if (existing && !isTestRun) {
    // Idempotency: do not duplicate campaign or re-send to already-sent users
    if (existing.status === 'queued' || existing.status === 'sending' || existing.status === 'completed') {
      return { campaign: existing, alreadyLaunched: true, newlyQueued: 0 }
    }
  }

  const eligible = await getEligibleCampaignUsers(isTestRun ? params.testEmails : undefined)
  const now = new Date()

  const campaign =
    existing ??
    (await EmailCampaign.create({
      campaignKey,
      name: isTestRun ? `${NEW_YEAR_2027_NAME} (Test Group)` : NEW_YEAR_2027_NAME,
      description: NEW_YEAR_2027_DESCRIPTION,
      subject: NEW_YEAR_2027_SUBJECT,
      bodyTemplate: NEW_YEAR_2027_TEMPLATE,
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
    alreadyLaunched: Boolean(existing),
    newlyQueued,
  }
}

export async function sendAdminTestEmail(params: {
  adminId: string
  adminName: string
  adminEmail: string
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

  const now = new Date()
  const campaign = await EmailCampaign.create({
    campaignKey: `${NEW_YEAR_2027_CAMPAIGN_KEY}-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${NEW_YEAR_2027_NAME} (Test Email)`,
    description: NEW_YEAR_2027_DESCRIPTION,
    subject: `[TEST] ${NEW_YEAR_2027_SUBJECT}`,
    bodyTemplate: NEW_YEAR_2027_TEMPLATE,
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
  isTestRun: boolean,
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
  if (!isTestRun) {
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

  const rendered = renderNewYear2027Email({
    userName: recipient.name,
    unsubscribeUrl,
  })

  const subject = isTestRun ? `[TEST] ${rendered.subject}` : rendered.subject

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
  const testRunCache = new Map<string, boolean>()

  async function isCampaignTestRun(campaignId: string): Promise<boolean> {
    if (testRunCache.has(campaignId)) return testRunCache.get(campaignId)!
    const doc = await EmailCampaign.findById(campaignId).select('isTestRun').lean<{ isTestRun?: boolean } | null>()
    const val = Boolean(doc?.isTestRun)
    testRunCache.set(campaignId, val)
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
        const testRun = await isCampaignTestRun(cid)
        return processSingleCampaignRecipient(recipient, notifier, testRun)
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
