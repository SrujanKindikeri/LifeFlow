import React, { useCallback, useEffect, useState } from 'react'
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import {
  Badge,
  BottomSheetModal,
  Button,
  EmptyState,
  ErrorBanner,
  GlassCard,
  InputField,
  PageHeader,
  Screen,
  SegmentedControl,
  SkeletonCard,
} from '../src/components/ui'
import { projectsApi, type ProjectRecord } from '../src/api/domain'
import { useAppTheme, useToast } from '../src/providers/AppProviders'

export default function ProjectsScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [statusFilter, setStatusFilter] = useState<'active' | 'completed' | 'archived'>('active')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  // Detail modal
  const [selected, setSelected] = useState<ProjectRecord | null>(null)
  const [messages, setMessages] = useState<Array<{ _id: string; senderName?: string; content: string; createdAt: string }>>([])
  const [msgText, setMsgText] = useState('')
  const [inviteId, setInviteId] = useState('')

  const loadProjects = useCallback(async () => {
    setErrorMsg(null)
    try {
      const res = await projectsApi.list({ status: statusFilter })
      setProjects(Array.isArray(res.projects) ? res.projects : [])
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load projects')
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await loadProjects()
    setRefreshing(false)
  }, [loadProjects])

  async function handleCreate() {
    if (!title.trim()) {
      showToast('Project title is required', 'warning')
      return
    }
    setSaving(true)
    try {
      const res = await projectsApi.create({
        title: title.trim(),
        description: description.trim() || undefined,
      })
      setProjects((prev) => [res.project, ...prev])
      setCreateOpen(false)
      setTitle('')
      setDescription('')
      showToast('Project created', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create project', 'danger')
    } finally {
      setSaving(false)
    }
  }

  async function openDetail(p: ProjectRecord) {
    setSelected(p)
    try {
      const res = await projectsApi.listMessages(p._id)
      setMessages(Array.isArray(res.messages) ? res.messages : [])
    } catch {
      setMessages([])
    }
  }

  async function handleSendMessage() {
    if (!selected || !msgText.trim()) return
    try {
      const res = await projectsApi.sendMessage(selected._id, msgText.trim())
      setMessages((prev) => [...prev, res.message])
      setMsgText('')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send message', 'danger')
    }
  }

  async function handleInvite() {
    if (!selected || !inviteId.trim()) return
    try {
      await projectsApi.inviteMember(selected._id, inviteId.trim())
      setInviteId('')
      showToast('Invitation sent', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send invitation', 'danger')
    }
  }

  function confirmDelete(p: ProjectRecord) {
    Alert.alert('Delete Project', `Delete "${p.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await projectsApi.remove(p._id)
            setProjects((prev) => prev.filter((x) => x._id !== p._id))
            setSelected(null)
            showToast('Project deleted', 'info')
          } catch {
            showToast('Failed to delete project', 'danger')
          }
        },
      },
    ])
  }

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <PageHeader
        title="Projects"
        subtitle="Workspaces, tasks & collaboration"
        onBack={() => navigation.goBack()}
        right={
          <TouchableOpacity
            onPress={() => setCreateOpen(true)}
            style={[styles.addBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={22} color="#fff" />
          </TouchableOpacity>
        }
      />

      <View style={{ marginBottom: 12 }}>
        <SegmentedControl
          value={statusFilter}
          onChange={setStatusFilter}
          options={[
            { label: 'Active', value: 'active' },
            { label: 'Completed', value: 'completed' },
            { label: 'Archived', value: 'archived' },
          ]}
        />
      </View>

      {errorMsg ? <ErrorBanner message={errorMsg} onRetry={loadProjects} /> : null}

      {loading ? (
        <SkeletonCard lines={3} />
      ) : projects.length === 0 ? (
        <EmptyState
          icon="folder-open-outline"
          title={`No ${statusFilter} projects`}
          subtitle="Create a project to organize tasks and collaborate with teammates."
          action={<Button title="Create Project" onPress={() => setCreateOpen(true)} icon="add-circle-outline" />}
        />
      ) : (
        projects.map((p) => (
          <TouchableOpacity key={p._id} onPress={() => void openDetail(p)} activeOpacity={0.85}>
            <GlassCard style={{ marginBottom: 10 }}>
              <View style={styles.rowBetween}>
                <Text style={[styles.title, { color: palette.text, flex: 1 }]}>{p.title}</Text>
                <Badge label={p.status} tone={p.status === 'completed' ? 'success' : 'info'} />
              </View>
              {p.description ? (
                <Text style={[styles.desc, { color: palette.textSecondary }]} numberOfLines={2}>
                  {p.description}
                </Text>
              ) : null}
              <Text style={[styles.meta, { color: palette.textMuted }]}>
                {p.completedTaskCount ?? 0}/{p.taskCount ?? 0} tasks completed
              </Text>
            </GlassCard>
          </TouchableOpacity>
        ))
      )}

      <BottomSheetModal visible={createOpen} onClose={() => setCreateOpen(false)} title="New Project">
        <InputField label="Project Name" value={title} onChangeText={setTitle} placeholder="Website Redesign" />
        <InputField label="Description" value={description} onChangeText={setDescription} placeholder="Scope and goals..." multiline />
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button title="Cancel" variant="secondary" onPress={() => setCreateOpen(false)} style={{ flex: 1 }} />
          <Button title="Create" onPress={handleCreate} loading={saving} style={{ flex: 1 }} />
        </View>
      </BottomSheetModal>

      <BottomSheetModal
        visible={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected?.title ?? 'Project'}
      >
        {selected ? (
          <View>
            {selected.description ? (
              <Text style={[styles.desc, { color: palette.textSecondary, marginBottom: 12 }]}>
                {selected.description}
              </Text>
            ) : null}
            <Text style={[styles.subTitle, { color: palette.text }]}>Invite Collaborator</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 12 }}>
              <View style={{ flex: 1 }}>
                <InputField
                  value={inviteId}
                  onChangeText={setInviteId}
                  placeholder="Email or LifeFlow ID (LF-...)"
                  autoCapitalize="none"
                />
              </View>
              <Button title="Invite" onPress={handleInvite} />
            </View>

            <Text style={[styles.subTitle, { color: palette.text }]}>Team Messages</Text>
            {messages.length === 0 ? (
              <Text style={[styles.meta, { color: palette.textMuted, marginBottom: 10 }]}>No messages yet.</Text>
            ) : (
              messages.slice(-5).map((m) => (
                <GlassCard key={m._id} variant="subtle" style={{ marginBottom: 6, padding: 10 }}>
                  <Text style={{ color: palette.accent, fontSize: 11.5, fontWeight: '700' }}>
                    {m.senderName || 'Member'}
                  </Text>
                  <Text style={{ color: palette.text, fontSize: 13.5, marginTop: 2 }}>{m.content}</Text>
                </GlassCard>
              ))
            )}
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6 }}>
              <View style={{ flex: 1 }}>
                <InputField value={msgText} onChangeText={setMsgText} placeholder="Write a message..." />
              </View>
              <Button title="Send" onPress={handleSendMessage} />
            </View>
            <Button
              title="Delete Project"
              variant="danger"
              onPress={() => confirmDelete(selected)}
              style={{ marginTop: 12 }}
            />
          </View>
        ) : null}
      </BottomSheetModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  addBtn: { width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 16, fontWeight: '700' },
  subTitle: { fontSize: 14, fontWeight: '700', marginBottom: 6 },
  desc: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  meta: { fontSize: 12, marginTop: 8, fontWeight: '600' },
})
