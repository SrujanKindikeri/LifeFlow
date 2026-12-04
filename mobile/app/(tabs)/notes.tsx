import React, { useCallback, useMemo, useState } from 'react'
import { Alert, Modal, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { notesApi } from '../../src/api/domain'
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  InputField,
  Screen,
  SegmentedControl,
  SyncBanner,
} from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import type { NoteRecord } from '../../src/types'

export default function NotesScreen() {
  const { palette } = useAppTheme()
  const { userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()

  const [viewMode, setViewMode] = useState<'active' | 'archived'>('active')
  const [search, setSearch] = useState('')
  const [notes, setNotes] = useState<NoteRecord[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingNote, setEditingNote] = useState<NoteRecord | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [pinned, setPinned] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    setNotes(db.listNotes(userId, { archived: viewMode === 'archived', search }))
  }, [db, userId, viewMode, search])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const res = await notesApi.list({ all: true })
      if (db) {
        db.upsertSyncedNotes(userId, res.notes)
        loadLocal()
      } else {
        setNotes(res.notes)
      }
    } catch {
      loadLocal()
    }
  }, [db, userId, loadLocal])

  useFocusEffect(
    useCallback(() => {
      loadLocal()
      void fetchRemote()
    }, [loadLocal, fetchRemote]),
  )

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return notes.filter((n) => {
      if (Boolean(n.archived) !== (viewMode === 'archived')) return false
      if (!q) return true
      return `${n.title} ${n.content} ${n.tags.join(' ')}`.toLowerCase().includes(q)
    })
  }, [notes, viewMode, search])

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchRemote()
    loadLocal()
    setRefreshing(false)
  }

  const openNewNote = () => {
    setEditingNote(null)
    setTitle('')
    setContent('')
    setTagsText('')
    setPinned(false)
    setModalOpen(true)
  }

  const openEditNote = (note: NoteRecord) => {
    setEditingNote(note)
    setTitle(note.title)
    setContent(note.content)
    setTagsText(note.tags.join(', '))
    setPinned(note.pinned)
    setModalOpen(true)
  }

  const handleSave = async () => {
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      showToast('Enter a note title', 'warning')
      return
    }
    if (!userId || !db) return

    setSaving(true)
    try {
      const parsedTags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)

      if (editingNote) {
        db.updateNoteOffline(userId, editingNote._id, {
          title: cleanTitle,
          content,
          tags: parsedTags,
          pinned,
        })
      } else {
        db.createNoteOffline(userId, {
          title: cleanTitle,
          content,
          tags: parsedTags,
          pinned,
        })
      }
      loadLocal()
      setModalOpen(false)
      void syncNow().then(() => loadLocal())
      showToast(
        syncState.isOnline
          ? editingNote
            ? 'Note updated'
            : 'Note created'
          : 'Saved offline — queued to sync',
        'success',
      )
    } finally {
      setSaving(false)
    }
  }

  const toggleArchive = (note: NoteRecord) => {
    if (!db || !userId) return
    db.updateNoteOffline(userId, note._id, { archived: !note.archived })
    loadLocal()
    void syncNow()
    showToast(note.archived ? 'Note restored' : 'Note archived', 'success')
  }

  const handleDelete = (note: NoteRecord) => {
    Alert.alert('Delete Note', `Delete "${note.title}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (!db || !userId) return
          db.deleteNoteOffline(userId, note._id)
          loadLocal()
          void syncNow()
          showToast('Note deleted', 'success')
        },
      },
    ])
  }

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.topHeader}>
        <Text style={[styles.screenTitle, { color: palette.text }]}>Notes</Text>
        <TouchableOpacity
          onPress={openNewNote}
          style={[styles.addBtn, { backgroundColor: palette.accent }]}
        >
          <Ionicons name="add" size={22} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      <InputField
        value={search}
        onChangeText={setSearch}
        placeholder="Search titles, text, or tags..."
        autoCapitalize="none"
      />

      <SegmentedControl
        value={viewMode}
        onChange={setViewMode}
        options={[
          { label: 'Active', value: 'active' },
          { label: 'Archived', value: 'archived' },
        ]}
      />

      <View style={{ marginTop: 14 }}>
        {filteredNotes.length === 0 ? (
          <EmptyState
            icon="document-text-outline"
            title={viewMode === 'archived' ? 'Archive is empty' : 'No notes yet'}
            subtitle="Write ideas, lists, or reminders—every edit works seamlessly offline."
            actionLabel={viewMode === 'active' ? 'Create Note' : undefined}
            onAction={viewMode === 'active' ? openNewNote : undefined}
          />
        ) : (
          filteredNotes.map((note) => (
            <GlassCard key={note._id} style={styles.noteCard}>
              <TouchableOpacity activeOpacity={0.85} onPress={() => openEditNote(note)}>
                <View style={styles.noteHeader}>
                  <Text style={[styles.noteTitle, { color: palette.text }]} numberOfLines={1}>
                    {note.title}
                  </Text>
                  <View style={styles.noteBadges}>
                    {note.pinned ? <Ionicons name="pin" size={16} color={palette.accent} /> : null}
                    {note.syncStatus === 'pending_sync' ? <Badge label="Offline" tone="warning" /> : null}
                  </View>
                </View>

                <Text style={[styles.noteBody, { color: palette.textSecondary }]} numberOfLines={3}>
                  {note.content || 'Tap to add details...'}
                </Text>

                {note.tags.length > 0 ? (
                  <View style={styles.tagRow}>
                    {note.tags.slice(0, 4).map((t, i) => (
                      <Badge key={`${note._id}-t-${i}`} label={`#${t}`} tone="accent" />
                    ))}
                  </View>
                ) : null}
              </TouchableOpacity>

              <View style={[styles.noteFooter, { borderTopColor: palette.border }]}>
                <Text style={[styles.noteDate, { color: palette.textMuted }]}>
                  {note.updatedAt.slice(0, 10)}
                </Text>
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  <TouchableOpacity onPress={() => toggleArchive(note)}>
                    <Ionicons
                      name={note.archived ? 'arrow-undo-outline' : 'archive-outline'}
                      size={18}
                      color={palette.textMuted}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDelete(note)}>
                    <Ionicons name="trash-outline" size={18} color={palette.danger} />
                  </TouchableOpacity>
                </View>
              </View>
            </GlassCard>
          ))
        )}
      </View>

      <Modal visible={modalOpen} transparent animationType="slide" onRequestClose={() => setModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <GlassCard style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingNote ? 'Edit Note' : 'New Note'}
              </Text>
              <TouchableOpacity onPress={() => setModalOpen(false)}>
                <Ionicons name="close" size={24} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <InputField label="Title" value={title} onChangeText={setTitle} placeholder="Note title" />
              <InputField
                label="Content"
                value={content}
                onChangeText={setContent}
                placeholder="Write your thoughts..."
                multiline
              />
              <InputField
                label="Tags (comma separated)"
                value={tagsText}
                onChangeText={setTagsText}
                placeholder="finance, ideas, travel"
                autoCapitalize="none"
              />
              <View style={styles.pinRow}>
                <Text style={[styles.pinLabel, { color: palette.text }]}>Pin to top</Text>
                <Switch value={pinned} onValueChange={setPinned} />
              </View>
              <Button title={editingNote ? 'Update Note' : 'Save Note'} onPress={handleSave} loading={saving} />
            </ScrollView>
          </GlassCard>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  addBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  noteCard: { marginBottom: 12 },
  noteHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  noteTitle: { fontSize: 16, fontWeight: '700', flex: 1, marginRight: 8 },
  noteBadges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteBody: { fontSize: 13.5, lineHeight: 19 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  noteFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  noteDate: { fontSize: 12 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '88%', padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  pinRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  pinLabel: { fontSize: 14.5, fontWeight: '600' },
})
