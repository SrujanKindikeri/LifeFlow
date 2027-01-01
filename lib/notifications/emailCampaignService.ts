import mongoose from 'mongoose'
import User from '@/models/User'
import EmailCampaign, {
  type EmailCampaignCategory,
  type IEmailCampaign,
  type RecipientSelectionConfig,
} from '@/models/EmailCampaign'
import EmailCampaignRecipient, {
  type IEmailCampaignRecipient,
} from '@/models/EmailCampaignRecipient'
import EmailSuppression from '@/models/EmailSuppression'
import { getCentralAiConfig } from '@/lib/ai/ai-config'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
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

export const WELCOME_2027_CAMPAIGN_KEY = 'welcome-2027-service-announcement'
export const WELCOME_2027_NAME = 'Welcome 2027'
export const WELCOME_2027_SUBJECT = 'Welcome to 2027 – Wishing You a Wonderful New Year!'
export const WELCOME_2027_TEMPLATE = `Dear {{user_name}},

Welcome to 2027! 🎉

As we step into a brand new year, we want to thank you for being a valued part of the LifeFlow community.

Wishing you clarity, good health, steady progress, and a wonderful year ahead.

Open LifeFlow anytime to continue your journey:
{{app_url}}

Warm regards,
Team LifeFlow
Your Life, Better Flow.`

export const CAMPAIGN_TEMPLATES = [
  {
    id: 'welcome-2027',
    occasion: 'Welcome 2027',
    campaignCategory: 'service_announcement' as EmailCampaignCategory,
    name: WELCOME_2027_NAME,
    subject: WELCOME_2027_SUBJECT,
    previewText: 'Welcome to 2027 from Team LifeFlow — thank you for being part of our community.',
    bodyTemplate: WELCOME_2027_TEMPLATE,
  },
  {
    id: 'new-year',
    occasion: 'New Year',
    campaignCategory: 'promotional' as EmailCampaignCategory,
    name: 'Happy New Year Wishes',
    subject: 'Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead',
    previewText: 'Wishing you happiness, growth, and a wonderful year ahead with LifeFlow.',
    bodyTemplate: NEW_YEAR_2027_TEMPLATE,
  },
  {
    id: 'diwali',
    occasion: 'Diwali',
    campaignCategory: 'promotional' as EmailCampaignCategory,
    name: 'Diwali Greetings',
    subject: 'Happy Diwali! 🪔 Wishing You Light, Joy & Prosperity',
    previewText: 'Warm Diwali wishes from Team LifeFlow to you and your loved ones.',
    bodyTemplate: `Dear {{user_name}},\n\nHappy Diwali! 🪔✨\n\nMay the festival of lights bring warmth, joy, good health, and prosperity to you and your family.\n\nThank you for being a valued member of LifeFlow since {{registration_date}}.\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.`,
  },
  {
    id: 'product-update',
    occasion: 'Product Update',
    campaignCategory: 'promotional' as EmailCampaignCategory,
    name: 'LifeFlow Feature Update',
    subject: 'New in LifeFlow: Smarter Tools for Your Everyday Flow ✨',
    previewText: 'Discover the latest improvements we built for your productivity and peace of mind.',
    bodyTemplate: `Dear {{user_name}},\n\nWe have exciting updates ready for you in LifeFlow!\n\nLog in to explore our latest enhancements across Personal, Academic, Work & Earnings, Entertainment, and PlayFlow.\n\nThank you for growing with us.\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.`,
  },
  {
    id: 'maintenance',
    occasion: 'Maintenance',
    campaignCategory: 'service_announcement' as EmailCampaignCategory,
    name: 'Scheduled Maintenance Notice',
    subject: 'Scheduled LifeFlow Maintenance Notice',
    previewText: 'Important information about upcoming planned system maintenance.',
    bodyTemplate: `Dear {{user_name}},\n\nWe are performing scheduled infrastructure maintenance to keep LifeFlow fast, reliable, and secure.\n\nYour data remains safe throughout this window. Thank you for your patience.\n\nRegards,\nTeam LifeFlow`,
  },
  {
    id: 'security',
    occasion: 'Security Notice',
    campaignCategory: 'service_announcement' as EmailCampaignCategory,
    name: 'Important Security Update',
    subject: 'Important Security Notice for Your LifeFlow Account',
    previewText: 'Recommended security checkup for your LifeFlow account.',
    bodyTemplate: `Dear {{user_name}},\n\nKeeping your LifeFlow account ({{user_email}}) secure is our top priority. We recommend reviewing your active sessions and enabling two-factor authentication in Security Settings.\n\nRegards,\nTeam LifeFlow Security`,
  },
]

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function sanitizeCampaignHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<\s*(script|iframe|object|embed|form|meta|link|base)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|iframe|object|embed|form|meta|link|base)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*(javascript:|vbscript:|data:text\/html)[\s\S]*?\2/gi, '$1=$2#$2')
}

function applyTemplateVariables(
  raw: string,
  userName: string,
  userEmail: string,
  registrationDate: string,
  htmlEscapeValues = false,
): string {
  const appUrl = getAppUrl().replace(/\/+$/, '')
  const safeName = htmlEscapeValues ? escapeHtml(userName) : userName
  const safeEmail = htmlEscapeValues ? escapeHtml(userEmail) : userEmail
  const safeRegDate = htmlEscapeValues ? escapeHtml(registrationDate) : registrationDate
  const safeAppUrl = htmlEscapeValues ? escapeHtml(appUrl) : appUrl
  return raw
    .replace(/\{\{user_name\}\}/g, safeName)
    .replace(/\{\{user_email\}\}/g, safeEmail)
    .replace(/\{\{registration_date\}\}/g, safeRegDate)
    .replace(/\{\{app_url\}\}/g, safeAppUrl)
}

function isSafeLogoUrl(url: string): boolean {
  const clean = url.trim()
  if (!clean) return false
  return /^https:\/\//i.test(clean) || /^\/[a-zA-Z0-9_./-]+$/.test(clean)
}

export function renderCampaignEmail(params: {
  userName: string
  userEmail?: string
  registrationDate?: string
  subject?: string
  previewText?: string
  logoUrl?: string
  bodyTemplate?: string
  htmlBody?: string
  title?: string
  unsubscribeUrl?: string
}): { subject: string; text: string; html: string } {
  const safeDisplayName = params.userName.trim() || 'LifeFlow Member'
  const safeEmail = (params.userEmail ?? '').trim()
  const safeRegDate = (params.registrationDate ?? '').trim() || 'your join date'
  const subjectTemplate = (params.subject ?? '').trim() || NEW_YEAR_2027_SUBJECT
  const rawBody = (params.bodyTemplate ?? '').trim() || NEW_YEAR_2027_TEMPLATE
  const previewText = (params.previewText ?? '').trim()
  const logoUrl = (params.logoUrl ?? '').trim()

  const subject = applyTemplateVariables(subjectTemplate, safeDisplayName, safeEmail, safeRegDate)
  const text = applyTemplateVariables(rawBody, safeDisplayName, safeEmail, safeRegDate)
  const heading = (params.title ?? '').trim() || subject.replace(/^\[TEST\]\s*/i, '')

  const customHtml = (params.htmlBody ?? '').trim()
  const bodyHtml = customHtml
    ? applyTemplateVariables(
        sanitizeCampaignHtml(customHtml),
        safeDisplayName,
        safeEmail,
        safeRegDate,
        true,
      )
    : rawBody
        .split(/\r?\n\s*\r?\n/)
        .map((block) => {
          const lines = block
            .split(/\r?\n/)
            .map((line) =>
              escapeHtml(line)
                .replace(/\{\{user_name\}\}/g, `<strong>${escapeHtml(safeDisplayName)}</strong>`)
                .replace(/\{\{user_email\}\}/g, escapeHtml(safeEmail))
                .replace(/\{\{registration_date\}\}/g, escapeHtml(safeRegDate))
                .replace(/\{\{app_url\}\}/g, () => {
                  const appUrl = getAppUrl().replace(/\/+$/, '')
                  return `<a href="${escapeHtml(appUrl)}" style="color:#2563eb;text-decoration:underline;font-weight:600;">${escapeHtml(appUrl)}</a>`
                }),
            )
            .join('<br />')
          return `<p style="margin:0 0 16px;">${lines}</p>`
        })
        .join('\n      ')

  const preheaderHtml = previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(
        applyTemplateVariables(previewText, safeDisplayName, safeEmail, safeRegDate),
      )}</div>`
    : ''

  const logoHtml = isSafeLogoUrl(logoUrl)
    ? `<img src="${escapeHtml(logoUrl)}" alt="LifeFlow" style="max-height:36px;margin-bottom:10px;display:block;border-radius:8px;" />`
    : ''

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
  ${preheaderHtml}
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:20px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,0.06);">
    <div style="background:linear-gradient(135deg,#2563eb,#4f46e5);padding:28px 32px;color:#ffffff;">
      ${logoHtml}
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;opacity:0.9;">LifeFlow</p>
      <h1 style="margin:0;font-size:24px;line-height:1.3;font-weight:800;">${escapeHtml(heading)}</h1>
    </div>
    <div style="padding:28px 32px;font-size:15px;line-height:1.7;color:#1e293b;">
      ${bodyHtml}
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
    'emailNotifications.enabled': true,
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

export interface CampaignDirectoryUser {
  userId: string
  name: string
  email: string
  accountStatus: string
  emailVerified: boolean
  emailNotificationsEnabled: boolean
  emailConsentStatus: 'not_set' | 'granted' | 'revoked'
  emailConsentAt: string | null
  emailConsentSource: string | null
  emailPreferenceUpdatedAt: string | null
  createdAt: string | null
  eligible: boolean
  exclusionReason: string | null
}

async function getSuppressedEmailMap(): Promise<Map<string, string>> {
  const rows = await EmailSuppression.find({})
    .select('email reason')
    .lean<Array<{ email?: string; reason?: string }>>()
  const map = new Map<string, string>()
  for (const row of rows) {
    const email = (row.email ?? '').trim().toLowerCase()
    if (email) {
      map.set(email, row.reason ?? 'suppressed')
    }
  }
  return map
}

export function evaluateCampaignUserEligibility(
  u: {
    email?: string
    accountStatus?: string
    emailVerified?: boolean
    emailNotifications?: { enabled?: boolean }
  },
  campaignCategory: EmailCampaignCategory = 'promotional',
  suppressedReason?: string | null,
): { eligible: boolean; exclusionReason: string | null } {
  const email = (u.email ?? '').trim().toLowerCase()
  const status = u.accountStatus ?? 'active'
  if (status === 'deleted') return { eligible: false, exclusionReason: 'Deleted account' }
  if (status === 'suspended') return { eligible: false, exclusionReason: 'Suspended account' }
  if (!isValidEmailAddress(email)) return { eligible: false, exclusionReason: 'Invalid email' }
  if (suppressedReason) {
    return { eligible: false, exclusionReason: `Suppressed (${suppressedReason})` }
  }
  if (campaignCategory !== 'service_announcement') {
    if (!u.emailVerified) return { eligible: false, exclusionReason: 'Email not verified' }
    if (u.emailNotifications?.enabled !== true) {
      return { eligible: false, exclusionReason: 'Email notifications OFF' }
    }
  }
  return { eligible: true, exclusionReason: null }
}

export async function getAllCampaignDirectoryUsers(params?: {
  search?: string
  accountStatus?: string
  emailVerified?: string
  emailNotifications?: string
  eligibility?: string
  registeredFrom?: string
  registeredTo?: string
  campaignCategory?: EmailCampaignCategory
  page?: number
  limit?: number
}): Promise<{
  users: CampaignDirectoryUser[]
  totalMatching: number
  totalRegisteredUsers: number
  eligibleCount: number
  excludedCount: number
  notificationsOnCount: number
  notificationsOffCount: number
  verifiedCount: number
  unverifiedCount: number
  page: number
  limit: number
  totalPages: number
}> {
  const page = Math.max(1, params?.page ?? 1)
  const limit = Math.max(1, Math.min(100, params?.limit ?? 50))
  const category: EmailCampaignCategory = params?.campaignCategory ?? 'promotional'

  const query: Record<string, unknown> = {}
  if (params?.accountStatus && params.accountStatus !== 'all') {
    query.accountStatus = params.accountStatus
  }
  if (params?.emailVerified === 'verified') query.emailVerified = true
  if (params?.emailVerified === 'unverified') query.emailVerified = false
  if (params?.emailNotifications === 'on') query['emailNotifications.enabled'] = true
  if (params?.emailNotifications === 'off') query['emailNotifications.enabled'] = { $ne: true }

  if (params?.registeredFrom || params?.registeredTo) {
    const createdAt: Record<string, Date> = {}
    if (params.registeredFrom) {
      const fromDate = new Date(params.registeredFrom)
      if (!Number.isNaN(fromDate.getTime())) createdAt.$gte = fromDate
    }
    if (params.registeredTo) {
      const toDate = new Date(params.registeredTo)
      if (!Number.isNaN(toDate.getTime())) {
        toDate.setHours(23, 59, 59, 999)
        createdAt.$lte = toDate
      }
    }
    if (Object.keys(createdAt).length > 0) query.createdAt = createdAt
  }

  if (params?.search?.trim()) {
    const escaped = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rx = new RegExp(escaped, 'i')
    query.$or = [{ name: rx }, { email: rx }]
  }

  const [allCount, suppressedMap, docs] = await Promise.all([
    User.countDocuments({}),
    getSuppressedEmailMap(),
    User.find(query)
      .sort({ createdAt: -1 })
      .select(
        '_id name email accountStatus emailVerified emailNotifications emailConsentStatus emailConsentAt emailConsentSource emailPreferenceUpdatedAt createdAt'
      )
      .lean<
        Array<{
          _id: mongoose.Types.ObjectId
          name?: string
          email?: string
          accountStatus?: string
          emailVerified?: boolean
          emailNotifications?: { enabled?: boolean }
          emailConsentStatus?: 'not_set' | 'granted' | 'revoked'
          emailConsentAt?: Date | null
          emailConsentSource?: string | null
          emailPreferenceUpdatedAt?: Date | null
          createdAt?: Date
        }>
      >(),
  ])

  const mapped: CampaignDirectoryUser[] = docs.map((u) => {
    const normalizedEmail = (u.email ?? '').trim().toLowerCase()
    const evalRes = evaluateCampaignUserEligibility(u, category, suppressedMap.get(normalizedEmail))
    const notifEnabled = u.emailNotifications?.enabled === true
    return {
      userId: String(u._id),
      name: (u.name ?? '').trim() || 'LifeFlow Member',
      email: normalizedEmail,
      accountStatus: u.accountStatus ?? 'active',
      emailVerified: Boolean(u.emailVerified),
      emailNotificationsEnabled: notifEnabled,
      emailConsentStatus: u.emailConsentStatus ?? (notifEnabled ? 'granted' : 'not_set'),
      emailConsentAt: u.emailConsentAt ? new Date(u.emailConsentAt).toISOString() : null,
      emailConsentSource: u.emailConsentSource ?? null,
      emailPreferenceUpdatedAt: u.emailPreferenceUpdatedAt
        ? new Date(u.emailPreferenceUpdatedAt).toISOString()
        : null,
      createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : null,
      eligible: evalRes.eligible,
      exclusionReason: evalRes.exclusionReason,
    }
  })

  const eligibleCount = mapped.filter((u) => u.eligible).length
  const excludedCount = mapped.length - eligibleCount
  const notificationsOnCount = mapped.filter((u) => u.emailNotificationsEnabled).length
  const notificationsOffCount = mapped.length - notificationsOnCount
  const verifiedCount = mapped.filter((u) => u.emailVerified).length
  const unverifiedCount = mapped.length - verifiedCount

  const filteredByEligibility =
    params?.eligibility === 'eligible'
      ? mapped.filter((u) => u.eligible)
      : params?.eligibility === 'excluded'
        ? mapped.filter((u) => !u.eligible)
        : mapped

  const totalMatching = filteredByEligibility.length
  const totalPages = Math.max(1, Math.ceil(totalMatching / limit))
  const safePage = Math.min(page, totalPages)
  const paged = filteredByEligibility.slice((safePage - 1) * limit, safePage * limit)

  return {
    users: paged,
    totalMatching,
    totalRegisteredUsers: allCount,
    eligibleCount,
    excludedCount,
    notificationsOnCount,
    notificationsOffCount,
    verifiedCount,
    unverifiedCount,
    page: safePage,
    limit,
    totalPages,
  }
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

export async function generateCampaignWithAi(params: {
  prompt: string
  occasion?: string
}): Promise<{
  name: string
  occasion: string
  campaignCategory: EmailCampaignCategory
  subject: string
  previewText: string
  bodyTemplate: string
  htmlBody: string
  aiUsed: boolean
}> {
  const prompt = params.prompt.trim()
  const lower = prompt.toLowerCase()

  const detectedTemplate =
    CAMPAIGN_TEMPLATES.find((t) => lower.includes(t.occasion.toLowerCase()) || lower.includes(t.id)) ??
    (/\bchristmas\b/i.test(lower)
      ? {
          occasion: 'Christmas',
          campaignCategory: 'promotional' as EmailCampaignCategory,
          name: 'Christmas Greetings',
          subject: 'Merry Christmas! 🎄 Warm Wishes from Team LifeFlow',
          previewText: 'Wishing you peace, joy, and warm moments this holiday season.',
          bodyTemplate: `Dear {{user_name}},\n\nMerry Christmas! 🎄✨\n\nWishing you and your loved ones a joyful, peaceful, and memorable holiday season.\n\nThank you for being part of LifeFlow.\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.`,
        }
      : /\bbirthday\b/i.test(lower)
        ? {
            occasion: 'Birthday',
            campaignCategory: 'promotional' as EmailCampaignCategory,
            name: 'Birthday Wishes',
            subject: 'Happy Birthday, {{user_name}}! 🎂 Best Wishes from LifeFlow',
            previewText: 'Celebrating you today — wishing you a wonderful year ahead!',
            bodyTemplate: `Dear {{user_name}},\n\nHappy Birthday! 🎂🎉\n\nWishing you happiness, good health, and great success in the year ahead.\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.`,
          }
        : {
            occasion: params.occasion?.trim() || 'Announcement',
            campaignCategory: (/security|maintenance|outage|policy/i.test(lower)
              ? 'service_announcement'
              : 'promotional') as EmailCampaignCategory,
            name: 'LifeFlow Community Update',
            subject: 'An Update from Team LifeFlow ✨',
            previewText: 'Important news and updates from LifeFlow.',
            bodyTemplate: `Dear {{user_name}},\n\n${prompt}\n\nThank you for being part of LifeFlow.\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.`,
          })

  const cfg = getCentralAiConfig()
  if (!cfg.configured) {
    return {
      ...detectedTemplate,
      htmlBody: '',
      aiUsed: false,
    }
  }

  try {
    const aiRes = await runCentralAiCompletion({
      operation: 'assistant_chat',
      systemPrompt: `You write professional, warm LifeFlow email campaigns for the Super Admin.
Always include {{user_name}} in the greeting. You may also use {{user_email}} and {{registration_date}}.
Respond ONLY with valid JSON:
{
  "name": "string",
  "occasion": "string",
  "campaignCategory": "promotional" | "service_announcement",
  "subject": "string",
  "previewText": "string",
  "bodyTemplate": "plain text email body"
}`,
      userPrompt: prompt,
      maxTokens: 600,
      temperature: 0.4,
    })

    const match = aiRes.text.match(/\{[\s\S]*\}/)
    if (!match) throw new Error('No JSON in AI output')
    const parsed = JSON.parse(match[0]) as Record<string, unknown>
    const subject = String(parsed.subject ?? detectedTemplate.subject).trim() || detectedTemplate.subject
    const bodyTemplate =
      String(parsed.bodyTemplate ?? detectedTemplate.bodyTemplate).trim() || detectedTemplate.bodyTemplate

    return {
      name: String(parsed.name ?? detectedTemplate.name).trim() || detectedTemplate.name,
      occasion: String(parsed.occasion ?? detectedTemplate.occasion).trim() || detectedTemplate.occasion,
      campaignCategory:
        parsed.campaignCategory === 'service_announcement'
          ? 'service_announcement'
          : detectedTemplate.campaignCategory,
      subject,
      previewText: String(parsed.previewText ?? detectedTemplate.previewText).trim(),
      bodyTemplate,
      htmlBody: '',
      aiUsed: true,
    }
  } catch {
    return {
      ...detectedTemplate,
      htmlBody: '',
      aiUsed: false,
    }
  }
}

export async function getFilteredCampaignUsers(
  selection?: Partial<RecipientSelectionConfig> & {
    limit?: number
    campaignCategory?: EmailCampaignCategory
  },
) {
  const query: Record<string, unknown> = {}
  if (selection?.campaignCategory !== 'service_announcement') {
    query.emailVerified = true
    query['emailNotifications.enabled'] = true
  }

  const accountStatus = selection?.accountStatus?.trim() || 'active'
  if (accountStatus === 'deleted' || accountStatus === 'suspended') {
    return []
  }
  if (accountStatus !== 'all') {
    query.accountStatus = accountStatus
  } else {
    query.accountStatus = { $nin: ['deleted', 'suspended'] }
  }

  if (selection?.mode === 'selected' && Array.isArray(selection.selectedUserIds) && selection.selectedUserIds.length > 0) {
    const validIds = selection.selectedUserIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id))
    query._id = { $in: validIds }
  }

  if (selection?.registeredFrom || selection?.registeredTo) {
    const createdAt: Record<string, Date> = {}
    if (selection.registeredFrom) {
      const fromDate = new Date(selection.registeredFrom)
      if (!Number.isNaN(fromDate.getTime())) createdAt.$gte = fromDate
    }
    if (selection.registeredTo) {
      const toDate = new Date(selection.registeredTo)
      if (!Number.isNaN(toDate.getTime())) {
        toDate.setHours(23, 59, 59, 999)
        createdAt.$lte = toDate
      }
    }
    if (Object.keys(createdAt).length > 0) {
      query.createdAt = createdAt
    }
  }

  if (selection?.search?.trim()) {
    const escaped = selection.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const rx = new RegExp(escaped, 'i')
    query.$or = [{ name: rx }, { email: rx }]
  }

  let dbQuery = User.find(query)
    .sort({ createdAt: -1 })
    .select('_id name email accountStatus createdAt')
  if (selection?.limit && selection.limit > 0) {
    dbQuery = dbQuery.limit(selection.limit)
  }

  const [suppressedMap, docs] = await Promise.all([
    getSuppressedEmailMap(),
    dbQuery.lean<
      Array<{
        _id: mongoose.Types.ObjectId
        name?: string
        email?: string
        accountStatus?: string
        createdAt?: Date
      }>
    >(),
  ])

  const seenEmails = new Set<string>()
  const eligible: Array<{
    userId: mongoose.Types.ObjectId
    name: string
    email: string
    accountStatus: string
    createdAt: Date | null
  }> = []

  for (const u of docs) {
    const email = (u.email ?? '').trim().toLowerCase()
    if (!isValidEmailAddress(email)) continue
    if (suppressedMap.has(email)) continue
    if (seenEmails.has(email)) continue
    seenEmails.add(email)
    eligible.push({
      userId: u._id,
      name: (u.name ?? '').trim() || 'LifeFlow Member',
      email,
      accountStatus: u.accountStatus ?? 'active',
      createdAt: u.createdAt ?? null,
    })
  }

  return eligible
}

export async function getCampaignDashboardStats() {
  const campaigns = await EmailCampaign.find()
    .select('status totalRecipients sentCount deliveredCount failedCount pendingCount isTestRun')
    .lean<
      Array<{
        status: string
        totalRecipients?: number
        sentCount?: number
        deliveredCount?: number
        failedCount?: number
        pendingCount?: number
        isTestRun?: boolean
      }>
    >()

  let totalCampaigns = 0
  let draftCampaigns = 0
  let scheduledCampaigns = 0
  let totalRecipients = 0
  let emailsSent = 0
  let emailsDelivered = 0
  let emailsFailed = 0
  let pendingEmails = 0

  for (const c of campaigns) {
    if (!c.isTestRun) {
      totalCampaigns += 1
      totalRecipients += c.totalRecipients ?? 0
    }
    if (c.status === 'draft') draftCampaigns += 1
    if (c.status === 'scheduled') scheduledCampaigns += 1
    emailsSent += c.sentCount ?? 0
    emailsDelivered += c.deliveredCount ?? 0
    emailsFailed += c.failedCount ?? 0
    pendingEmails += c.pendingCount ?? 0
  }

  const totalAttempted = emailsSent + emailsFailed
  const deliveryRate = totalAttempted > 0 ? Math.round((emailsSent / totalAttempted) * 100) : 100

  return {
    totalCampaigns,
    draftCampaigns,
    scheduledCampaigns,
    totalRecipients,
    emailsSent,
    emailsDelivered,
    emailsFailed,
    pendingEmails,
    deliveryRate,
  }
}

export async function refreshCampaignCounts(
  campaignId: mongoose.Types.ObjectId | string,
): Promise<IEmailCampaign | null> {
  const objId = typeof campaignId === 'string' ? new mongoose.Types.ObjectId(campaignId) : campaignId
  const existing = await EmailCampaign.findById(objId).select('status').lean<{ status: IEmailCampaign['status'] } | null>()
  const agg = await EmailCampaignRecipient.aggregate<{ _id: string; count: number }>([
    { $match: { campaignId: objId } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])

  const counts: Record<string, number> = {}
  for (const row of agg) counts[row._id] = row.count

  const pendingCount = (counts.pending ?? 0) + (counts.sending ?? 0)
  const deliveredCount = counts.delivered ?? 0
  const sentCount = (counts.sent ?? 0) + deliveredCount
  const failedCount = counts.failed ?? 0
  const skippedCount = counts.skipped ?? 0
  const totalRecipients = pendingCount + sentCount + failedCount + skippedCount

  let nextStatus: IEmailCampaign['status'] = existing?.status === 'cancelled' ? 'cancelled' : 'sending'
  let completedAt: Date | null = null
  if (nextStatus !== 'cancelled') {
    if (existing?.status === 'draft' || existing?.status === 'scheduled' || existing?.status === 'paused') {
      nextStatus = existing.status
    } else if (totalRecipients === 0) {
      nextStatus = 'completed'
      completedAt = new Date()
    } else if (pendingCount === 0) {
      nextStatus = failedCount > 0 ? 'completed_with_errors' : 'completed'
      completedAt = new Date()
    }
  }

  return EmailCampaign.findByIdAndUpdate(
    objId,
    {
      $set: {
        totalRecipients,
        pendingCount,
        sentCount,
        deliveredCount,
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
  occasion?: string
  campaignCategory?: EmailCampaignCategory
  description?: string
  subject: string
  senderName?: string
  senderEmail?: string
  previewText?: string
  logoUrl?: string
  bodyTemplate: string
  htmlBody?: string
  recipientSelection?: RecipientSelectionConfig
}): Promise<IEmailCampaign> {
  const name = params.name.trim()
  const occasion = (params.occasion ?? 'General Announcement').trim() || 'General Announcement'
  const campaignCategory: EmailCampaignCategory =
    params.campaignCategory === 'service_announcement' ? 'service_announcement' : 'promotional'
  const subject = params.subject.trim()
  const bodyTemplate = params.bodyTemplate.trim()
  const description = (params.description ?? '').trim()
  const senderName = (params.senderName ?? 'Team LifeFlow').trim() || 'Team LifeFlow'
  const senderEmail = (params.senderEmail ?? '').trim()
  const previewText = (params.previewText ?? '').trim()
  const logoUrl = (params.logoUrl ?? '').trim()
  const htmlBody = params.htmlBody ? sanitizeCampaignHtml(params.htmlBody.trim()) : ''
  const recipientSelection = params.recipientSelection ?? { mode: 'all' }

  if (params.campaignId && mongoose.Types.ObjectId.isValid(params.campaignId)) {
    const existing = await EmailCampaign.findById(params.campaignId)
    if (!existing) {
      throw new Error('Campaign not found.')
    }
    if (existing.status !== 'draft' && existing.status !== 'scheduled') {
      throw new Error('Only draft or scheduled campaigns can be edited.')
    }
    existing.name = name
    existing.occasion = occasion
    existing.campaignCategory = campaignCategory
    existing.description = description
    existing.subject = subject
    existing.senderName = senderName
    existing.senderEmail = senderEmail
    existing.previewText = previewText
    existing.logoUrl = logoUrl
    existing.bodyTemplate = bodyTemplate
    existing.htmlBody = htmlBody
    existing.recipientSelection = recipientSelection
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
    occasion,
    campaignCategory,
    description,
    subject,
    senderName,
    senderEmail,
    previewText,
    logoUrl,
    bodyTemplate,
    htmlBody,
    recipientSelection,
    status: 'draft',
    isTestRun: false,
    createdByAdminId: params.adminId,
    createdByName: params.adminName,
    totalRecipients: 0,
    pendingCount: 0,
    sentCount: 0,
    deliveredCount: 0,
    failedCount: 0,
    skippedCount: 0,
    scheduledFor: null,
    startedAt: null,
    completedAt: null,
    cancelledAt: null,
  })
}

export async function scheduleEmailCampaign(params: {
  campaignId?: string
  adminId: string
  adminName: string
  name: string
  occasion?: string
  campaignCategory?: EmailCampaignCategory
  description?: string
  subject: string
  senderName?: string
  senderEmail?: string
  previewText?: string
  logoUrl?: string
  bodyTemplate: string
  htmlBody?: string
  recipientSelection?: RecipientSelectionConfig
  scheduledFor: Date
}): Promise<IEmailCampaign> {
  if (Number.isNaN(params.scheduledFor.getTime()) || params.scheduledFor.getTime() <= Date.now()) {
    throw new Error('Scheduled time must be in the future.')
  }
  const campaign = await saveDraftCampaign(params)
  const eligible = await getFilteredCampaignUsers({
    ...campaign.recipientSelection,
    campaignCategory: campaign.campaignCategory,
  })
  campaign.status = 'scheduled'
  campaign.scheduledFor = params.scheduledFor
  campaign.totalRecipients = eligible.length
  campaign.pendingCount = eligible.length
  await campaign.save()
  return campaign
}

export async function pauseEmailCampaign(campaignId: string): Promise<IEmailCampaign | null> {
  if (!mongoose.Types.ObjectId.isValid(campaignId)) return null
  const campaign = await EmailCampaign.findById(campaignId)
  if (!campaign) return null
  if (campaign.status !== 'queued' && campaign.status !== 'sending') {
    return campaign
  }
  campaign.status = 'paused'
  await campaign.save()
  return refreshCampaignCounts(campaign._id)
}

export async function resumeEmailCampaign(campaignId: string): Promise<IEmailCampaign | null> {
  if (!mongoose.Types.ObjectId.isValid(campaignId)) return null
  const campaign = await EmailCampaign.findById(campaignId)
  if (!campaign) return null
  if (campaign.status !== 'paused') {
    return campaign
  }
  campaign.status = 'queued'
  await campaign.save()
  return refreshCampaignCounts(campaign._id)
}

export async function cancelEmailCampaign(campaignId: string): Promise<IEmailCampaign | null> {
  if (!mongoose.Types.ObjectId.isValid(campaignId)) return null
  const campaign = await EmailCampaign.findById(campaignId)
  if (!campaign) return null
  if (campaign.status === 'completed' || campaign.status === 'cancelled') {
    return campaign
  }

  const now = new Date()
  campaign.status = 'cancelled'
  campaign.cancelledAt = now
  await campaign.save()

  await EmailCampaignRecipient.updateMany(
    { campaignId: campaign._id, status: 'pending' },
    { $set: { status: 'skipped', lastError: 'Campaign cancelled by administrator' } },
  )

  return refreshCampaignCounts(campaign._id)
}

export async function launchEmailCampaign(params: {
  adminId: string
  adminName: string
  campaignId?: string
  campaignKey?: string
  name?: string
  occasion?: string
  campaignCategory?: EmailCampaignCategory
  description?: string
  subject?: string
  senderName?: string
  senderEmail?: string
  previewText?: string
  logoUrl?: string
  bodyTemplate?: string
  htmlBody?: string
  recipientSelection?: RecipientSelectionConfig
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

  const wasEditable = existing?.status === 'draft' || existing?.status === 'scheduled'

  if (existing && !isTestRun) {
    // Idempotency: do not duplicate campaign or re-send to already-sent users
    if (
      existing.status === 'queued' ||
      existing.status === 'sending' ||
      existing.status === 'completed' ||
      existing.status === 'cancelled'
    ) {
      return { campaign: existing, alreadyLaunched: true, newlyQueued: 0 }
    }
  }

  const resolvedCategory: EmailCampaignCategory =
    params.campaignCategory ?? existing?.campaignCategory ?? 'promotional'
  const selection = params.recipientSelection ?? existing?.recipientSelection ?? { mode: 'all' }
  const eligible = isTestRun
    ? await getEligibleCampaignUsers(params.testEmails)
    : await getFilteredCampaignUsers({ ...selection, campaignCategory: resolvedCategory })
  const now = new Date()

  const resolvedName = (params.name ?? existing?.name ?? NEW_YEAR_2027_NAME).trim()
  const resolvedOccasion = (params.occasion ?? existing?.occasion ?? 'General Announcement').trim()
  const resolvedDescription = (params.description ?? existing?.description ?? NEW_YEAR_2027_DESCRIPTION).trim()
  const resolvedSubject = (params.subject ?? existing?.subject ?? NEW_YEAR_2027_SUBJECT).trim()
  const resolvedSenderName = (params.senderName ?? existing?.senderName ?? 'Team LifeFlow').trim() || 'Team LifeFlow'
  const resolvedSenderEmail = (params.senderEmail ?? existing?.senderEmail ?? '').trim()
  const resolvedPreviewText = (params.previewText ?? existing?.previewText ?? '').trim()
  const resolvedLogoUrl = (params.logoUrl ?? existing?.logoUrl ?? '').trim()
  const resolvedBody = (params.bodyTemplate ?? existing?.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE).trim()
  const resolvedHtml = params.htmlBody
    ? sanitizeCampaignHtml(params.htmlBody.trim())
    : existing?.htmlBody ?? ''

  if (existing && wasEditable) {
    existing.name = resolvedName
    existing.occasion = resolvedOccasion
    existing.campaignCategory = resolvedCategory
    existing.description = resolvedDescription
    existing.subject = resolvedSubject
    existing.senderName = resolvedSenderName
    existing.senderEmail = resolvedSenderEmail
    existing.previewText = resolvedPreviewText
    existing.logoUrl = resolvedLogoUrl
    existing.bodyTemplate = resolvedBody
    existing.htmlBody = resolvedHtml
    existing.recipientSelection = selection
    existing.status = eligible.length > 0 ? 'queued' : 'completed'
    existing.scheduledFor = null
    existing.startedAt = now
    existing.completedAt = eligible.length === 0 ? now : null
    await existing.save()
  }

  const campaign =
    existing ??
    (await EmailCampaign.create({
      campaignKey,
      name: isTestRun ? `${resolvedName} (Test Group)` : resolvedName,
      occasion: resolvedOccasion,
      campaignCategory: resolvedCategory,
      description: resolvedDescription,
      subject: resolvedSubject,
      senderName: resolvedSenderName,
      senderEmail: resolvedSenderEmail,
      previewText: resolvedPreviewText,
      logoUrl: resolvedLogoUrl,
      bodyTemplate: resolvedBody,
      htmlBody: resolvedHtml,
      recipientSelection: selection,
      status: eligible.length > 0 ? 'queued' : 'completed',
      isTestRun,
      createdByAdminId: params.adminId,
      createdByName: params.adminName,
      totalRecipients: eligible.length,
      pendingCount: eligible.length,
      sentCount: 0,
      deliveredCount: 0,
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
    alreadyLaunched: Boolean(existing && !wasEditable),
    newlyQueued,
  }
}

export async function sendAdminTestEmail(params: {
  adminId: string
  adminName: string
  adminEmail: string
  name?: string
  subject?: string
  previewText?: string
  bodyTemplate?: string
  htmlBody?: string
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
  const resolvedPreviewText = (params.previewText ?? '').trim()
  const resolvedBody = (params.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE).trim()
  const resolvedHtml = params.htmlBody ? sanitizeCampaignHtml(params.htmlBody.trim()) : ''

  const now = new Date()
  const campaign = await EmailCampaign.create({
    campaignKey: `${NEW_YEAR_2027_CAMPAIGN_KEY}-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${resolvedName} (Test Email)`,
    description: NEW_YEAR_2027_DESCRIPTION,
    subject: `[TEST] ${resolvedSubject}`,
    previewText: resolvedPreviewText,
    bodyTemplate: resolvedBody,
    htmlBody: resolvedHtml,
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

  const failedRows = await EmailCampaignRecipient.find({ campaignId: objId, status: 'failed' })
    .select('_id email')
    .lean<Array<{ _id: mongoose.Types.ObjectId; email: string }>>()

  const retryableIds = failedRows.filter((r) => isValidEmailAddress(r.email)).map((r) => r._id)
  const invalidIds = failedRows.filter((r) => !isValidEmailAddress(r.email)).map((r) => r._id)

  if (invalidIds.length > 0) {
    await EmailCampaignRecipient.updateMany(
      { _id: { $in: invalidIds } },
      { $set: { status: 'skipped', lastError: 'Permanently invalid email address' } },
    )
  }

  let requeuedCount = 0
  if (retryableIds.length > 0) {
    const res = await EmailCampaignRecipient.updateMany(
      { _id: { $in: retryableIds } },
      {
        $set: {
          status: 'pending',
          nextRetryAt: now,
          maxAttempts: 5,
        },
      },
    )
    requeuedCount = res.modifiedCount ?? 0
  }

  const campaign = await refreshCampaignCounts(objId)
  return { campaign, requeuedCount }
}

async function processSingleCampaignRecipient(
  recipient: IEmailCampaignRecipient,
  notifier: Awaited<ReturnType<typeof getNotificationService>>,
  meta: {
    isTestRun: boolean
    subject: string
    previewText: string
    bodyTemplate: string
    htmlBody: string
  },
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

  const userDoc = await User.findById(recipient.userId)
    .select('createdAt')
    .lean<{ createdAt?: Date } | null>()
  const registrationDate = userDoc?.createdAt
    ? new Date(userDoc.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    : 'your join date'

  const rendered = renderCampaignEmail({
    userName: recipient.name,
    userEmail: recipient.email,
    registrationDate,
    subject: meta.subject,
    previewText: meta.previewText,
    bodyTemplate: meta.bodyTemplate,
    htmlBody: meta.htmlBody,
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

  // Promote any scheduled campaigns whose scheduledFor <= now into queued
  const dueScheduled = await EmailCampaign.find({
    status: 'scheduled',
    scheduledFor: { $lte: now },
  }).lean<IEmailCampaign[]>()

  for (const scheduled of dueScheduled) {
    await launchEmailCampaign({
      adminId: scheduled.createdByAdminId,
      adminName: scheduled.createdByName,
      campaignId: String(scheduled._id),
    }).catch((err) => {
      logger.error('[email-campaign] Failed to promote scheduled campaign', {
        campaignId: String(scheduled._id),
        error: err instanceof Error ? err.message : String(err),
      })
    })
  }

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
    const targetDoc = await EmailCampaign.findById(params.campaignId)
      .select('status')
      .lean<{ status?: string } | null>()
    if (!targetDoc || (targetDoc.status !== 'queued' && targetDoc.status !== 'sending')) {
      return { processed: 0, sent: 0, failed: 0, skipped: 0 }
    }
    filter.campaignId = new mongoose.Types.ObjectId(params.campaignId)
  } else {
    const activeCampaigns = await EmailCampaign.find({ status: { $in: ['queued', 'sending'] } })
      .select('_id')
      .lean<Array<{ _id: mongoose.Types.ObjectId }>>()
    if (activeCampaigns.length === 0) {
      return { processed: 0, sent: 0, failed: 0, skipped: 0 }
    }
    filter.campaignId = { $in: activeCampaigns.map((c) => c._id) }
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
    {
      isTestRun: boolean
      subject: string
      previewText: string
      bodyTemplate: string
      htmlBody: string
    }
  >()

  async function getCampaignMeta(campaignId: string) {
    if (campaignMetaCache.has(campaignId)) return campaignMetaCache.get(campaignId)!
    const doc = await EmailCampaign.findById(campaignId)
      .select('isTestRun subject previewText bodyTemplate htmlBody')
      .lean<{
        isTestRun?: boolean
        subject?: string
        previewText?: string
        bodyTemplate?: string
        htmlBody?: string
      } | null>()
    const val = {
      isTestRun: Boolean(doc?.isTestRun),
      subject: doc?.subject ?? NEW_YEAR_2027_SUBJECT,
      previewText: doc?.previewText ?? '',
      bodyTemplate: doc?.bodyTemplate ?? NEW_YEAR_2027_TEMPLATE,
      htmlBody: doc?.htmlBody ?? '',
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
