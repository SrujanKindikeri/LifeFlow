import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native'
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { notesApi } from '../../src/api/domain'
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  InputField,
  KeyboardAwareModal,
  Screen,
  SyncBanner,
} from '../../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../../src/providers/AppProviders'
import type { NoteColor, NoteRecord, NoteType } from '../../src/types'

type QuickFilter = 'active' | 'pinned' | 'reminders' | 'archived' | 'trash'
type LayoutMode = 'grid' | 'list'

const COLOR_OPTIONS: Array<{ key: NoteColor; label: string; hex: string; tint: string }> = [
  { key: 'default', label: 'Paper', hex: '#94A3B8', tint: 'transparent' },
  { key: 'amber', label: 'Amber', hex: '#F59E0B', tint: 'rgba(245, 158, 11, 0.10)' },
  { key: 'sky', label: 'Sky', hex: '#0EA5E9', tint: 'rgba(14, 165, 233, 0.10)' },
  { key: 'mint', label: 'Mint', hex: '#10B981', tint: 'rgba(16, 185, 129, 0.10)' },
  { key: 'rose', label: 'Rose', hex: '#F43F5E', tint: 'rgba(244, 63, 94, 0.10)' },
  { key: 'lavender', label: 'Lavender', hex: '#8B5CF6', tint: 'rgba(139, 92, 246, 0.10)' },
]

const TEMPLATE_OPTIONS: Array<{ key: NoteType; label: string }> = [
  { key: 'plain', label: 'Plain' },
  { key: 'checklist', label: 'Checklist' },
  { key: 'important', label: 'Important' },
  { key: 'study', label: 'Study' },
  { key: 'work', label: 'Work' },
  { key: 'ideas', label: 'Ideas' },
]

export default function NotesScreen() {
  const { palette } = useAppTheme()
  const { userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()
  const route = useRoute<any>()
  const navigation = useNavigation<any>()

  const [quickFilter, setQuickFilter] = useState<QuickFilter>('active')
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('grid')
  const [search, setSearch] = useState('')
  const [notes, setNotes] = useState<NoteRecord[]>([])
  const [trashNotes, setTrashNotes] = useState<NoteRecord[]>([])
  const [refreshing, setRefreshing] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingNote, setEditingNote] = useState<NoteRecord | null>(null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [folder, setFolder] = useState('')
  const [color, setColor] = useState<NoteColor>('default')
  const [noteType, setNoteType] = useState<NoteType>('plain')
  const [reminderInput, setReminderInput] = useState('')
  const [pinned, setPinned] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    const active = db.listNotes(userId, { archived: false, search })
    const archived = db.listNotes(userId, { archived: true, search })
    setNotes([...active, ...archived])
  }, [db, userId, search])

  const fetchRemote = useCallback(async () => {
    if (!userId) return
    try {
      const res = await notesApi.list({ all: true, includeDeleted: true })
      const all = res.notes ?? []
      const deletedList = all.filter((n) => Boolean(n.deleted))
      const liveList = all.filter((n) => !n.deleted)
      setTrashNotes(deletedList)
      if (db) {
        db.upsertSyncedNotes(userId, liveList)
        loadLocal()
        // Merge extended sticky-note fields returned by server
        setNotes((prev) => {
          const remoteMap = new Map(liveList.map((n) => [n._id, n]))
          return prev.map((local) => {
            const remote = remoteMap.get(local._id)
            return remote ? { ...local, ...remote } : local
          })
        })
      } else {
        setNotes(liveList)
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
    const source = quickFilter === 'trash' ? trashNotes : notes
    return source
      .filter((n) => {
        if (quickFilter === 'trash') return Boolean(n.deleted)
        if (quickFilter === 'archived') return Boolean(n.archived)
        if (n.archived) return false
        if (quickFilter === 'pinned') return Boolean(n.pinned)
        if (quickFilter === 'reminders') return Boolean(n.reminderAt)
        return true
      })
      .filter((n) => {
        if (!q) return true
        return `${n.title} ${n.content} ${n.folder ?? ''} ${n.tags.join(' ')}`
          .toLowerCase()
          .includes(q)
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [notes, trashNotes, quickFilter, search])

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchRemote()
    setRefreshing(false)
  }

  const openNewNote = useCallback(() => {
    setEditingNote(null)
    setTitle('')
    setContent('')
    setTagsText('')
    setFolder('')
    setColor('default')
    setNoteType('plain')
    setReminderInput('')
    setPinned(false)
    setModalOpen(true)
  }, [])

  useEffect(() => {
    if (route.params?.quick === 'create') {
      openNewNote()
      navigation.setParams({ quick: undefined })
    }
  }, [route.params, navigation, openNewNote])

  const openEditNote = (note: NoteRecord) => {
    if (note.deleted) return
    setEditingNote(note)
    setTitle(note.title)
    setContent(note.content)
    setTagsText(note.tags.join(', '))
    setFolder(note.folder ?? '')
    setColor(note.color ?? 'default')
    setNoteType(note.noteType ?? 'plain')
    setReminderInput(note.reminderAt ? note.reminderAt.slice(0, 16).replace('T', ' ') : '')
    setPinned(note.pinned)
    setModalOpen(true)
  }

  const handleSave = async () => {
    const cleanTitle = title.trim()
    const cleanContent = content.trim()
    if (!cleanTitle && !cleanContent) {
      showToast('Enter a note title or content', 'warning')
      return
    }
    const derivedTitle = cleanTitle || cleanContent.split(/\r?\n/)[0].slice(0, 80) || 'Untitled Note'

    let parsedReminder: string | null = null
    if (reminderInput.trim()) {
      const normalized = reminderInput.trim().replace(' ', 'T')
      const dt = new Date(normalized)
      if (Number.isNaN(dt.getTime())) {
        showToast('Invalid reminder date (use YYYY-MM-DD HH:mm)', 'warning')
        return
      }
      parsedReminder = dt.toISOString()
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
          title: derivedTitle,
          content,
          tags: parsedTags,
          pinned,
        })
        if (syncState.isOnline && !editingNote._id.startsWith('local_')) {
          await notesApi
            .update(editingNote._id, {
              title: derivedTitle,
              content,
              tags: parsedTags,
              color,
              folder: folder.trim(),
              noteType,
              pinned,
              reminderAt: parsedReminder,
            })
            .catch(() => null)
        }
      } else {
        if (syncState.isOnline) {
          try {
            const res = await notesApi.create({
              title: derivedTitle,
              content,
              tags: parsedTags,
              color,
              folder: folder.trim(),
              noteType,
              pinned,
              reminderAt: parsedReminder,
            })
            db.upsertSyncedNotes(userId, [res.note])
          } catch {
            db.createNoteOffline(userId, {
              title: derivedTitle,
              content,
              tags: parsedTags,
              pinned,
            })
          }
        } else {
          db.createNoteOffline(userId, {
            title: derivedTitle,
            content,
            tags: parsedTags,
            pinned,
          })
        }
      }

      loadLocal()
      setModalOpen(false)
      void syncNow().then(() => fetchRemote())
      showToast(
        syncState.isOnline
          ? editingNote
            ? 'Sticky note updated'
            : 'Sticky note created'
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
    showToast(note.archived ? 'Note restored from Archive' : 'Note archived', 'success')
  }

  const handleDelete = (note: NoteRecord) => {
    const isTrash = Boolean(note.deleted)
    Alert.alert(
      isTrash ? 'Delete Permanently' : 'Move to Recently Deleted',
      isTrash ? `Permanently erase "${note.title}"?` : `Move "${note.title}" to Recently Deleted?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: isTrash ? 'Erase' : 'Delete',
          style: 'destructive',
          onPress: async () => {
            if (isTrash) {
              await notesApi.remove(note._id, true).catch(() => null)
              setTrashNotes((prev) => prev.filter((n) => n._id !== note._id))
              showToast('Note permanently deleted', 'success')
              return
            }
            if (!db || !userId) return
            db.deleteNoteOffline(userId, note._id)
            loadLocal()
            void syncNow().then(() => fetchRemote())
            showToast('Moved to Recently Deleted', 'success')
          },
        },
      ],
    )
  }

  const handleRestoreFromTrash = async (note: NoteRecord) => {
    try {
      await notesApi.restore(note._id)
      setTrashNotes((prev) => prev.filter((n) => n._id !== note._id))
      await fetchRemote()
      showToast('Note restored', 'success')
    } catch {
      showToast('Could not restore note while offline', 'warning')
    }
  }

  const filterChips: Array<{ key: QuickFilter; label: string }> = [
    { key: 'active', label: 'All' },
    { key: 'pinned', label: 'Pinned' },
    { key: 'reminders', label: 'Reminders' },
    { key: 'archived', label: 'Archived' },
    { key: 'trash', label: 'Trash' },
  ]

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.topHeader}>
        <Text style={[styles.screenTitle, { color: palette.text }]}>Notes</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity
            onPress={() => setLayoutMode((m) => (m === 'grid' ? 'list' : 'grid'))}
            style={[styles.iconBtn, { borderColor: palette.border }]}
          >
            <Ionicons
              name={layoutMode === 'grid' ? 'list-outline' : 'grid-outline'}
              size={18}
              color={palette.text}
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openNewNote}
            style={[styles.addBtn, { backgroundColor: palette.accent }]}
          >
            <Ionicons name="add" size={22} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      <InputField
        value={search}
        onChangeText={setSearch}
        placeholder="Search sticky notes, folders, or tags..."
        autoCapitalize="none"
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterChipsRow}
      >
        {filterChips.map((chip) => {
          const active = quickFilter === chip.key
          return (
            <TouchableOpacity
              key={chip.key}
              onPress={() => setQuickFilter(chip.key)}
              style={[
                styles.filterChip,
                {
                  backgroundColor: active ? palette.accent : 'transparent',
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontWeight: '600',
                  color: active ? '#FFFFFF' : palette.textSecondary,
                }}
              >
                {chip.label}
              </Text>
            </TouchableOpacity>
          )
        })}
      </ScrollView>

      <View style={layoutMode === 'grid' ? styles.gridWrap : undefined}>
        {filteredNotes.length === 0 ? (
          <View style={{ width: '100%' }}>
            <EmptyState
              icon="document-text-outline"
              title={quickFilter === 'trash' ? 'Trash is empty' : 'No sticky notes here'}
              subtitle="Capture thoughts, checklists, or reminders—every edit works offline."
              actionLabel={quickFilter === 'active' ? 'New Sticky Note' : undefined}
              onAction={quickFilter === 'active' ? openNewNote : undefined}
            />
          </View>
        ) : (
          filteredNotes.map((note) => {
            const colorDef =
              COLOR_OPTIONS.find((c) => c.key === (note.color ?? 'default')) ?? COLOR_OPTIONS[0]
            return (
              <GlassCard
                key={note._id}
                style={[
                  styles.noteCard,
                  layoutMode === 'grid' && styles.gridCard,
                  colorDef.tint !== 'transparent'
                    ? { backgroundColor: colorDef.tint, borderColor: `${colorDef.hex}55` }
                    : undefined,
                ]}
              >
                <TouchableOpacity activeOpacity={0.85} onPress={() => openEditNote(note)}>
                  <View style={styles.noteHeader}>
                    <Text style={[styles.noteTitle, { color: palette.text }]} numberOfLines={1}>
                      {note.title || 'Untitled'}
                    </Text>
                    <View style={styles.noteBadges}>
                      {note.pinned && !note.deleted ? (
                        <Ionicons name="pin" size={15} color={palette.accent} />
                      ) : null}
                      {note.syncStatus === 'pending_sync' ? (
                        <Badge label="Offline" tone="warning" />
                      ) : null}
                    </View>
                  </View>

                  <Text
                    style={[styles.noteBody, { color: palette.textSecondary }]}
                    numberOfLines={layoutMode === 'grid' ? 4 : 2}
                  >
                    {note.content || 'Tap to edit sticky note...'}
                  </Text>

                  {(note.folder || note.reminderAt || note.tags.length > 0) ? (
                    <View style={styles.tagRow}>
                      {note.folder ? <Badge label={note.folder} tone="neutral" /> : null}
                      {note.reminderAt ? (
                        <Badge label={`⏰ ${note.reminderAt.slice(0, 10)}`} tone="accent" />
                      ) : null}
                      {note.tags.slice(0, 3).map((t, i) => (
                        <Badge key={`${note._id}-t-${i}`} label={`#${t}`} tone="accent" />
                      ))}
                    </View>
                  ) : null}
                </TouchableOpacity>

                <View style={[styles.noteFooter, { borderTopColor: palette.border }]}>
                  <Text style={[styles.noteDate, { color: palette.textMuted }]}>
                    {note.updatedAt.slice(0, 10)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 14 }}>
                    {note.deleted ? (
                      <TouchableOpacity onPress={() => void handleRestoreFromTrash(note)}>
                        <Ionicons name="refresh-outline" size={18} color={palette.accent} />
                      </TouchableOpacity>
                    ) : (
                      <TouchableOpacity onPress={() => toggleArchive(note)}>
                        <Ionicons
                          name={note.archived ? 'arrow-undo-outline' : 'archive-outline'}
                          size={18}
                          color={palette.textMuted}
                        />
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity onPress={() => handleDelete(note)}>
                      <Ionicons name="trash-outline" size={18} color={palette.danger} />
                    </TouchableOpacity>
                  </View>
                </View>
              </GlassCard>
            )
          })
        )}
      </View>

      <KeyboardAwareModal
        visible={modalOpen}
        animationType="slide"
        onClose={() => setModalOpen(false)}
      >
        <GlassCard style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                {editingNote ? 'Edit Sticky Note' : 'New Sticky Note'}
              </Text>
              <TouchableOpacity onPress={() => setModalOpen(false)}>
                <Ionicons name="close" size={24} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* Color Swatches */}
              <View style={styles.swatchRow}>
                {COLOR_OPTIONS.map((c) => (
                  <TouchableOpacity
                    key={c.key}
                    onPress={() => setColor(c.key)}
                    style={[
                      styles.swatchDot,
                      {
                        backgroundColor: c.hex,
                        borderWidth: color === c.key ? 3 : 0,
                        borderColor: palette.text,
                      },
                    ]}
                  />
                ))}
              </View>

              {/* Template Selector */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {TEMPLATE_OPTIONS.map((tpl) => (
                    <TouchableOpacity
                      key={tpl.key}
                      onPress={() => setNoteType(tpl.key)}
                      style={[
                        styles.tplChip,
                        {
                          backgroundColor: noteType === tpl.key ? palette.accent : 'transparent',
                          borderColor: noteType === tpl.key ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 11.5,
                          fontWeight: '600',
                          color: noteType === tpl.key ? '#FFF' : palette.textSecondary,
                        }}
                      >
                        {tpl.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              <InputField
                label="Title (optional)"
                value={title}
                onChangeText={setTitle}
                placeholder="Quick title..."
              />
              <InputField
                label="Note"
                value={content}
                onChangeText={setContent}
                placeholder="Write anything — saves even without a title..."
                multiline
              />
              <InputField
                label="Folder"
                value={folder}
                onChangeText={setFolder}
                placeholder="Personal, Work, Study..."
              />
              <InputField
                label="Reminder (YYYY-MM-DD HH:mm)"
                value={reminderInput}
                onChangeText={setReminderInput}
                placeholder="2026-12-08 09:00"
                autoCapitalize="none"
              />
              <InputField
                label="Tags (comma separated)"
                value={tagsText}
                onChangeText={setTagsText}
                placeholder="ideas, urgent, study"
                autoCapitalize="none"
              />
              <View style={styles.pinRow}>
                <Text style={[styles.pinLabel, { color: palette.text }]}>Pin to top</Text>
                <Switch value={pinned} onValueChange={setPinned} />
              </View>
              <Button title={editingNote ? 'Update Note' : 'Save Sticky Note'} onPress={handleSave} loading={saving} />
            </ScrollView>
          </GlassCard>
      </KeyboardAwareModal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  topHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  screenTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  filterChipsRow: { flexDirection: 'row', gap: 8, paddingVertical: 8, marginBottom: 6 },
  filterChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 6 },
  gridWrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  gridCard: { width: '48.5%' },
  noteCard: { marginBottom: 12 },
  noteHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  noteTitle: { fontSize: 15.5, fontWeight: '700', flex: 1, marginRight: 6 },
  noteBadges: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteBody: { fontSize: 13, lineHeight: 18.5 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  noteFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  noteDate: { fontSize: 11.5 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, maxHeight: '90%', padding: 20 },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { fontSize: 18, fontWeight: '700' },
  swatchRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  swatchDot: { width: 24, height: 24, borderRadius: 12 },
  tplChip: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5 },
  pinRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  pinLabel: { fontSize: 14.5, fontWeight: '600' },
})
