'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Mail, ShieldCheck, Sparkles, XCircle } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'

interface Props {
  initialToken?: string
}

export function PublicEmailPreferencesClient({ initialToken }: Props) {
  const [email, setEmail] = useState('')
  const [explicitConsent, setExplicitConsent] = useState(false)
  const [website, setWebsite] = useState('') // honeypot
  const [submitting, setSubmitting] = useState(false)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [requestMessage, setRequestMessage] = useState<string | null>(null)

  const [confirming, setConfirming] = useState(Boolean(initialToken))
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [confirmResult, setConfirmResult] = useState<{
    emailVerified: boolean
    unsubscribeUrl: string | null
    consentedAt: string
  } | null>(null)

  const confirmedTokenRef = useRef<string | null>(null)

  useEffect(() => {
    const token = initialToken?.trim()
    if (!token || confirmedTokenRef.current === token) return
    confirmedTokenRef.current = token

    let active = true
    ;(async () => {
      setConfirming(true)
      setConfirmError(null)
      try {
        const res = await fetch('/api/public/email-preferences/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        })
        const json = await res.json()
        if (!active) return
        if (!res.ok) {
          setConfirmError(json?.error ?? 'Invalid or expired confirmation link.')
          return
        }
        setConfirmResult({
          emailVerified: Boolean(json.emailVerified),
          unsubscribeUrl: json.unsubscribeUrl ?? null,
          consentedAt: json.consentedAt ?? new Date().toISOString(),
        })
      } catch {
        if (active) {
          setConfirmError('Unable to verify confirmation link right now. Please try again.')
        }
      } finally {
        if (active) setConfirming(false)
      }
    })()

    return () => {
      active = false
    }
  }, [initialToken])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSubmitting(true)
    setRequestError(null)
    setRequestMessage(null)
    try {
      const res = await fetch('/api/public/email-preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          explicitConsent,
          website,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        setRequestError(json?.error ?? 'Unable to submit request.')
        return
      }
      setRequestMessage(
        json?.message ??
          'If this email address is registered with LifeFlow, we have sent a confirmation link. Please check your inbox.',
      )
      setEmail('')
      setExplicitConsent(false)
    } catch {
      setRequestError('Network error. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Token confirmation state */}
      {initialToken && (
        <GlassCard className="p-6 space-y-3">
          {confirming ? (
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              Verifying your confirmation link...
            </p>
          ) : confirmError ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-red-500">
                <XCircle size={18} />
                <h2 className="text-base font-bold">Confirmation Link Invalid or Expired</h2>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {confirmError}
              </p>
            </div>
          ) : confirmResult ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-500">
                <CheckCircle2 size={18} />
                <h2 className="text-base font-bold">Email Notifications Enabled</h2>
              </div>
              <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                Your explicit consent was confirmed on{' '}
                <strong>{new Date(confirmResult.consentedAt).toLocaleString()}</strong>. Email notifications are now turned ON for your LifeFlow account.
              </p>
              {!confirmResult.emailVerified && (
                <div
                  className="rounded-xl p-3 text-xs flex items-start gap-2"
                  style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.3)', color: '#f59e0b' }}
                >
                  <ShieldCheck size={15} className="shrink-0 mt-0.5" />
                  <span>
                    Note: Your account email is not yet verified. Promotional and community emails will remain paused until you complete account email verification.
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                {confirmResult.unsubscribeUrl && (
                  <a
                    href={confirmResult.unsubscribeUrl}
                    className="text-xs font-medium underline"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Unsubscribe anytime without logging in
                  </a>
                )}
                <Link
                  href="/login"
                  className="text-xs font-semibold hover:underline"
                  style={{ color: 'var(--accent)' }}
                >
                  Sign in to LifeFlow →
                </Link>
              </div>
            </div>
          ) : null}
        </GlassCard>
      )}

      {/* Public opt-in form */}
      <GlassCard className="p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--accent-soft, rgba(37, 99, 235, 0.12))', color: 'var(--accent)' }}
          >
            <Mail size={18} />
          </div>
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Enable Email Notifications
            </h2>
            <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Enter your registered LifeFlow email address below. Nothing changes until you open the confirmation link sent to your inbox.
            </p>
          </div>
        </div>

        <div
          className="rounded-xl p-4 space-y-2 text-xs"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border-subtle)' }}
        >
          <p className="font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <Sparkles size={13} style={{ color: 'var(--accent)' }} />
            Types of emails you may receive:
          </p>
          <ul className="list-disc pl-5 space-y-1" style={{ color: 'var(--text-secondary)' }}>
            <li>Task &amp; Habit Reminders to help keep your daily flow on track</li>
            <li>Daily, Weekly, and Monthly productivity &amp; wellness summaries</li>
            <li>Spending &amp; Budget alerts when thresholds are reached</li>
            <li>Occasional LifeFlow community announcements and festival greetings</li>
          </ul>
          <p className="text-[11px] pt-1" style={{ color: 'var(--text-muted)' }}>
            Every email includes a one-click unsubscribe link so you can opt out at any time without logging in.
          </p>
        </div>

        {requestError && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-500">
            {requestError}
          </div>
        )}
        {requestMessage && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-500">
            {requestMessage}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {/* Honeypot field hidden from human users */}
          <input
            type="text"
            name="website"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="hidden"
          />

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Registered Email Address
            </span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl px-3.5 py-2.5 text-sm"
              style={{
                background: 'var(--bg-primary)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </label>

          <label className="flex items-start gap-2.5 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
            <input
              type="checkbox"
              checked={explicitConsent}
              onChange={(e) => setExplicitConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              I explicitly consent to receive LifeFlow email notifications, reminders, and community updates at this email address. I understand notifications will only be enabled after I click the confirmation link sent to my inbox.
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <GlassButton
              type="submit"
              variant="primary"
              size="md"
              loading={submitting}
              disabled={submitting || !email.trim() || !explicitConsent}
            >
              Enable Email Notifications
            </GlassButton>
            <Link
              href="/login"
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--text-muted)' }}
            >
              Already signed in? Manage in Settings →
            </Link>
          </div>
        </form>
      </GlassCard>
    </div>
  )
}
