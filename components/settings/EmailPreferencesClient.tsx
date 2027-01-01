'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, CheckCircle2, History, Mail, ShieldCheck, XCircle } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'

interface EmailPreferenceUserState {
  userId: string
  publicId: string
  name: string
  email: string
  accountStatus: string
  emailVerified: boolean
  emailNotifications: {
    enabled: boolean
    taskReminders: boolean
    habitReminders: boolean
    spendingAlerts: boolean
    dailySummary: boolean
    weeklySummary: boolean
    monthlySummary: boolean
  }
  emailConsentStatus: 'not_set' | 'granted' | 'revoked'
  emailConsentAt: string | null
  emailConsentVersion: string | null
  emailPreferenceUpdatedAt: string | null
  campaignEligible: boolean
}

interface PreferenceLogItem {
  id: string
  previousEnabled: boolean
  newEnabled: boolean
  consentStatus: 'granted' | 'revoked'
  explicitConsent: boolean
  consentVersion: string
  source: string
  createdAt: string | null
}

const CATEGORY_LABELS: Array<{
  key: keyof Omit<EmailPreferenceUserState['emailNotifications'], 'enabled'>
  label: string
}> = [
  { key: 'taskReminders', label: 'Task Reminders' },
  { key: 'habitReminders', label: 'Habit Reminders' },
  { key: 'spendingAlerts', label: 'Spending & Budget Alerts' },
  { key: 'dailySummary', label: 'Daily Summary' },
  { key: 'weeklySummary', label: 'Weekly Summary' },
  { key: 'monthlySummary', label: 'Monthly Summary' },
]

export function EmailPreferencesClient() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [userState, setUserState] = useState<EmailPreferenceUserState | null>(null)
  const [history, setHistory] = useState<PreferenceLogItem[]>([])
  const [consentChecked, setConsentChecked] = useState(false)

  const loadState = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/notifications/preferences', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'Failed to load email preferences')
      setUserState(json.user)
      setHistory(Array.isArray(json.history) ? json.history : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load email preferences')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadState()
  }, [loadState])

  const submitPreference = async (
    nextEnabled: boolean,
    categories?: Partial<EmailPreferenceUserState['emailNotifications']>,
  ) => {
    if (!userState) return
    setSaving(true)
    setError(null)
    setFeedback(null)
    try {
      const res = await fetch('/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          explicitConsent: nextEnabled ? consentChecked : false,
          source: 'email_preferences_page',
          categories: categories
            ? {
                taskReminders: categories.taskReminders,
                habitReminders: categories.habitReminders,
                spendingAlerts: categories.spendingAlerts,
                dailySummary: categories.dailySummary,
                weeklySummary: categories.weeklySummary,
                monthlySummary: categories.monthlySummary,
              }
            : undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'Failed to update preferences')
      setUserState(json.user)
      setHistory(Array.isArray(json.history) ? json.history : [])
      setConsentChecked(false)
      setFeedback(
        nextEnabled
          ? 'Email notifications enabled with your explicit consent.'
          : 'Email notifications disabled. Mandatory security alerts remain active.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <GlassCard className="p-6">
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Loading your email preferences...
        </p>
      </GlassCard>
    )
  }

  if (!userState) {
    return (
      <GlassCard className="p-6 space-y-3">
        <p className="text-sm text-red-500">{error ?? 'Unable to load preferences.'}</p>
        <GlassButton variant="secondary" size="sm" onClick={() => void loadState()}>
          Retry
        </GlassButton>
      </GlassCard>
    )
  }

  const enabled = userState.emailNotifications.enabled

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          href="/app/profile?tab=notifications"
          className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
          style={{ color: 'var(--text-muted)' }}
        >
          <ArrowLeft size={14} />
          Back to Profile Notifications
        </Link>
        <span className="text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
          {userState.email}
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-500">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-500">
          {feedback}
        </div>
      )}

      <GlassCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Mail size={16} style={{ color: 'var(--accent)' }} />
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Email Notification Status
              </h2>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              You control whether LifeFlow sends reminders, summaries, and community emails to your address.
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
            style={{
              background: enabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
              color: enabled ? '#10b981' : '#ef4444',
            }}
          >
            {enabled ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
            {enabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>

        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl p-3 text-xs"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border-subtle)' }}
        >
          <div>
            <p style={{ color: 'var(--text-muted)' }}>Email Verification</p>
            <p className="font-semibold mt-0.5" style={{ color: userState.emailVerified ? '#10b981' : '#f59e0b' }}>
              {userState.emailVerified ? 'Verified' : 'Not Verified'}
            </p>
          </div>
          <div>
            <p style={{ color: 'var(--text-muted)' }}>Consent Status</p>
            <p className="font-semibold mt-0.5 capitalize" style={{ color: 'var(--text-primary)' }}>
              {userState.emailConsentStatus.replace('_', ' ')}
            </p>
          </div>
          <div>
            <p style={{ color: 'var(--text-muted)' }}>Last Consent Timestamp</p>
            <p className="font-semibold mt-0.5" style={{ color: 'var(--text-primary)' }}>
              {userState.emailConsentAt
                ? new Date(userState.emailConsentAt).toLocaleString()
                : 'Not recorded'}
            </p>
          </div>
        </div>

        {!userState.emailVerified && (
          <div
            className="rounded-xl p-3 text-xs flex items-start gap-2"
            style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.3)', color: '#f59e0b' }}
          >
            <ShieldCheck size={15} className="shrink-0 mt-0.5" />
            <span>
              Your email address is not yet verified. Even if you enable notifications, promotional and community emails remain paused until you verify your email address.
            </span>
          </div>
        )}

        {!enabled ? (
          <div
            className="rounded-xl p-4 space-y-3"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border-subtle)' }}
          >
            <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Explicit Opt-In Consent Required
            </p>
            <label className="flex items-start gap-2.5 text-xs cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I explicitly consent to receive LifeFlow email notifications, reminders, and community updates at{' '}
                <strong className="font-mono">{userState.email}</strong>. I understand I can disable this at any time.
              </span>
            </label>
            <GlassButton
              variant="primary"
              size="sm"
              loading={saving}
              disabled={saving || !consentChecked}
              onClick={() => void submitPreference(true)}
            >
              Enable Email Notifications
            </GlassButton>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {CATEGORY_LABELS.map((cat) => (
                <label
                  key={cat.key}
                  className="flex items-center justify-between rounded-xl px-3 py-2 text-xs cursor-pointer"
                  style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border-subtle)' }}
                >
                  <span style={{ color: 'var(--text-primary)' }}>{cat.label}</span>
                  <input
                    type="checkbox"
                    checked={userState.emailNotifications[cat.key]}
                    disabled={saving}
                    onChange={(e) => {
                      const updated = {
                        ...userState.emailNotifications,
                        [cat.key]: e.target.checked,
                      }
                      void submitPreference(true, updated)
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="flex justify-end">
              <GlassButton
                variant="danger"
                size="sm"
                loading={saving}
                disabled={saving}
                onClick={() => void submitPreference(false)}
              >
                Disable Email Notifications
              </GlassButton>
            </div>
          </div>
        )}
      </GlassCard>

      <GlassCard className="p-5 space-y-3">
        <div className="flex items-center gap-2">
          <History size={15} style={{ color: 'var(--accent)' }} />
          <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            Preference Change History
          </h3>
        </div>
        {history.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No email preference changes recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <th className="py-2 pr-3">Change</th>
                  <th className="py-2 pr-3">Consent</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td className="py-2 pr-3 font-medium" style={{ color: 'var(--text-primary)' }}>
                      {item.previousEnabled ? 'ON' : 'OFF'} → {item.newEnabled ? 'ON' : 'OFF'}
                    </td>
                    <td className="py-2 pr-3 capitalize" style={{ color: 'var(--text-secondary)' }}>
                      {item.consentStatus} {item.explicitConsent ? '(explicit)' : ''}
                    </td>
                    <td className="py-2 pr-3" style={{ color: 'var(--text-muted)' }}>
                      {item.source.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2" style={{ color: 'var(--text-muted)' }}>
                      {item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  )
}
