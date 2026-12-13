'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Circle, Eye, EyeOff, KeyRound, ShieldCheck, AlertTriangle } from 'lucide-react'

export function StaffActivateClient({ token }: { token: string }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<{
    name: string
    maskedEmail: string
    loginId: string
    role: string
  } | null>(null)

  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [activated, setActivated] = useState(false)

  useEffect(() => {
    let active = true
    async function validate() {
      if (!token) {
        setError('Missing activation token.')
        setLoading(false)
        return
      }
      try {
        const res = await fetch(`/api/admin/auth/activate?token=${encodeURIComponent(token)}`, {
          cache: 'no-store',
        })
        const data = await res.json().catch(() => ({}))
        if (!active) return
        if (!res.ok) {
          setError(data?.error || 'Invalid or expired activation link.')
        } else {
          setInfo({
            name: data.name,
            maskedEmail: data.maskedEmail,
            loginId: data.loginId,
            role: data.role,
          })
        }
      } catch {
        if (active) setError('Unable to verify activation link.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void validate()
    return () => {
      active = false
    }
  }, [token])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/auth/activate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || 'Activation failed.')
      } else {
        setActivated(true)
      }
    } catch {
      setError('Network error while activating account.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-border/70 bg-card p-6 shadow-sm space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground">Staff Account Activation</h1>
            <p className="text-xs text-muted-foreground">LifeFlow Central Command Centre</p>
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-muted-foreground py-6 text-center">Validating activation link...</p>
        ) : activated ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 p-3.5 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Your staff account is now active. Gmail OTP verification will be required every time you sign in.
              </span>
            </div>
            <Link
              href="/login"
              className="block w-full text-center rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-90"
            >
              Continue to Sign In
            </Link>
          </div>
        ) : !info ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 p-3.5 text-xs text-rose-700 dark:text-rose-300">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error || 'Activation link unavailable.'}</span>
            </div>
            <Link href="/login" className="block text-center text-xs text-primary hover:underline">
              Return to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-xl border border-border/70 bg-muted/40 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-foreground">{info.name}</p>
              <p className="text-muted-foreground">Email: {info.maskedEmail}</p>
              <p className="text-muted-foreground">Login ID: <span className="font-mono font-semibold text-foreground">{info.loginId}</span></p>
              <p className="text-muted-foreground">Role: <span className="uppercase font-semibold">{info.role}</span></p>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs text-rose-600 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Create Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 12 chars, upper, lower, number, symbol"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 pr-9 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <ul className="mt-1.5 space-y-1">
                {[
                  { label: 'At least 12 characters', met: password.length >= 12 },
                  { label: 'At least one uppercase letter', met: /[A-Z]/.test(password) },
                  { label: 'At least one lowercase letter', met: /[a-z]/.test(password) },
                  { label: 'At least one number', met: /[0-9]/.test(password) },
                  { label: 'At least one special character', met: /[^A-Za-z0-9]/.test(password) },
                ].map(({ label, met }) => (
                  <li key={label} className="flex items-center gap-1.5 text-xs">
                    {met ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className={met ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}>
                      {label}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">Confirm Password</label>
              <div className="relative">
                <input
                  type={showConfirm ? 'text' : 'password'}
                  required
                  minLength={12}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 pr-9 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirm ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {submitting ? 'Activating Account...' : 'Activate Staff Account'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
