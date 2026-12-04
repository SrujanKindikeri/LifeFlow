import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter, useRouteParams } from '../../src/navigation/navigationRef'
import { authApi } from '../../src/api/domain'
import { Button, GlassCard, InputField, Screen } from '../../src/components/ui'
import { useAppTheme, useToast } from '../../src/providers/AppProviders'

export default function VerifyEmailScreen() {
  const params = useRouteParams<{ email?: string }>()
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [email, setEmail] = useState(params.email ?? '')
  const [loading, setLoading] = useState(false)

  const handleResend = async () => {
    const clean = email.trim().toLowerCase()
    if (!clean) {
      showToast('Enter your email address first.', 'warning')
      return
    }
    setLoading(true)
    try {
      const res = await authApi.resendVerification(clean)
      showToast(res.message || 'Verification email sent!', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to resend email', 'danger')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen contentStyle={styles.container}>
      <GlassCard style={styles.card}>
        <View style={[styles.iconCircle, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="mail-unread-outline" size={30} color={palette.accent} />
        </View>
        <Text style={[styles.title, { color: palette.text }]}>Verify Your Email</Text>
        <Text style={[styles.subtitle, { color: palette.textMuted }]}>
          Open the verification link sent to your inbox, then return here to sign in.
        </Text>

        <View style={{ width: '100%' }}>
          <InputField
            label="Account Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
          />
        </View>

        <Button
          title="Resend Verification Email"
          onPress={handleResend}
          loading={loading}
          style={{ width: '100%', marginTop: 4 }}
        />
        <TouchableOpacity onPress={() => router.replace('/(auth)/login')} style={styles.loginLink}>
          <Text style={[styles.loginLinkText, { color: palette.accent }]}>Back to Sign In</Text>
        </TouchableOpacity>
      </GlassCard>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  card: { alignItems: 'center', paddingVertical: 28 },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: { fontSize: 22, fontWeight: '700', marginBottom: 8 },
  subtitle: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 18 },
  loginLink: { marginTop: 18, padding: 8 },
  loginLinkText: { fontSize: 15, fontWeight: '600' },
})
