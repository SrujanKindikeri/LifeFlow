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

    setErrorMsg(null)
    setLoading(true)
    try {
      const cleanEmail = email.trim().toLowerCase()
      await authApi.signup({
        name: name.trim(),
        email: cleanEmail,
        password,
        confirmPassword,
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

        {errorMsg ? (
          <View style={[styles.errorBox, { backgroundColor: palette.dangerSoft }]}>
            <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
          </View>
        ) : null}

        <Button title="Create LifeFlow Account" onPress={handleSignup} loading={loading} />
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
})
