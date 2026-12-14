import React, { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  BackHandler,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { legalApi, type MobileLegalDoc } from '../api/domain'
import type { ThemePalette } from '../theme/tokens'

interface LegalConsentModalProps {
  visible: boolean
  palette: ThemePalette
  currentTermsVersion: string
  currentPrivacyVersion: string
  isAdminAccount: boolean
  onAccepted: () => Promise<void> | void
  onSignOut: () => Promise<void> | void
}

export function LegalConsentModal({
  visible,
  palette,
  currentTermsVersion,
  currentPrivacyVersion,
  isAdminAccount,
  onAccepted,
  onSignOut,
}: LegalConsentModalProps) {
  const [checked, setChecked] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [viewingDocKey, setViewingDocKey] = useState<'terms' | 'privacy' | null>(null)
  const [viewingDoc, setViewingDoc] = useState<MobileLegalDoc | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docError, setDocError] = useState<string | null>(null)

  useEffect(() => {
    if (!visible) {
      setChecked(false)
      setErrorMsg(null)
      setViewingDocKey(null)
      setViewingDoc(null)
      setDocError(null)
      return
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (viewingDocKey) {
        setViewingDocKey(null)
        setViewingDoc(null)
        setDocError(null)
      }
      return true
    })
    return () => sub.remove()
  }, [visible, viewingDocKey])

  async function openDoc(key: 'terms' | 'privacy') {
    setViewingDocKey(key)
    setViewingDoc(null)
    setDocError(null)
    setDocLoading(true)
    try {
      const res = await legalApi.getDocuments(key)
      if (!res.document) {
        setDocError('Unable to load document. Please try again.')
        return
      }
      setViewingDoc(res.document)
    } catch (err) {
      setDocError(err instanceof Error ? err.message : 'Unable to load legal document.')
    } finally {
      setDocLoading(false)
    }
  }

  async function handleAccept() {
    if (!checked) {
      setErrorMsg('Please check the box to confirm you agree to the Terms & Conditions and Privacy Policy.')
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      if (isAdminAccount) {
        await legalApi.acceptAdminConsent()
      } else {
        await legalApi.acceptConsent()
      }
      await onAccepted()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record consent. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await onSignOut()
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (viewingDocKey) {
          setViewingDocKey(null)
          setViewingDoc(null)
          setDocError(null)
        }
      }}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.surfaceElevated,
              borderColor: palette.border,
            },
          ]}
        >
          {viewingDocKey ? (
            <View style={{ maxHeight: '100%' }}>
              <View style={styles.docHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.eyebrow, { color: palette.accent }]}>
                    {viewingDoc
                      ? `Version ${viewingDoc.version} • Effective ${viewingDoc.effectiveDate}`
                      : 'Legal Document'}
                  </Text>
                  <Text style={[styles.docTitle, { color: palette.text }]}>
                    {viewingDoc?.title ??
                      (viewingDocKey === 'terms' ? 'Terms & Conditions' : 'Privacy Policy')}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setViewingDocKey(null)
                    setViewingDoc(null)
                    setDocError(null)
                  }}
                  style={[styles.backBtn, { borderColor: palette.border, backgroundColor: palette.surface }]}
                >
                  <Text style={[styles.backBtnText, { color: palette.text }]}>Back</Text>
                </TouchableOpacity>
              </View>

              <ScrollView
                style={[
                  styles.docScroll,
                  { borderColor: palette.border, backgroundColor: palette.surface },
                ]}
                contentContainerStyle={{ padding: 14, gap: 12 }}
              >
                {docLoading ? (
                  <ActivityIndicator color={palette.accent} style={{ marginVertical: 20 }} />
                ) : docError ? (
                  <Text style={{ color: palette.danger, fontSize: 13 }}>{docError}</Text>
                ) : viewingDoc ? (
                  <>
                    <Text style={{ color: palette.textSecondary, fontSize: 12.5, lineHeight: 18 }}>
                      {viewingDoc.summary}
                    </Text>
                    {viewingDoc.sections.map((sec) => (
                      <View key={sec.id} style={{ gap: 5 }}>
                        <Text style={{ color: palette.text, fontSize: 13.5, fontWeight: '700' }}>
                          {sec.heading}
                        </Text>
                        {sec.paragraphs.map((p, idx) => (
                          <Text
                            key={idx}
                            style={{ color: palette.textSecondary, fontSize: 12.5, lineHeight: 18 }}
                          >
                            {p}
                          </Text>
                        ))}
                        {sec.bullets?.map((b, idx) => (
                          <Text
                            key={idx}
                            style={{
                              color: palette.textSecondary,
                              fontSize: 12.5,
                              lineHeight: 18,
                              paddingLeft: 8,
                            }}
                          >
                            • {b}
                          </Text>
                        ))}
                      </View>
                    ))}
                  </>
                ) : null}
              </ScrollView>

              <TouchableOpacity
                onPress={() => {
                  setViewingDocKey(null)
                  setViewingDoc(null)
                  setDocError(null)
                }}
                style={[styles.primaryBtn, { backgroundColor: palette.accent, marginTop: 14 }]}
              >
                <Text style={styles.primaryBtnText}>Back to Agreement</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ gap: 14 }}>
              <View style={[styles.badge, { backgroundColor: `${palette.accent}1A` }]}>
                <Text style={[styles.badgeText, { color: palette.accent }]}>
                  LIFEFLOW LEGAL AGREEMENT
                </Text>
              </View>

              <Text style={[styles.title, { color: palette.text }]}>
                Important – Updated Terms &amp; Conditions
              </Text>

              <Text style={[styles.message, { color: palette.textSecondary }]}>
                We&apos;ve updated our Terms &amp; Conditions and Privacy Policy. Please review and accept these documents to continue using LifeFlow.
              </Text>

              <Text style={[styles.versionsText, { color: palette.textMuted }]}>
                Terms &amp; Conditions v{currentTermsVersion} • Privacy Policy v{currentPrivacyVersion}
              </Text>

              <View style={styles.linksRow}>
                <TouchableOpacity onPress={() => void openDoc('terms')} activeOpacity={0.75}>
                  <Text style={[styles.linkText, { color: palette.accent }]}>
                    Read Terms &amp; Conditions
                  </Text>
                </TouchableOpacity>
                <Text style={{ color: palette.textMuted }}>•</Text>
                <TouchableOpacity onPress={() => void openDoc('privacy')} activeOpacity={0.75}>
                  <Text style={[styles.linkText, { color: palette.accent }]}>
                    Read Privacy Policy
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  setChecked((prev) => {
                    const next = !prev
                    if (next) setErrorMsg(null)
                    return next
                  })
                }}
                style={[
                  styles.checkboxRow,
                  {
                    borderColor: palette.border,
                    backgroundColor: palette.surface,
                  },
                ]}
              >
                <View
                  style={[
                    styles.checkboxBox,
                    {
                      borderColor: checked ? palette.accent : palette.border,
                      backgroundColor: checked ? palette.accent : 'transparent',
                    },
                  ]}
                >
                  {checked ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                </View>
                <Text style={[styles.checkboxLabel, { color: palette.text }]}>
                  I have read and agree to the Terms &amp; Conditions and Privacy Policy.
                </Text>
              </TouchableOpacity>

              {errorMsg ? (
                <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
              ) : null}

              <View style={styles.actionsRow}>
                <TouchableOpacity
                  disabled={submitting || signingOut}
                  onPress={() => void handleSignOut()}
                  style={[
                    styles.secondaryBtn,
                    {
                      borderColor: palette.border,
                      backgroundColor: palette.surface,
                      opacity: submitting || signingOut ? 0.6 : 1,
                    },
                  ]}
                >
                  {signingOut ? (
                    <ActivityIndicator size="small" color={palette.text} />
                  ) : (
                    <Text style={[styles.secondaryBtnText, { color: palette.text }]}>Sign Out</Text>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  disabled={!checked || submitting || signingOut}
                  onPress={() => void handleAccept()}
                  style={[
                    styles.primaryBtn,
                    {
                      flex: 1,
                      backgroundColor: palette.accent,
                      opacity: !checked || submitting || signingOut ? 0.45 : 1,
                    },
                  ]}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryBtnText}>Accept &amp; Continue</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 8, 16, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '86%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 22,
  },
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 26,
  },
  message: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  versionsText: {
    fontSize: 11.5,
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  linkText: {
    fontSize: 13,
    fontWeight: '600',
    textDecorationLine: 'underline',
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 13,
    borderRadius: 16,
    borderWidth: 1,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
  },
  errorText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  primaryBtn: {
    borderRadius: 14,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '600',
  },
  secondaryBtn: {
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  docHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  eyebrow: {
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  docTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginTop: 2,
  },
  backBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  backBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  docScroll: {
    maxHeight: 340,
    borderRadius: 16,
    borderWidth: 1,
  },
})
