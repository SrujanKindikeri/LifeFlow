'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { motion } from 'framer-motion'
import { Mail, ArrowLeft, ShieldCheck, Lock } from 'lucide-react'
import { forgotPasswordSchema, type ForgotPasswordInput } from '@/lib/validations'
import { GlassInput } from '@/components/ui/GlassInput'
import { GlassButton } from '@/components/ui/GlassButton'
import { OtpInput } from '@/components/ui/OtpInput'
import { useToast } from '@/components/ui/Toast'

type Step = 'email' | 'otp' | 'password' | 'done'

function ForgotPasswordContent() {
  const router = useRouter()
  const { success, error: toastError } = useToast()

  const [step, setStep] = useState<Step>('email')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [otpError, setOtpError] = useState<string | null>(null)
  const [resetToken, setResetToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
  })

  async function onSubmitEmail(data: ForgotPasswordInput) {
    if (loading) return
    const cleanEmail = data.email.trim().toLowerCase()
    setEmail(cleanEmail)
    setLoading(true)
    try {
      await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      })
    } catch {
      // Never reveal whether email exists
    } finally {
      setLoading(false)
      setStep('otp')
    }
  }

  async function onVerifyOtp() {
    if (otp.length !== 6 || loading) return
    setLoading(true)
    setOtpError(null)
    try {
      const res = await fetch('/api/auth/forgot-password/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp }),
      })
      const json = await res.json()
      if (!res.ok || !json.resetToken) {
        setOtpError(json.error ?? 'Invalid or expired verification code.')
        setOtp('')
        return
      }
      setResetToken(json.resetToken)
      setStep('password')
    } catch {
      setOtpError('Unable to verify code right now. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  async function onResetPassword(e: React.FormEvent) {
    e.preventDefault()
    if (loading) return
    if (password.length < 8) {
      toastError('Password must be at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      toastError('Passwords do not match.')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken, password, confirmPassword }),
      })
      const json = await res.json()
      if (!res.ok) {
        toastError(json.error ?? 'Failed to reset password.')
        return
      }
      success('Password updated! Please sign in.')
      setStep('done')
      setTimeout(() => router.push('/login'), 1200)
    } catch {
      toastError('Something went wrong. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="w-full max-w-[400px]"
    >
      <div
        className="glass-floating glass-catchlight relative rounded-[28px] overflow-hidden"
        style={{ boxShadow: 'var(--glass-shadow-lg)' }}
      >
        <div
          className="absolute inset-x-0 top-0 h-px pointer-events-none"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent)' }}
        />

        <div className="auth-card-pad">
          <div className="flex flex-col items-center mb-7">
            <div
              className="w-14 h-14 rounded-2xl flex items-center justify-center mb-4"
              style={{
                background: 'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
                border: '1px solid rgba(37,99,235,0.18)',
                color: '#2563eb',
              }}
            >
              {step === 'otp' ? <ShieldCheck size={26} /> : step === 'password' ? <Lock size={26} /> : <Mail size={26} />}
            </div>
            <div className="flex items-center gap-1.5 mb-2">
              <span className="text-lg">⚡</span>
              <span className="text-[13px] font-semibold tracking-tight" style={{ color: 'var(--text-muted)' }}>
                LifeFlow
              </span>
            </div>
          </div>

          {step === 'email' && (
            <form onSubmit={handleSubmit(onSubmitEmail)} className="space-y-4">
              <div className="text-center mb-4">
                <h1 className="text-[20px] font-bold tracking-tight mb-1" style={{ color: 'var(--text-primary)' }}>
                  Forgot password
                </h1>
                <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  Enter your registered email to receive a 6-digit password reset code.
                </p>
              </div>

              <GlassInput
                label="Email Address"
                type="email"
                placeholder="you@example.com"
                error={errors.email?.message}
                {...register('email')}
              />

              <GlassButton type="submit" variant="primary" fullWidth size="lg" loading={loading}>
                Send Reset Code
              </GlassButton>
            </form>
          )}

          {step === 'otp' && (
            <div className="space-y-4">
              <div className="text-center mb-2">
                <h1 className="text-[20px] font-bold tracking-tight mb-1" style={{ color: 'var(--text-primary)' }}>
                  Verify your email
                </h1>
                <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  If an account exists for <span className="font-semibold">{email}</span>, we sent a 6-digit reset code.
                </p>
              </div>

              <OtpInput
                value={otp}
                onChange={(v) => {
                  setOtp(v)
                  setOtpError(null)
                }}
                disabled={loading}
                hasError={!!otpError}
                onSubmit={otp.length === 6 ? onVerifyOtp : undefined}
              />

              {otpError && (
                <p className="text-[12px] text-center text-red-600" role="alert">
                  {otpError}
                </p>
              )}

              <GlassButton
                variant="primary"
                fullWidth
                size="lg"
                loading={loading}
                disabled={otp.length !== 6}
                onClick={onVerifyOtp}
              >
                Verify Code
              </GlassButton>

              <button
                type="button"
                onClick={() => {
                  setStep('email')
                  setOtp('')
                  setOtpError(null)
                }}
                className="w-full text-center text-[12px] py-1"
                style={{ color: 'var(--text-muted)' }}
              >
                Use a different email
              </button>
            </div>
          )}

          {step === 'password' && (
            <form onSubmit={onResetPassword} className="space-y-4">
              <div className="text-center mb-2">
                <h1 className="text-[20px] font-bold tracking-tight mb-1" style={{ color: 'var(--text-primary)' }}>
                  Set new password
                </h1>
                <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                  Choose a strong password of at least 8 characters.
                </p>
              </div>

              <GlassInput
                label="New Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
              <GlassInput
                label="Confirm Password"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
              />

              <GlassButton type="submit" variant="primary" fullWidth size="lg" loading={loading}>
                Reset Password
              </GlassButton>
            </form>
          )}

          {step === 'done' && (
            <div className="text-center space-y-3 py-4">
              <h1 className="text-[20px] font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                Password updated
              </h1>
              <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                Redirecting you to Sign In…
              </p>
            </div>
          )}

          <div className="mt-6 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-[13px] font-medium hover:underline"
              style={{ color: 'var(--text-muted)' }}
            >
              <ArrowLeft size={14} /> Back to Sign In
            </Link>
          </div>
        </div>
      </div>
    </motion.div>
  )
}

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <ForgotPasswordContent />
    </Suspense>
  )
}
