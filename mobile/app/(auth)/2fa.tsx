import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter, useRouteParams } from '../../src/navigation/navigationRef'
import { authApi } from '../../src/api/domain'
import { Button, GlassCard, InputField, Screen } from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'

export default function TwoFactorScreen() {
  const params = useRouteParams<{
    method?: string
    maskedEmail?: string
    challengeId?: string
    otpExpiresAt?: string
  }>()
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { completeLogin, completeAdminLogin } = useAuthSync()
  const { showToast } = useToast()

  const isEmailOtp = params.method !== 'totp'
  const [code, setCode] = useState('')
  const [isRecovery, setIsRecovery] = useState(false)
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [cooldown, setCooldown] = useState(60)
  const [expiresAt, setExpiresAt] = useState(
    params.otpExpiresAt || new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  )
  const [secondsLeft, setSecondsLeft] = useState(300)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    const timer = setInterval(() => {
      setCooldown((c) => (c > 0 ? c - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const updateExpiry = () => {
      const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
      setSecondsLeft(diff)
    }
    updateExpiry()
    const timer = setInterval(updateExpiry, 1000)
    return () => clearInterval(timer)
  }, [expiresAt])

  const formatCountdown = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

  const handleVerify = async () => {
    const clean = code.trim()
    if (!clean) {
      setErrorMsg('Enter your verification code.')
      return
    }
    setErrorMsg(null)
    setLoading(true)
    try {
      const res = isEmailOtp
        ? await authApi.verifyEmailOtp2fa(clean, params.challengeId)
        : await authApi.verifyTotp2fa(clean, isRecovery)

      if (res.isAdminSession && res.adminSessionToken && res.admin) {
        await completeAdminLogin(res.adminSessionToken, res.admin)
        showToast(`Signed in as ${res.admin.role.replace('_', ' ')}`, 'success')
        return
      }
      if (res.user) {
        await completeLogin(res.user)
      }
      showToast('Verification successful', 'success')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid verification code.')
    } finally {
      setLoading(false)
    }
  }

  const handleResendEmailOtp = async () => {
    if (cooldown > 0 || resending) return
    setResending(true)
    setErrorMsg(null)
    try {
      const res = await authApi.resendEmail2faOtp(params.challengeId)
      if (res.otpExpiresAt) setExpiresAt(res.otpExpiresAt)
      setCooldown(res.resendCooldownSeconds ?? 60)
      setCode('')
      showToast(res.message || 'Verification code resent', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to resend code', 'danger')
    } finally {
      setResending(false)
    }
  }

  const handleChangeAccount = async () => {
    await authApi.cancelLoginChallenge().catch(() => undefined)
    router.back()
  }

  return (
    <Screen contentStyle={styles.container}>
      <TouchableOpacity onPress={handleChangeAccount} style={styles.backBtn}>
        <Ionicons name="chevron-back" size={22} color={palette.accent} />
        <Text style={[styles.backText, { color: palette.accent }]}>Change account</Text>
      </TouchableOpacity>

      <GlassCard>
        <View style={[styles.iconCircle, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="shield-checkmark-outline" size={28} color={palette.accent} />
        </View>
        <Text style={[styles.title, { color: palette.text }]}>
          {isEmailOtp ? 'Verify your email' : 'Two-Factor Authentication'}
        </Text>
        <Text style={[styles.subtitle, { color: palette.textMuted }]}>
          {isEmailOtp
            ? `Enter the 6-digit code sent to ${params.maskedEmail || 'your email'}.`
            : isRecovery
              ? 'Enter one of your backup recovery codes.'
              : 'Enter the 6-digit code from your authenticator app.'}
        </Text>

        <InputField
          label={isRecovery ? 'Recovery Code' : 'Verification Code'}
          value={code}
          onChangeText={setCode}
          placeholder={isRecovery ? 'XXXX-XXXX' : '123456'}
          keyboardType={isRecovery ? 'default' : 'number-pad'}
          autoCapitalize="none"
        />

        {isEmailOtp ? (
          <Text style={[styles.countdown, { color: secondsLeft > 0 ? palette.textMuted : palette.danger }]}>
            {secondsLeft > 0
              ? `Code expires in ${formatCountdown(secondsLeft)}`
              : 'Code expired — tap Resend Email OTP'}
          </Text>
        ) : null}

        {errorMsg ? (
          <View style={[styles.errorBox, { backgroundColor: palette.dangerSoft }]}>
            <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
          </View>
        ) : null}

        <Button
          title="Verify & Sign In"
          onPress={handleVerify}
          loading={loading}
          disabled={isEmailOtp && secondsLeft === 0}
        />

        {isEmailOtp ? (
          <TouchableOpacity
            onPress={handleResendEmailOtp}
            disabled={resending || cooldown > 0}
            style={styles.toggleBtn}
          >
            <Text style={[styles.toggleText, { color: palette.accent, opacity: cooldown > 0 ? 0.55 : 1 }]}>
              {resending
                ? 'Sending code...'
                : cooldown > 0
                  ? `Resend Email OTP (${cooldown}s)`
                  : 'Resend Email OTP'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={() => setIsRecovery((prev) => !prev)} style={styles.toggleBtn}>
            <Text style={[styles.toggleText, { color: palette.accent }]}>
              {isRecovery ? 'Use 6-digit authenticator code instead' : 'Use a recovery code instead'}
            </Text>
          </TouchableOpacity>
        )}
      </GlassCard>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  backBtn: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  backText: { fontSize: 16, fontWeight: '600', marginLeft: 2 },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 20, marginBottom: 18 },
  countdown: { fontSize: 12.5, textAlign: 'center', marginBottom: 12, fontWeight: '500' },
  errorBox: { padding: 12, borderRadius: 12, marginBottom: 12 },
  errorText: { fontSize: 13, fontWeight: '500' },
  toggleBtn: { alignItems: 'center', marginTop: 16, padding: 6 },
  toggleText: { fontSize: 14, fontWeight: '600' },
})
