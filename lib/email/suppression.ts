import mongoose from 'mongoose'
import EmailSuppression, { type EmailSuppressionReason } from '@/models/EmailSuppression'

export async function isEmailSuppressed(email: string): Promise<{ suppressed: boolean; reason?: string }> {
  const clean = email.trim().toLowerCase()
  if (!clean) return { suppressed: true, reason: 'Empty recipient address' }
  if (mongoose.connection.readyState !== 1) {
    return { suppressed: false }
  }
  const doc = await EmailSuppression.findOne({ email: clean, active: true })
    .select('reason detail')
    .lean<{ reason: string; detail?: string | null } | null>()
  if (!doc) return { suppressed: false }
  return {
    suppressed: true,
    reason: doc.detail || `Recipient suppressed (${doc.reason})`,
  }
}

export async function recordEmailSuppression(params: {
  email: string
  reason: EmailSuppressionReason
  detail?: string | null
  providerReference?: string | null
}): Promise<void> {
  const clean = params.email.trim().toLowerCase()
  if (!clean || mongoose.connection.readyState !== 1) return

  const isBounce = params.reason === 'hard_bounce' || params.reason === 'repeated_bounce'
  const isComplaint = params.reason === 'spam_complaint'

  await EmailSuppression.findOneAndUpdate(
    { email: clean },
    {
      $set: {
        email: clean,
        reason: params.reason,
        detail: params.detail?.slice(0, 500) ?? null,
        providerReference: params.providerReference ?? null,
        suppressedAt: new Date(),
        active: true,
      },
      $inc: {
        bounceCount: isBounce ? 1 : 0,
        complaintCount: isComplaint ? 1 : 0,
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
}
