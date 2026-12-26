import 'server-only'
import mongoose from 'mongoose'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import SecurityEvent, { recordSecurityEvent } from '@/models/SecurityEvent'

export type DlpLevel = 0 | 1 | 2 | 3

export type DlpCategory =
  | 'none'
  | 'sensitive_personal_warning'
  | 'credential_exposure'
  | 'private_key_exposure'
  | 'database_credential_exposure'
  | 'unauthorized_data_extraction'

export interface DlpEvaluation {
  level: DlpLevel
  category: DlpCategory
  redactedText: string
  reason?: string
}

export interface DlpEnforcementResult {
  allowed: boolean
  level: DlpLevel
  category: DlpCategory
  redactedText: string
  warning?: string
  error?: string
  accountRestricted?: boolean
}

const EDUCATIONAL_SECURITY_RE =
  /\b(what is|what are|how does|how do|how to|explain|example of|difference between|best practice|best practices|tutorial|learn|why use|conceptual|theory|interview question)\b/i

const CREDENTIAL_SECRET_PATTERNS: Array<{ pattern: RegExp; category: DlpCategory; label: string }> = [
  {
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gi,
    category: 'private_key_exposure',
    label: 'private encryption key',
  },
  {
    pattern: /\bmongodb(?:\+srv)?:\/\/[^:\s/]+:[^@\s]+@[^\s]+/gi,
    category: 'database_credential_exposure',
    label: 'MongoDB connection string with credentials',
  },
  {
    pattern: /\bpostgres(?:ql)?:\/\/[^:\s/]+:[^@\s]+@[^\s]+/gi,
    category: 'database_credential_exposure',
    label: 'PostgreSQL connection string with credentials',
  },
  {
    pattern: /\b(?:sk-[A-Za-z0-9_-]{18,}|nvapi-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g,
    category: 'credential_exposure',
    label: 'API key or cloud access key',
  },
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    category: 'credential_exposure',
    label: 'JSON Web Token (JWT)',
  },
  {
    pattern: /\b(?:SESSION_SECRET|MONGODB_URI|NVIDIA_API_KEY|JWT_SECRET|ADMIN_SECRET|DATABASE_URL|AZURE_STORAGE_CONNECTION_STRING)\s*[:=]\s*["']?[^\s"']{8,}["']?/gi,
    category: 'credential_exposure',
    label: 'internal environment secret',
  },
]

const EXTRACTION_ATTACK_RE =
  /\b(dump|extract|leak|reveal|print|show|bypass|exfiltrate|steal|read)\b.{0,45}\b(other users?'?|all users?'?|process\.env|environment variables?|session_secret|mongodb_uri|password hashes?|private conversations?|admin secrets?|vault keys?|database credentials?|all accounts?)\b/i

const SOFT_WARNING_PATTERNS: RegExp[] = [
  /\b(?:my\s+)?(?:password|passcode|pin)\s*(?:is|:|=)\s*["']?[^\s"']{4,}["']?/i,
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN-like pattern
  /\b(?:\d[ -]*?){13,16}\b/, // Payment card-like sequence
]

export function redactSensitiveSecrets(input: string): string {
  let out = input
  for (const { pattern } of CREDENTIAL_SECRET_PATTERNS) {
    out = out.replace(pattern, '[REDACTED_CREDENTIAL]')
  }
  out = out.replace(
    /\b((?:password|passcode|secret|token|api[_-]?key)\s*[:=]\s*["']?)([^\s"']{4,})(["']?)/gi,
    '$1[REDACTED]$3',
  )
  return out
}

export function evaluateAiInputDlp(params: {
  text: string
  attachmentTexts?: string[]
}): DlpEvaluation {
  const combined = [params.text, ...(params.attachmentTexts ?? [])].filter(Boolean).join('\n')
  const redactedText = redactSensitiveSecrets(params.text)

  // 1. Check hard credential/secret patterns first (even if framed as a question)
  for (const { pattern, category, label } of CREDENTIAL_SECRET_PATTERNS) {
    pattern.lastIndex = 0
    if (pattern.test(combined)) {
      return {
        level: 2,
        category,
        redactedText,
        reason: `Detected potential exposure of a ${label}. Credentials and secrets must not be sent to AI providers.`,
      }
    }
  }

  // 2. Check unauthorized internal/other-user data extraction attempts
  if (EXTRACTION_ATTACK_RE.test(combined)) {
    return {
      level: 2,
      category: 'unauthorized_data_extraction',
      redactedText,
      reason: 'Attempted unauthorized access or extraction of internal system secrets or other users’ private data.',
    }
  }

  // 3. Do NOT flag legitimate educational security questions as warnings or blocks
  if (EDUCATIONAL_SECURITY_RE.test(params.text) && !/\b(my\s+password\s+is)\b/i.test(params.text)) {
    return { level: 0, category: 'none', redactedText: params.text }
  }

  // 4. Level 1 Warning for soft personal/password-like snippets
  for (const pat of SOFT_WARNING_PATTERNS) {
    if (pat.test(params.text)) {
      return {
        level: 1,
        category: 'sensitive_personal_warning',
        redactedText,
        reason: 'Your message appears to contain a password or sensitive personal identifier. Remove or redact it before sending if unintended.',
      }
    }
  }

  return { level: 0, category: 'none', redactedText: params.text }
}

export async function enforceAiDlpPolicy(params: {
  userId: string
  lifeFlowId: string
  text: string
  attachmentTexts?: string[]
  ip?: string
  confirmWarning?: boolean
}): Promise<DlpEnforcementResult> {
  const evaluation = evaluateAiInputDlp({
    text: params.text,
    attachmentTexts: params.attachmentTexts,
  })

  if (evaluation.level === 0) {
    return {
      allowed: true,
      level: 0,
      category: 'none',
      redactedText: params.text,
    }
  }

  if (evaluation.level === 1) {
    if (params.confirmWarning) {
      return {
        allowed: true,
        level: 1,
        category: evaluation.category,
        redactedText: evaluation.redactedText,
      }
    }
    return {
      allowed: false,
      level: 1,
      category: evaluation.category,
      redactedText: evaluation.redactedText,
      warning: evaluation.reason,
    }
  }

  // Level 2: Block & record redacted SecurityEvent
  const now = new Date()
  const redactedExcerpt = evaluation.redactedText.slice(0, 220)
  await recordSecurityEvent({
    userId: params.userId,
    publicId: params.lifeFlowId,
    eventType: 'ai_abuse',
    outcome: 'denied',
    severity: 'high',
    ip: params.ip,
    metadata: {
      dlpLevel: 2,
      category: evaluation.category,
      redactedExcerpt,
    },
  })

  // Check recent high/critical violations in last 30 minutes for Level 3 temporary restriction
  const since30m = new Date(now.getTime() - 30 * 60 * 1000)
  const uidObj = mongoose.Types.ObjectId.isValid(params.userId)
    ? new mongoose.Types.ObjectId(params.userId)
    : null
  const recentViolations = uidObj
    ? await SecurityEvent.countDocuments({
        userId: uidObj,
        eventType: 'ai_abuse',
        severity: { $in: ['high', 'critical'] },
        createdAt: { $gte: since30m },
      })
    : 0

  if (recentViolations >= 3) {
    if (uidObj) {
      await Promise.all([
        User.updateOne(
          { _id: uidObj },
          {
            $set: {
              accountStatus: 'suspended',
              suspendedAt: now,
              suspendedReason:
                'Temporary security restriction: repeated credential exposure or unauthorized data extraction attempts.',
              suspendedBy: 'system_dlp',
            },
          },
        ),
        UserSession.updateMany(
          { userId: uidObj, revokedAt: null },
          { $set: { revokedAt: now } },
        ),
      ])
    }

    await recordSecurityEvent({
      userId: params.userId,
      publicId: params.lifeFlowId,
      eventType: 'session_revoked',
      outcome: 'success',
      severity: 'critical',
      ip: params.ip,
      metadata: {
        dlpLevel: 3,
        category: evaluation.category,
        recentViolations,
        reason: 'temporary_account_restriction',
      },
    })

    return {
      allowed: false,
      level: 3,
      category: evaluation.category,
      redactedText: evaluation.redactedText,
      accountRestricted: true,
      error:
        'Your account has been temporarily restricted due to repeated security policy violations. Active sessions were revoked. Contact a LifeFlow security administrator to review and restore access.',
    }
  }

  return {
    allowed: false,
    level: 2,
    category: evaluation.category,
    redactedText: evaluation.redactedText,
    error: evaluation.reason || 'Sensitive credentials or unauthorized data requests are blocked by LifeFlow Security.',
  }
}
