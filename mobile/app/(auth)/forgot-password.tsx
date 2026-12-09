import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../../src/navigation/navigationRef'
import { authApi } from '../../src/api/domain'
import { Button, GlassCard, InputField, Screen } from '../../src/components/ui'
import { useAppTheme, useToast } from '../../src/providers/AppProviders'

export default function ForgotPasswordScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [step, setStep] = useState<'email' | 'otp' | 'password'>('email')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const handleRequestReset = async () => {
    const clean = email.trim().toLowerCase()
    if (!clean) {
      showToast('Enter your account email.', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await authApi.forgotPassword(clean)
      setStep('otp')
      showToast(res.message || 'Check your inbox for a 6-digit reset code.', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send reset code', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyOtp = async () => {
    const cleanEmail = email.trim().toLowerCase()
    const cleanOtp = otp.trim()
    if (!/^\d{6}$/.test(cleanOtp)) {
      showToast('Enter the 6-digit reset code.', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await authApi.verifyPasswordResetOtp(cleanEmail, cleanOtp)
      setResetToken(res.resetToken)
      setStep('password')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid or expired reset code', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async () => {
    if (!resetToken || password.length < 8 || password !== confirmPassword) {
      showToast('Enter matching passwords of at least 8 characters.', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await authApi.resetPassword({
        resetToken,
        password,
        confirmPassword,
      })
      showToast(res.message || 'Password updated!', 'success')
      router.replace('/(auth)/login')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reset failed', 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen contentStyle={styles.container}>
      <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
        <Ionicons name="chevron-back" size={22} color={palette.accent} />
        <Text style={[styles.backText, { color: palette.accent }]}>Sign In</Text>
      </TouchableOpacity>

      <Text style={[styles.title, { color: palette.text }]}>Reset Password</Text>
      <Text style={[styles.subtitle, { color: palette.textMuted }]}>
        We will email a 6-digit verification code to recover access to your account.
      </Text>

      <GlassCard>
        {step === 'email' ? (
          <>
            <InputField
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Button title="Send Reset Code" onPress={handleRequestReset} loading={busy} />
          </>
        ) : null}

        {step === 'otp' ? (
          <View style={styles.resetSection}>
            <InputField
              label="6-Digit Reset Code"
              value={otp}
              onChangeText={setOtp}
              placeholder="123456"
              keyboardType="number-pad"
              autoCapitalize="none"
            />
            <Button title="Verify Code" onPress={handleVerifyOtp} loading={busy} />
          </View>
        ) : null}

        {step === 'password' ? (
          <View style={styles.resetSection}>
            <InputField
              label="New Password"
              value={password}
              onChangeText={setPassword}
              placeholder="At least 8 characters"
              secureTextEntry
              autoCapitalize="none"
            />
            <InputField
              label="Confirm Password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Repeat password"
              secureTextEntry
              autoCapitalize="none"
            />
            <Button title="Update Password" onPress={handleResetPassword} loading={busy} />
          </View>
        ) : null}
      </GlassCard>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  backBtn: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  backText: { fontSize: 16, fontWeight: '600', marginLeft: 2 },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 20, marginBottom: 18 },
  resetSection: { marginTop: 4 },
})
