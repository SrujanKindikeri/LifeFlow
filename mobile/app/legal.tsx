import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useNavigation } from '@react-navigation/native'
import { legalApi, type MobileLegalDoc } from '../src/api/domain'
import { Badge, GlassCard, Screen } from '../src/components/ui'
import { useAppTheme, useAuthSync } from '../src/providers/AppProviders'

export default function LegalScreen({
  route,
}: {
  route?: { params?: { docKey?: 'terms' | 'privacy' | 'cookies' | 'retention' } }
}) {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { status } = useAuthSync()

  const [selectedKey, setSelectedKey] = useState<'terms' | 'privacy' | 'cookies' | 'retention'>(
    route?.params?.docKey ?? 'terms',
  )
  const [docs, setDocs] = useState<MobileLegalDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [consentHistory, setConsentHistory] = useState<
    Array<{
      consentRecordId: string
      termsVersion: string
      privacyVersion: string
      acceptedAt: string
      consentStatus: string
      signupSource: string
      eventType: string
    }>
  >([])

  const load = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await legalApi.getDocuments()
      setDocs(res.documents ?? [])
      if (status === 'authenticated') {
        const consent = await legalApi.getConsent().catch(() => null)
        if (consent?.consentHistory) setConsentHistory(consent.consentHistory)
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load legal documents.')
    } finally {
      setLoading(false)
    }
  }, [status])

  useEffect(() => {
    void load()
  }, [load])

  const activeDoc = docs.find((d) => d.key === selectedKey) ?? docs[0] ?? null

  return (
    <Screen contentStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={palette.accent} />
          <Text style={[styles.backText, { color: palette.accent }]}>Back</Text>
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: palette.text }]}>Legal &amp; Privacy</Text>
        <View style={{ width: 52 }} />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8, marginBottom: 12 }}
      >
        {(['terms', 'privacy', 'cookies', 'retention'] as const).map((k) => {
          const active = selectedKey === k
          const label =
            k === 'terms'
              ? 'Terms'
              : k === 'privacy'
                ? 'Privacy'
                : k === 'cookies'
                  ? 'Cookies'
                  : 'Data Retention'
          return (
            <TouchableOpacity
              key={k}
              onPress={() => setSelectedKey(k)}
              style={[
                styles.tabChip,
                {
                  borderColor: active ? palette.accent : palette.border,
                  backgroundColor: active ? palette.accent : palette.surface,
                },
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#fff' : palette.text }}>
                {label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </ScrollView>

      {loading ? (
        <GlassCard>
          <ActivityIndicator color={palette.accent} />
        </GlassCard>
      ) : errorMsg ? (
        <GlassCard>
          <Text style={{ color: palette.danger, fontSize: 13 }}>{errorMsg}</Text>
        </GlassCard>
      ) : activeDoc ? (
        <GlassCard style={{ marginBottom: 14 }}>
          <View style={styles.badgeRow}>
            <Badge label={`v${activeDoc.version}`} tone="accent" />
            <Badge label={`Effective ${activeDoc.effectiveDate}`} tone="neutral" />
          </View>
          <Text style={[styles.docTitle, { color: palette.text }]}>{activeDoc.title}</Text>
          <Text style={[styles.docSummary, { color: palette.textMuted }]}>{activeDoc.summary}</Text>

          <View
            style={[
              styles.draftBox,
              { backgroundColor: palette.warningSoft, borderColor: palette.warning },
            ]}
          >
            <Text style={{ color: palette.text, fontSize: 11.5, lineHeight: 17 }}>
              {activeDoc.draftNotice}
            </Text>
          </View>

          <View style={{ gap: 14, marginTop: 14 }}>
            {activeDoc.sections.map((sec) => (
              <View key={sec.id} style={{ gap: 6 }}>
                <Text style={[styles.secHeading, { color: palette.text }]}>{sec.heading}</Text>
                {sec.paragraphs.map((p, i) => (
                  <Text key={i} style={[styles.secBody, { color: palette.textSecondary }]}>
                    {p}
                  </Text>
                ))}
                {(sec.bullets ?? []).map((b, i) => (
                  <Text key={i} style={[styles.secBullet, { color: palette.textMuted }]}>
                    • {b}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </GlassCard>
      ) : null}

      {consentHistory.length > 0 && (
        <GlassCard>
          <Text style={[styles.secHeading, { color: palette.text, marginBottom: 8 }]}>
            Your Consent History
          </Text>
          <View style={{ gap: 8 }}>
            {consentHistory.map((item) => (
              <View
                key={item.consentRecordId}
                style={[styles.historyRow, { borderColor: palette.border }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '700' }}>
                    Terms v{item.termsVersion} · Privacy v{item.privacyVersion}
                  </Text>
                  <Text style={{ color: palette.textMuted, fontSize: 11.5 }}>
                    {new Date(item.acceptedAt).toLocaleString()} · {item.signupSource.toUpperCase()} ·{' '}
                    {item.consentRecordId}
                  </Text>
                </View>
                <Badge
                  label={item.consentStatus}
                  tone={item.consentStatus === 'accepted' ? 'success' : 'neutral'}
                />
              </View>
            ))}
          </View>
        </GlassCard>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  backBtn: { flexDirection: 'row', alignItems: 'center' },
  backText: { fontSize: 15, fontWeight: '600' },
  headerTitle: { fontSize: 17, fontWeight: '700' },
  tabChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  badgeRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  docTitle: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  docSummary: { fontSize: 13, lineHeight: 19, marginBottom: 10 },
  draftBox: { padding: 10, borderRadius: 12, borderWidth: 1 },
  secHeading: { fontSize: 14.5, fontWeight: '700' },
  secBody: { fontSize: 13, lineHeight: 19 },
  secBullet: { fontSize: 12.5, lineHeight: 18, paddingLeft: 6 },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 8,
    borderTopWidth: 1,
  },
})
