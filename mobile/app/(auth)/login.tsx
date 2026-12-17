import React, { useEffect, useState } from 'react'
import { Image, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../../src/navigation/navigationRef'
import { ApiHttpError, getConfiguredApiBaseUrl, setConfiguredApiOverrideUrl } from '../../src/api/client'
import { authApi } from '../../src/api/domain'
import { secureStorage } from '../../src/security/secureStorage'
import { Button, GlassCard, InputField, Screen } from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'

export default function LoginScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { completeLogin, completeAdminLogin } = useAuthSync()
  const { showToast } = useToast()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [keepSignedIn, setKeepSignedIn] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [needsVerifyEmail, setNeedsVerifyEmail] = useState(false)
  const [serverModal, setServerModal] = useState(false)
  const [serverUrl, setServerUrl] = useState('')
  const [serverInput, setServerInput] = useState('')

  useEffect(() => {
    getConfiguredApiBaseUrl()
      .then((u) => {
        setServerUrl(u)
        setServerInput(u)
      })
      .catch(() => undefined)
  }, [])

  const handleLogin = async () => {
    const cleanEmail = email.trim().toLowerCase()
    if (!cleanEmail || !password) {
      setErrorMsg('Please enter both your email and password.')
      return
    }
    setErrorMsg(null)
    setNeedsVerifyEmail(false)
    setLoading(true)
    try {
      await secureStorage.setKeepSignedIn(keepSignedIn)
      const res = await authApi.login(cleanEmail, password, keepSignedIn)
      if (res.isAdminSession && res.adminSessionToken && res.admin) {
        await completeAdminLogin(res.adminSessionToken, res.admin)
        showToast(`Signed in as ${res.admin.role.replace('_', ' ')}`, 'success')
        return
      }
      if (res.twoFactorRequired) {
        router.push({
          pathname: '/(auth)/2fa',
          params: {
            method: res.twoFactorMethod ?? 'email_otp',
            maskedEmail: res.maskedEmail ?? '',
            challengeId: res.challengeId ?? '',
            otpExpiresAt: res.otpExpiresAt ?? '',
            email: cleanEmail,
          },
        })
        return
      }
      await completeLogin(res.user)
      showToast('Welcome back to LifeFlow', 'success')
    } catch (err) {
      if (err instanceof ApiHttpError && err.details?.needsVerification) {
        setNeedsVerifyEmail(true)
      }
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in right now.')
    } finally {
      setLoading(false)
    }
  }

  const handleSaveServerUrl = async () => {
    try {
      const clean = serverInput.trim()
      const updated = await setConfiguredApiOverrideUrl(clean || null)
      setServerUrl(updated)
      setServerModal(false)
      showToast(`Server updated to ${updated}`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid server URL', 'danger')
    }
  }

  return (
    <Screen contentStyle={styles.container}>
      <View style={styles.brandHeader}>
        <View style={styles.logoBox}>
          <Image
            source={require('../../assets/icon.png')}
            style={styles.logoImage}
            resizeMode="cover"
            accessibilityLabel="LifeFlow logo"
          />
        </View>
        <Text style={[styles.title, { color: palette.text }]}>LifeFlow</Text>
        <Text style={[styles.subtitle, { color: palette.textMuted }]}>
          Sign in with your LifeFlow account to sync finances, notes, and activity across web, desktop, and Android.
        </Text>
      </View>

      <GlassCard>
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
          placeholder="Enter your password"
          secureTextEntry
          autoCapitalize="none"
        />

        <TouchableOpacity
          onPress={() => setKeepSignedIn((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: keepSignedIn }}
          style={styles.keepRow}
        >
          <View
            style={[
              styles.keepBox,
              {
                borderColor: keepSignedIn ? palette.accent : palette.border,
                backgroundColor: keepSignedIn ? palette.accent : 'transparent',
              },
            ]}
          >
            {keepSignedIn ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
          </View>
          <Text style={[styles.keepText, { color: palette.textMuted }]}>Keep me signed in</Text>
        </TouchableOpacity>

        {errorMsg ? (
          <View style={[styles.errorBox, { backgroundColor: palette.dangerSoft }]}>
            <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
            {needsVerifyEmail ? (
              <TouchableOpacity
                onPress={() =>
                  router.push({
                    pathname: '/(auth)/verify-email',
                    params: { email: email.trim().toLowerCase() },
                  })
                }
              >
                <Text style={[styles.verifyLink, { color: palette.accent }]}>
                  Resend verification email →
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <Button title="Sign In" onPress={handleLogin} loading={loading} style={{ marginTop: 6 }} />

        <View style={styles.rowLinks}>
          <TouchableOpacity onPress={() => router.push('/(auth)/forgot-password')}>
            <Text style={[styles.linkText, { color: palette.accent }]}>Forgot password?</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.push('/(auth)/signup')}>
            <Text style={[styles.linkText, { color: palette.accent }]}>Create account</Text>
          </TouchableOpacity>
        </View>
      </GlassCard>

      <TouchableOpacity
        onPress={() => setServerModal(true)}
        style={[styles.serverPill, { borderColor: palette.border, backgroundColor: palette.surface }]}
      >
        <Ionicons name="server-outline" size={14} color={palette.textMuted} />
        <Text style={[styles.serverText, { color: palette.textMuted }]} numberOfLines={1}>
          Server: {serverUrl || 'http://172.198.128.166'}
        </Text>
      </TouchableOpacity>

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 14 }}>
        <TouchableOpacity onPress={() => router.push({ pathname: '/legal', params: { docKey: 'terms' } })}>
          <Text style={{ fontSize: 12, color: palette.textMuted, textDecorationLine: 'underline' }}>
            Terms &amp; Conditions
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push({ pathname: '/legal', params: { docKey: 'privacy' } })}>
          <Text style={{ fontSize: 12, color: palette.textMuted, textDecorationLine: 'underline' }}>
            Privacy Policy
          </Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.push({ pathname: '/legal', params: { docKey: 'retention' } })}>
          <Text style={{ fontSize: 12, color: palette.textMuted, textDecorationLine: 'underline' }}>
            Data Retention
          </Text>
        </TouchableOpacity>
      </View>

      <Modal visible={serverModal} transparent animationType="fade" onRequestClose={() => setServerModal(false)}>
        <View style={styles.modalBackdrop}>
          <GlassCard style={styles.modalCard}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>Backend Server URL</Text>
            <Text style={[styles.modalHint, { color: palette.textMuted }]}>
              Default production server is http://172.198.128.166. Set your HTTPS domain once configured.
            </Text>
            <InputField
              label="API URL"
              value={serverInput}
              onChangeText={setServerInput}
              placeholder="http://172.198.128.166"
              autoCapitalize="none"
            />
            <View style={styles.modalActions}>
              <Button
                title="Cancel"
                variant="secondary"
                onPress={() => setServerModal(false)}
                style={{ flex: 1 }}
              />
              <Button title="Save" onPress={handleSaveServerUrl} style={{ flex: 1 }} />
            </View>
          </GlassCard>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 28,
  },
  brandHeader: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logoBox: {
    width: 68,
    height: 68,
    borderRadius: 34,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  logoImage: {
    width: 68,
    height: 68,
    borderRadius: 34,
  },
  title: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    paddingHorizontal: 14,
  },
  errorBox: {
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '500',
  },
  verifyLink: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: '700',
  },
  rowLinks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 18,
  },
  linkText: {
    fontSize: 14,
    fontWeight: '600',
  },
  serverPill: {
    marginTop: 20,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    maxWidth: '90%',
  },
  serverText: {
    fontSize: 12,
    fontWeight: '500',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
  },
  modalHint: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  keepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginTop: 2,
    marginBottom: 12,
  },
  keepBox: {
    width: 19,
    height: 19,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keepText: {
    fontSize: 13,
    fontWeight: '500',
  },
})
