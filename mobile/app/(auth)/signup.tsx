import React, { useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../../src/navigation/navigationRef'
import { authApi } from '../../src/api/domain'
import { Button, GlassCard, InputField, Screen } from '../../src/components/ui'
import { useAppTheme, useToast } from '../../src/providers/AppProviders'

export default function SignupScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [acceptLegal, setAcceptLegal] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const handleSignup = async () => {
    if (!name.trim() || !email.trim() || !password) {
      setErrorMsg('Please complete all required fields.')
      return
    }
    if (password.length < 8) {
      setErrorMsg('Password must be at least 8 characters with letters and numbers.')
      return
    }
    if (password !== confirmPassword) {
      setErrorMsg('Passwords do not match.')
      return
    }
    if (!acceptLegal) {
      setErrorMsg('You must read and agree to the Terms & Conditions and Privacy Policy.')
      return
    }

    setErrorMsg(null)
    setLoading(true)
    try {
      const cleanEmail = email.trim().toLowerCase()
      await authApi.signup({
        name: name.trim(),
        email: cleanEmail,
        password,
        confirmPassword,
        acceptLegal: true,
        signupSource: 'android',
      })
      showToast('Verification email sent!', 'success')
      router.replace({
        pathname: '/(auth)/verify-email',
        params: { email: cleanEmail },
      })
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create account.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Screen contentStyle={styles.container}>
      <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
        <Ionicons name="chevron-back" size={22} color={palette.accent} />
        <Text style={[styles.backText, { color: palette.accent }]}>Sign In</Text>
      </TouchableOpacity>

      <Text style={[styles.title, { color: palette.text }]}>Create Account</Text>
      <Text style={[styles.subtitle, { color: palette.textMuted }]}>
        Start organizing money, notes, and activity in one synced LifeFlow workspace.
      </Text>

      <GlassCard>
        <InputField label="Full Name" value={name} onChangeText={setName} placeholder="Alex Rivera" />
        <InputField
          label="Email Address"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
        />
        <InputField
          label="Password"
          value={password}
          onChangeText={setPassword}
          placeholder="8+ chars, upper, lower, number"
          secureTextEntry
          autoCapitalize="none"
        />
        <InputField
          label="Confirm Password"
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          placeholder="Re-enter password"
          secureTextEntry
          autoCapitalize="none"
        />

        <View style={styles.consentRow}>
          <TouchableOpacity
            onPress={() => setAcceptLegal((v) => !v)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: acceptLegal }}
            style={[
              styles.checkbox,
              {
                borderColor: acceptLegal ? palette.accent : palette.border,
                backgroundColor: acceptLegal ? palette.accent : 'transparent',
              },
            ]}
          >
            {acceptLegal ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
          </TouchableOpacity>
          <Text style={[styles.consentText, { color: palette.textMuted }]}>
            I have read and agree to the{' '}
            <Text
              onPress={() => router.push({ pathname: '/legal', params: { docKey: 'terms' } })}
              style={{ color: palette.accent, fontWeight: '700', textDecorationLine: 'underline' }}
            >
              Terms &amp; Conditions
            </Text>{' '}
            and{' '}
            <Text
              onPress={() => router.push({ pathname: '/legal', params: { docKey: 'privacy' } })}
              style={{ color: palette.accent, fontWeight: '700', textDecorationLine: 'underline' }}
            >
              Privacy Policy
            </Text>
            .
          </Text>
        </View>

        {errorMsg ? (
          <View style={[styles.errorBox, { backgroundColor: palette.dangerSoft }]}>
            <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
          </View>
        ) : null}

        <Button
          title="Create LifeFlow Account"
          onPress={handleSignup}
          loading={loading}
          disabled={!acceptLegal}
        />
      </GlassCard>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: { paddingVertical: 20 },
  backBtn: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  backText: { fontSize: 16, fontWeight: '600', marginLeft: 2 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.4 },
  subtitle: { fontSize: 14, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  errorBox: { padding: 12, borderRadius: 12, marginBottom: 14 },
  errorText: { fontSize: 13, fontWeight: '500' },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 14 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  consentText: { flex: 1, fontSize: 12.5, lineHeight: 18 },
})
