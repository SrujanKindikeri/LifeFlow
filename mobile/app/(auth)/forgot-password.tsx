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

  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [sent, setSent] = useState(false)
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
      setSent(true)
      showToast(res.message || 'Check your inbox for reset instructions.', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send reset email', 'danger')
    } finally {
      setBusy(false)
    }
  }

  const handleResetPassword = async () => {
    if (!token.trim() || !password || password !== confirmPassword) {
      showToast('Enter your reset token and matching passwords.', 'warning')
      return
    }
    setBusy(true)
    try {
      const res = await authApi.resetPassword({
        token: token.trim(),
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
        We will email a password reset token to recover access to your account.
      </Text>

      <GlassCard>
        <InputField
          label="Email Address"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <Button title="Send Reset Email" onPress={handleRequestReset} loading={busy} />

        {sent ? (
          <View style={styles.resetSection}>
            <InputField
              label="Reset Token"
              value={token}
              onChangeText={setToken}
              placeholder="Paste token from reset link"
              autoCapitalize="none"
            />
            <InputField
              label="New Password"
              value={password}
              onChangeText={setPassword}
              placeholder="New password"
              secureTextEntry
              autoCapitalize="none"
            />
            <InputField
              label="Confirm New Password"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Confirm new password"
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
  container: { paddingVertical: 20 },
  backBtn: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  backText: { fontSize: 16, fontWeight: '600', marginLeft: 2 },
  title: { fontSize: 28, fontWeight: '800' },
  subtitle: { fontSize: 14, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  resetSection: { marginTop: 22, paddingTop: 18, borderTopWidth: 1, borderTopColor: '#CBD5E133' },
})
