import Link from 'next/link'
import { redirect } from 'next/navigation'
import { AlertTriangle, ArrowLeft } from 'lucide-react'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { hashCorrectionToken } from '@/lib/academic/verification-notifications'
import AcademicCorrectionToken from '@/models/AcademicCorrectionToken'

export const dynamic = 'force-dynamic'

export default async function AcademicFixRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>
}) {
  const sp = await searchParams
  const rawToken = typeof sp?.token === 'string' ? sp.token.trim() : ''

  let auth
  try {
    auth = await requireAuth({ skipActivityUpdate: true })
  } catch {
    const returnTo = rawToken
      ? `/academic/fix?token=${encodeURIComponent(rawToken)}`
      : '/app/academic?tab=profile'
    redirect(`/login?from=${encodeURIComponent(returnTo)}`)
  }

  if (!rawToken || rawToken.length < 32) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="max-w-md w-full rounded-2xl border border-border/70 bg-card p-6 space-y-3 text-center">
          <AlertTriangle className="h-8 w-8 text-amber-500 mx-auto" />
          <h1 className="text-base font-bold text-foreground">Invalid Correction Link</h1>
          <p className="text-xs text-muted-foreground">
            This Academic Profile correction link is invalid. Open your Academic Profile directly to view any pending updates.
          </p>
          <Link
            href="/app/academic?tab=profile"
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Go to Academic Profile
          </Link>
        </div>
      </div>
    )
  }

  await connectDB()
  const tokenHash = hashCorrectionToken(rawToken)
  const now = new Date()
  const tokenDoc = await AcademicCorrectionToken.findOne({ tokenHash }).lean()

  if (
    !tokenDoc ||
    tokenDoc.revoked ||
    tokenDoc.expiresAt <= now ||
    String(tokenDoc.userId) !== auth.userId
  ) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background px-4">
        <div className="max-w-md w-full rounded-2xl border border-border/70 bg-card p-6 space-y-3 text-center">
          <AlertTriangle className="h-8 w-8 text-rose-500 mx-auto" />
          <h1 className="text-base font-bold text-foreground">Correction Link Expired or Unauthorized</h1>
          <p className="text-xs text-muted-foreground">
            This correction link has expired, been revoked, or belongs to a different account.
          </p>
          <Link
            href="/app/academic?tab=profile"
            className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Open My Academic Profile
          </Link>
        </div>
      </div>
    )
  }

  await AcademicCorrectionToken.updateOne({ _id: tokenDoc._id }, { $set: { usedAt: now } })
  redirect('/app/academic?tab=profile&correctionFocus=1')
}
