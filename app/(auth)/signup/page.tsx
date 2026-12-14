'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { motion } from 'framer-motion'
import { User, Mail, Lock, Eye, EyeOff } from 'lucide-react'
import { signupSchema, type SignupInput } from '@/lib/validations'
import { GlassInput } from '@/components/ui/GlassInput'
import { GlassButton } from '@/components/ui/GlassButton'
import { LegalFooter } from '@/components/legal/LegalFooter'
import { useToast } from '@/components/ui/Toast'

// Inner component that reads search params (must be inside a Suspense boundary)
function SignupForm() {
  const router       = useRouter()
  const searchParams = useSearchParams()
  const { success, error } = useToast()
  const [showPassword, setShowPassword]               = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [legalModal, setLegalModal] = useState<{
    title: string
    version: string
    effectiveDate: string
    sections: Array<{ id: string; heading: string; paragraphs: string[]; bullets?: string[] }>
  } | null>(null)
  const [legalLoading, setLegalLoading] = useState(false)

  // Pre-fill email when coming from the ACCOUNT_NOT_FOUND login redirect
  const prefillEmail = searchParams.get('email') ?? ''

  const { register, handleSubmit, watch, formState: { errors } } = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: { email: prefillEmail, acceptLegal: false as unknown as true },
  })

  const acceptLegalChecked = Boolean(watch('acceptLegal'))

  async function openLegalDoc(key: 'terms' | 'privacy') {
    setLegalLoading(true)
    try {
      const res = await fetch(`/api/legal/documents?key=${key}`)
      const json = await res.json()
      if (res.ok && json.document) {
        setLegalModal(json.document)
      }
    } catch {
      // Fallback: open in new tab if fetch fails
      window.open(key === 'terms' ? '/legal/terms' : '/legal/privacy', '_blank', 'noopener,noreferrer')
    } finally {
      setLegalLoading(false)
    }
  }

  async function onSubmit(data: SignupInput) {
    setLoading(true)
    try {
      const signupSource =
        typeof navigator !== 'undefined' && navigator.userAgent.includes('LifeFlowDesktop/')
          ? 'windows'
          : 'web'
      const res  = await fetch('/api/auth/signup', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ ...data, signupSource }),
      })
      const json = await res.json()
      if (!res.ok) { error(json.error ?? 'Signup failed'); return }
      // Account created — user must verify email before logging in
      success('Account created! Please check your email to verify.')
      router.push(`/check-email?email=${encodeURIComponent(data.email.toLowerCase())}`)
    } catch {
      error('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0,  scale: 1     }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="w-full max-w-[420px]"
    >
      {/* Card */}
      <div
        className="glass-floating glass-catchlight relative rounded-[28px] overflow-hidden"
        style={{ boxShadow: 'var(--glass-shadow-lg)' }}
      >
        {/* Top inner highlight */}
        <div
          className="absolute inset-x-0 top-0 h-px pointer-events-none"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent)' }}
        />

        <div className="auth-card-pad">
          {/* Logo */}
          <div className="flex flex-col items-center mb-8">
            <motion.div
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1,   opacity: 1 }}
              transition={{ delay: 0.1, type: 'spring', stiffness: 400, damping: 20 }}
              className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl mb-5"
              style={{
                background: 'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
                border: '1px solid rgba(37,99,235,0.18)',
                boxShadow: '0 4px 20px rgba(37,99,235,0.12)',
              }}
            >
              ⚡
            </motion.div>
            <h1 className="text-[22px] font-bold tracking-tight mb-1"
              style={{ color: 'var(--text-primary)' }}>
              Create account
            </h1>
            <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              Start managing your life with LifeFlow
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <GlassInput
              label="Full Name"
              type="text"
              placeholder="Alex Johnson"
              autoComplete="name"
              leftIcon={<User size={14} />}
              error={errors.name?.message}
              {...register('name')}
            />

            <GlassInput
              label="Email"
              type="email"
              placeholder="you@example.com"
              autoComplete="email"
              leftIcon={<Mail size={14} />}
              error={errors.email?.message}
              {...register('email')}
            />

            <GlassInput
              label="Password"
              type={showPassword ? 'text' : 'password'}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              leftIcon={<Lock size={14} />}
              rightIcon={
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="transition-colors focus-ring rounded"
                  style={{ color: 'var(--text-muted)' }}
                  tabIndex={-1}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              }
              error={errors.password?.message}
              hint="Must be 8+ characters with a number and uppercase letter"
              {...register('password')}
            />

            <GlassInput
              label="Confirm Password"
              type={showConfirmPassword ? 'text' : 'password'}
              placeholder="Repeat your password"
              autoComplete="new-password"
              leftIcon={<Lock size={14} />}
              rightIcon={
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  className="transition-colors focus-ring rounded"
                  style={{ color: 'var(--text-muted)' }}
                  tabIndex={-1}
                  aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                >
                  {showConfirmPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              }
              error={errors.confirmPassword?.message}
              {...register('confirmPassword')}
            />

            <div className="space-y-1.5 pt-1">
              <label className="flex items-start gap-2.5 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="mt-0.5 rounded border-gray-300"
                  {...register('acceptLegal')}
                />
                <span style={{ color: 'var(--text-muted)' }}>
                  I have read and agree to the{' '}
                  <button
                    type="button"
                    onClick={() => void openLegalDoc('terms')}
                    className="underline font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    Terms &amp; Conditions
                  </button>{' '}
                  and{' '}
                  <button
                    type="button"
                    onClick={() => void openLegalDoc('privacy')}
                    className="underline font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    Privacy Policy
                  </button>
                  .
                </span>
              </label>
              {errors.acceptLegal?.message && (
                <p className="text-[11.5px] font-medium text-rose-500">
                  {errors.acceptLegal.message}
                </p>
              )}
            </div>

            <GlassButton
              type="submit"
              variant="primary"
              fullWidth
              size="lg"
              loading={loading}
              disabled={!acceptLegalChecked}
              className="mt-2"
            >
              Create account
            </GlassButton>
          </form>

          {/* Divider */}
          <div className="flex items-center gap-3 my-6">
            <div className="flex-1 h-px" style={{ background: 'var(--border)' }} />
            <span className="text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-faint)' }}>or</span>
            <div className="flex-1 h-px" style={{ background: 'var(--border)' }} />
          </div>

          {/* Sign in link */}
          <p className="text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Already have an account?{' '}
            <Link
              href="/login"
              className="font-semibold transition-colors"
              style={{ color: 'var(--accent)' }}
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>

      <LegalFooter className="mt-5" />

      {(legalModal || legalLoading) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="glass-floating rounded-3xl max-w-2xl w-full max-h-[82vh] flex flex-col border overflow-hidden"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  {legalLoading ? 'Loading document…' : legalModal?.title}
                </h2>
                {legalModal && (
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Version {legalModal.version} · Effective {legalModal.effectiveDate}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="px-3 py-1 rounded-lg text-xs font-semibold border"
                style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              >
                Close
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {legalModal?.sections.map((sec) => (
                <div key={sec.id} className="space-y-1.5">
                  <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{sec.heading}</h3>
                  {sec.paragraphs.map((p, i) => <p key={i}>{p}</p>)}
                  {sec.bullets && (
                    <ul className="list-disc pl-5 space-y-1">
                      {sec.bullets.map((b, i) => <li key={i}>{b}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </motion.div>
  )
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  )
}
