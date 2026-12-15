import React, { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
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
import { draftsApi, type DraftRecord } from '../src/api/domain'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

export default function DraftsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [drafts, setDrafts] = useState<DraftRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await draftsApi.list()
      setDrafts(Array.isArray(res.drafts) ? res.drafts : [])
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load drafts')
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

  async function finalizeDraft(d: DraftRecord) {
    try {
      await draftsApi.finalize(d._id)
      setDrafts((prev) => prev.filter((x) => x._id !== d._id))
      showToast('Draft published', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to publish draft', 'danger')
    }
  }

  function removeDraft(d: DraftRecord) {
    Alert.alert('Discard Draft', 'Delete this saved draft?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await draftsApi.remove(d._id)
            setDrafts((prev) => prev.filter((x) => x._id !== d._id))
            showToast('Draft discarded', 'info')
          } catch {
            showToast('Failed to delete draft', 'danger')
          }
        },
      },
    ])
  }

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader title="Drafts" subtitle="Saved notes, tasks & records" onBack={() => navigation.goBack()} />
      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={load} /> : null}
      {loading ? (
        <SkeletonCard lines={3} />
      ) : drafts.length === 0 ? (
        <EmptyState icon="document-outline" title="No saved drafts" subtitle="Unfinished notes, tasks, or entries appear here." />
      ) : (
        drafts.map((d) => (
          <GlassCard key={d._id} style={{ marginBottom: 10 }}>
            <View style={styles.row}>
              <Text style={[styles.title, { color: palette.text, flex: 1 }]}>
                {d.title || String(d.data?.title ?? d.data?.description ?? 'Untitled Draft')}
              </Text>
              <Badge label={d.type} tone="info" />
            </View>
            <Text style={[styles.sub, { color: palette.textMuted }]}>
              Updated {d.updatedAt ? new Date(d.updatedAt).toLocaleString() : 'Recently'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 10, alignItems: 'center' }}>
              <Button title="Publish" onPress={() => void finalizeDraft(d)} style={{ flex: 1 }} />
              <TouchableOpacity onPress={() => removeDraft(d)} style={{ padding: 10 }}>
                <Ionicons name="trash-outline" size={20} color={palette.danger} />
              </TouchableOpacity>
            </View>
          </GlassCard>
        ))
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 15.5, fontWeight: '700' },
  sub: { fontSize: 12, marginTop: 4 },
})
