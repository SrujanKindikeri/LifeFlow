import React, { useCallback, useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import {
  Badge,
  Button,
  EmptyState,
  ErrorBanner,
  GlassCard,
  PageHeader,
  Screen,
  SkeletonCard,
} from '../src/components/ui'
import { invitationsApi, type InvitationRecord } from '../src/api/domain'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

export default function InvitationsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [items, setItems] = useState<InvitationRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await invitationsApi.list()
      setItems(Array.isArray(res.invitations) ? res.invitations : [])
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load invitations')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  async function respond(id: string, action: 'accept' | 'decline') {
    setBusyId(id)
    try {
      await invitationsApi.respond(id, action)
      setItems((prev) =>
        prev.map((inv) => (inv._id === id ? { ...inv, status: action === 'accept' ? 'accepted' : 'declined' } : inv)),
      )
      showToast(action === 'accept' ? 'Invitation accepted' : 'Invitation declined', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'danger')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader title="Invitations" subtitle="Project & collaboration invites" onBack={() => navigation.goBack()} />
      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={load} /> : null}
      {loading ? (
        <SkeletonCard lines={3} />
      ) : items.length === 0 ? (
        <EmptyState icon="mail-open-outline" title="No invitations" subtitle="Project and workspace invitations will appear here." />
      ) : (
        items.map((inv) => (
          <GlassCard key={inv._id} style={{ marginBottom: 10 }}>
            <View style={styles.row}>
              <Text style={[styles.title, { color: palette.text, flex: 1 }]}>
                {inv.projectTitle || 'Workspace Invitation'}
              </Text>
              <Badge
                label={inv.status}
                tone={
                  inv.status === 'accepted'
                    ? 'success'
                    : inv.status === 'declined' || inv.status === 'expired'
                      ? 'danger'
                      : 'warning'
                }
              />
            </View>
            <Text style={[styles.sub, { color: palette.textMuted }]}>
              Invited by {inv.inviterName || inv.inviterPublicId || 'Teammate'} · Role: {inv.role || 'editor'}
            </Text>
            {inv.status === 'pending' ? (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <Button
                  title="Decline"
                  variant="secondary"
                  loading={busyId === inv._id}
                  onPress={() => void respond(inv._id, 'decline')}
                  style={{ flex: 1 }}
                />
                <Button
                  title="Accept"
                  loading={busyId === inv._id}
                  onPress={() => void respond(inv._id, 'accept')}
                  style={{ flex: 1 }}
                />
              </View>
            ) : null}
          </GlassCard>
        ))
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 15.5, fontWeight: '700' },
  sub: { fontSize: 12.5, marginTop: 4 },
})
