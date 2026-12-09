import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Image,
  Modal,
  NativeModules,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { vaultApi } from '../src/api/domain'
import {
  Badge,
  Button,
  EmptyState,
  GlassCard,
  InputField,
  Screen,
} from '../src/components/ui'
import { useAppTheme, useToast } from '../src/providers/AppProviders'
import type {
  VaultDocumentItem,
  VaultFolderItem,
  VaultUsageSummary,
} from '../src/types'

interface StagedPickedFile {
  uri: string
  name: string
  type: string
  size: number
}

interface NativeFileBridge {
  pickFilesAsync(allowMultiple: boolean): Promise<StagedPickedFile[]>
  cleanupStagedFilesAsync(): Promise<boolean>
  saveDownloadedBase64Async(
    filename: string,
    mimeType: string | null,
    base64Data: string,
  ): Promise<{ location: string; uri: string }>
}

function getFileBridge(): NativeFileBridge | null {
  return (NativeModules?.LifeFlowFile as NativeFileBridge | undefined) ?? null
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function decodeBase64ToText(base64: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '')
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const a = chars.indexOf(clean[i] ?? 'A')
    const b = chars.indexOf(clean[i + 1] ?? 'A')
    const c = clean[i + 2] === '=' ? -1 : chars.indexOf(clean[i + 2] ?? 'A')
    const d = clean[i + 3] === '=' ? -1 : chars.indexOf(clean[i + 3] ?? 'A')
    bytes.push((a << 2) | (b >> 4))
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2))
    if (d >= 0) bytes.push(((c & 3) << 6) | d)
  }
  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes))
  } catch {
    return bytes.map((v) => String.fromCharCode(v)).join('')
  }
}

export default function VaultScreen() {
  const router = useAppRouter()
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [documents, setDocuments] = useState<VaultDocumentItem[]>([])
  const [folders, setFolders] = useState<VaultFolderItem[]>([])
  const [usage, setUsage] = useState<VaultUsageSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const [searchQuery, setSearchQuery] = useState('')
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all')
  const [vaultView, setVaultView] = useState<'all' | 'recents' | 'favorites' | 'trash'>('all')
  const [sortBy, setSortBy] = useState<'date' | 'name' | 'type' | 'size'>('date')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')

  // Short-lived in-memory unlock tickets (never persisted to disk)
  const [docTickets, setDocTickets] = useState<Record<string, { ticket: string; expiresAt: number }>>({})
  const [folderTickets, setFolderTickets] = useState<Record<string, { ticket: string; expiresAt: number }>>({})
  const lockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Upload modal state
  const [uploadModal, setUploadModal] = useState(false)
  const [pickedFiles, setPickedFiles] = useState<StagedPickedFile[]>([])
  const [uploadFolderId, setUploadFolderId] = useState<string>('')
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadTags, setUploadTags] = useState('')
  const [uploadDesc, setUploadDesc] = useState('')
  const [uploadPin, setUploadPin] = useState('')
  const [uploading, setUploading] = useState(false)

  // Folder create modal
  const [folderModal, setFolderModal] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderPin, setFolderPin] = useState('')
  const [creatingFolder, setCreatingFolder] = useState(false)

  // PIN unlock prompt modal
  const [unlockModal, setUnlockModal] = useState<{
    kind: 'doc' | 'folder'
    doc?: VaultDocumentItem
    folder?: VaultFolderItem
    afterAction?: 'preview' | 'download'
  } | null>(null)
  const [unlockPin, setUnlockPin] = useState('')
  const [unlockBusy, setUnlockBusy] = useState(false)

  // Manage Document modal (rename, move, tags, PIN, delete)
  const [manageDoc, setManageDoc] = useState<VaultDocumentItem | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editTags, setEditTags] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editFolderId, setEditFolderId] = useState<string>('')
  const [docPinNew, setDocPinNew] = useState('')
  const [docPinCurrent, setDocPinCurrent] = useState('')
  const [savingDoc, setSavingDoc] = useState(false)

  // Preview modal
  const [previewData, setPreviewData] = useState<{
    doc: VaultDocumentItem
    kind: 'image' | 'text' | 'binary'
    imageDataUri?: string
    textBody?: string
  } | null>(null)

  const lockAllTickets = useCallback(() => {
    setDocTickets({})
    setFolderTickets({})
    setPreviewData(null)
  }, [])

  const scheduleAutoLock = useCallback(
    (minutes: number) => {
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current)
      const ms = Math.max(1, minutes) * 60_000
      lockTimerRef.current = setTimeout(() => {
        lockAllTickets()
      }, ms)
    },
    [lockAllTickets],
  )

  useEffect(() => {
    return () => {
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current)
    }
  }, [])

  const fetchVault = useCallback(async () => {
    try {
      const res = await vaultApi.listDocuments({
        q: searchQuery.trim() || undefined,
        folderId: vaultView === 'all' && selectedFolderId !== 'all' ? selectedFolderId : undefined,
        view: vaultView,
        sort: sortBy,
        order: sortOrder,
      })
      setDocuments(res.documents ?? [])
      setFolders(res.folders ?? [])
      setUsage(res.usage ?? null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load Document Vault', 'danger')
    } finally {
      setLoading(false)
    }
  }, [searchQuery, selectedFolderId, vaultView, sortBy, sortOrder, showToast])

  useFocusEffect(
    useCallback(() => {
      void fetchVault()
      return () => {
        // Auto-lock sensitive previews when navigating away from Vault
        lockAllTickets()
      }
    }, [fetchVault, lockAllTickets]),
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    await fetchVault()
    setRefreshing(false)
  }

  const getValidDocTicket = (docId: string): string | undefined => {
    const entry = docTickets[docId]
    if (!entry || Date.now() >= entry.expiresAt) return undefined
    return entry.ticket
  }

  const getValidFolderTicket = (folderId: string | null): string | undefined => {
    if (!folderId) return undefined
    const entry = folderTickets[folderId]
    if (!entry || Date.now() >= entry.expiresAt) return undefined
    return entry.ticket
  }

  const handlePickAndOpenUpload = async () => {
    const bridge = getFileBridge()
    if (!bridge) {
      showToast('Native file picker is unavailable in this environment.', 'warning')
      return
    }
    try {
      const files = await bridge.pickFilesAsync(true)
      if (!files || files.length === 0) return
      setPickedFiles(files)
      setUploadTitle(files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : '')
      setUploadFolderId(selectedFolderId !== 'all' && selectedFolderId !== 'root' ? selectedFolderId : '')
      setUploadModal(true)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'File selection cancelled', 'warning')
    }
  }

  const handleUploadSubmit = async () => {
    if (pickedFiles.length === 0) return
    if (uploadPin.trim() && !/^\d{4,8}$/.test(uploadPin.trim())) {
      showToast('PIN must be 4 to 8 digits.', 'warning')
      return
    }
    setUploading(true)
    try {
      const res = await vaultApi.uploadDocuments({
        files: pickedFiles,
        folderId: uploadFolderId || null,
        title: uploadTitle.trim() || undefined,
        tags: uploadTags.trim() || undefined,
        description: uploadDesc.trim() || undefined,
        pin: uploadPin.trim() || undefined,
      })
      const bridge = getFileBridge()
      await bridge?.cleanupStagedFilesAsync().catch(() => undefined)

      if (res.rejectedFiles?.length > 0) {
        const firstErr = res.rejectedFiles[0]
        showToast(`${firstErr.filename}: ${firstErr.reason}`, 'warning')
      }
      if (res.documents?.length > 0) {
        showToast(`${res.documents.length} encrypted file(s) added to Vault`, 'success')
      }
      setUploadModal(false)
      setPickedFiles([])
      setUploadTitle('')
      setUploadTags('')
      setUploadDesc('')
      setUploadPin('')
      await fetchVault()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed', 'danger')
    } finally {
      setUploading(false)
    }
  }

  const performPreview = async (
    doc: VaultDocumentItem,
    explicitDocTicket?: string,
    explicitFolderTicket?: string,
  ) => {
    const dTicket = explicitDocTicket ?? getValidDocTicket(doc.id)
    const fTicket = explicitFolderTicket ?? getValidFolderTicket(doc.folderId)

    if (doc.folderPinProtected && !fTicket && doc.folderId) {
      const folder = folders.find((f) => f.id === doc.folderId)
      if (folder) {
        setUnlockPin('')
        setUnlockModal({ kind: 'folder', folder, doc, afterAction: 'preview' })
        return
      }
    }
    if (doc.pinProtected && !dTicket) {
      setUnlockPin('')
      setUnlockModal({ kind: 'doc', doc, afterAction: 'preview' })
      return
    }

    try {
      const dl = await vaultApi.downloadDocument(doc.id, {
        mode: 'inline',
        docTicket: dTicket,
        folderTicket: fTicket,
      })
      const ext = doc.extension.toLowerCase()
      if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
        setPreviewData({
          doc,
          kind: 'image',
          imageDataUri: `data:${dl.contentType || 'image/png'};base64,${dl.base64}`,
        })
      } else if (ext === 'txt') {
        setPreviewData({
          doc,
          kind: 'text',
          textBody: decodeBase64ToText(dl.base64).slice(0, 12_000),
        })
      } else {
        setPreviewData({ doc, kind: 'binary' })
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to preview document', 'danger')
    }
  }

  const performDownload = async (
    doc: VaultDocumentItem,
    explicitDocTicket?: string,
    explicitFolderTicket?: string,
  ) => {
    const dTicket = explicitDocTicket ?? getValidDocTicket(doc.id)
    const fTicket = explicitFolderTicket ?? getValidFolderTicket(doc.folderId)

    if (doc.folderPinProtected && !fTicket && doc.folderId) {
      const folder = folders.find((f) => f.id === doc.folderId)
      if (folder) {
        setUnlockPin('')
        setUnlockModal({ kind: 'folder', folder, doc, afterAction: 'download' })
        return
      }
    }
    if (doc.pinProtected && !dTicket) {
      setUnlockPin('')
      setUnlockModal({ kind: 'doc', doc, afterAction: 'download' })
      return
    }

    const bridge = getFileBridge()
    if (!bridge) {
      showToast('Native file download bridge is unavailable.', 'warning')
      return
    }
    try {
      const dl = await vaultApi.downloadDocument(doc.id, {
        mode: 'attachment',
        docTicket: dTicket,
        folderTicket: fTicket,
      })
      const saved = await bridge.saveDownloadedBase64Async(
        dl.filename || doc.originalFilename,
        dl.contentType,
        dl.base64,
      )
      showToast(`Saved to ${saved.location}`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed', 'danger')
    }
  }

  const handleUnlockSubmit = async () => {
    if (!unlockModal || !unlockPin.trim()) return
    setUnlockBusy(true)
    try {
      if (unlockModal.kind === 'folder' && unlockModal.folder) {
        const res = await vaultApi.unlockFolder(unlockModal.folder.id, unlockPin.trim())
        const expiresAt = Date.now() + res.expiresInSeconds * 1000
        setFolderTickets((prev) => ({
          ...prev,
          [unlockModal.folder!.id]: { ticket: res.folderTicket, expiresAt },
        }))
        scheduleAutoLock(usage?.autoLockMinutes ?? 5)
        const targetDoc = unlockModal.doc
        const action = unlockModal.afterAction
        setUnlockModal(null)
        if (targetDoc) {
          if (action === 'download') await performDownload(targetDoc, undefined, res.folderTicket)
          else await performPreview(targetDoc, undefined, res.folderTicket)
        }
      } else if (unlockModal.kind === 'doc' && unlockModal.doc) {
        const res = await vaultApi.unlockDocument(unlockModal.doc.id, unlockPin.trim())
        const expiresAt = Date.now() + res.expiresInSeconds * 1000
        setDocTickets((prev) => ({
          ...prev,
          [unlockModal.doc!.id]: { ticket: res.ticket, expiresAt },
        }))
        scheduleAutoLock(usage?.autoLockMinutes ?? 5)
        const targetDoc = unlockModal.doc
        const action = unlockModal.afterAction
        setUnlockModal(null)
        if (action === 'download') await performDownload(targetDoc, res.ticket)
        else await performPreview(targetDoc, res.ticket)
      }
      showToast('Unlocked cleanly', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Incorrect PIN', 'danger')
    } finally {
      setUnlockBusy(false)
    }
  }

  const handleCreateFolder = async () => {
    if (!folderName.trim()) return
    if (folderPin.trim() && !/^\d{4,8}$/.test(folderPin.trim())) {
      showToast('Folder PIN must be 4 to 8 digits.', 'warning')
      return
    }
    setCreatingFolder(true)
    try {
      await vaultApi.createFolder({
        name: folderName.trim(),
        pin: folderPin.trim() || undefined,
      })
      setFolderModal(false)
      setFolderName('')
      setFolderPin('')
      await fetchVault()
      showToast('Folder created', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create folder', 'danger')
    } finally {
      setCreatingFolder(false)
    }
  }

  const openManageDoc = (doc: VaultDocumentItem) => {
    setManageDoc(doc)
    setEditTitle(doc.title)
    setEditTags(doc.tags.join(', '))
    setEditDesc(doc.description)
    setEditFolderId(doc.folderId ?? '')
    setDocPinNew('')
    setDocPinCurrent('')
  }

  const handleSaveDocMeta = async () => {
    if (!manageDoc || !editTitle.trim()) return
    setSavingDoc(true)
    try {
      const tags = editTags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean)
      await vaultApi.updateDocument(manageDoc.id, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        tags,
        folderId: editFolderId || null,
      })
      setManageDoc(null)
      await fetchVault()
      showToast('Document updated', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'danger')
    } finally {
      setSavingDoc(false)
    }
  }

  const handleManageDocPin = async (action: 'set' | 'change' | 'remove') => {
    if (!manageDoc) return
    setSavingDoc(true)
    try {
      await vaultApi.manageDocumentPin(manageDoc.id, {
        action,
        newPin: action === 'remove' ? undefined : docPinNew.trim(),
        currentPin: docPinCurrent.trim() || undefined,
      })
      setManageDoc(null)
      lockAllTickets()
      await fetchVault()
      showToast(action === 'remove' ? 'Document PIN removed' : 'Document PIN updated', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PIN update failed', 'danger')
    } finally {
      setSavingDoc(false)
    }
  }

  const handleToggleFavorite = async (doc: VaultDocumentItem) => {
    try {
      await vaultApi.updateDocument(doc.id, { isFavorite: !doc.isFavorite })
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, isFavorite: !doc.isFavorite } : d)),
      )
      showToast(!doc.isFavorite ? 'Added to Favorites' : 'Removed from Favorites', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Favorite update failed', 'danger')
    }
  }

  const handleRestoreDoc = async (doc: VaultDocumentItem) => {
    try {
      await vaultApi.restoreDocument(doc.id)
      await fetchVault()
      showToast(`Restored "${doc.title}"`, 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Restore failed', 'danger')
    }
  }

  const handleDeleteDoc = (doc: VaultDocumentItem, permanent = false) => {
    Alert.alert(
      permanent ? 'Delete Permanently' : 'Move to Recently Deleted',
      permanent
        ? `Permanently delete "${doc.title}"? This cannot be undone.`
        : `Move "${doc.title}" to Recently Deleted?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: permanent ? 'Delete Forever' : 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              await vaultApi.deleteDocument(doc.id, permanent)
              setManageDoc(null)
              await fetchVault()
              showToast(permanent ? 'Document deleted permanently' : 'Moved to Recently Deleted', 'success')
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Delete failed', 'danger')
            }
          },
        },
      ],
    )
  }

  const activeUnlockedCount = useMemo(() => {
    const now = Date.now()
    return (
      Object.values(docTickets).filter((v) => v.expiresAt > now).length +
      Object.values(folderTickets).filter((v) => v.expiresAt > now).length
    )
  }, [docTickets, folderTickets])

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      {/* Header */}
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn}>
          <Ionicons name="chevron-back" size={24} color={palette.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>Document Vault</Text>
          <Text style={[styles.sub, { color: palette.textMuted }]}>AES-256-GCM Encrypted</Text>
        </View>
        {activeUnlockedCount > 0 ? (
          <TouchableOpacity
            onPress={() => {
              lockAllTickets()
              showToast('Vault locked', 'info')
            }}
            style={[styles.lockPill, { backgroundColor: palette.warningSoft }]}
          >
            <Ionicons name="lock-closed" size={14} color={palette.warning} />
            <Text style={{ color: palette.warning, fontSize: 12, fontWeight: '700' }}>Lock All</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Usage & Quota Card */}
      {usage ? (
        <GlassCard>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Encrypted Storage</Text>
            <Badge label={`${usage.utilizationPct}% used`} tone={usage.utilizationPct > 85 ? 'warning' : 'accent'} />
          </View>
          <View style={[styles.progressTrack, { backgroundColor: palette.surfaceMuted }]}>
            <View
              style={[
                styles.progressFill,
                { backgroundColor: palette.accent, width: `${Math.min(100, Math.max(2, usage.utilizationPct))}%` },
              ]}
            />
          </View>
          <Text style={[styles.metaText, { color: palette.textSecondary }]}>
            {formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} • {usage.documentCount} files •{' '}
            {usage.protectedCount} PIN-locked
          </Text>
        </GlassCard>
      ) : null}

      {/* Actions Row */}
      <View style={styles.actionBar}>
        <Button
          title="Upload Files"
          icon="cloud-upload-outline"
          onPress={() => void handlePickAndOpenUpload()}
          style={{ flex: 1 }}
        />
        <Button
          title="New Folder"
          variant="secondary"
          icon="folder-outline"
          onPress={() => setFolderModal(true)}
        />
      </View>

      {/* Search */}
      <InputField
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder="Search title, tag, or filename..."
      />

      {/* Apple Files Locations & Folder Filter Chips */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
        <View style={styles.chipRow}>
          {[
            { key: 'view:all', label: 'All Documents', pin: false, onPress: () => { setVaultView('all'); setSelectedFolderId('all') }, active: vaultView === 'all' && selectedFolderId === 'all' },
            { key: 'view:recents', label: 'Recents', pin: false, onPress: () => { setVaultView('recents'); setSelectedFolderId('all') }, active: vaultView === 'recents' },
            { key: 'view:favorites', label: 'Favorites', pin: false, onPress: () => { setVaultView('favorites'); setSelectedFolderId('all') }, active: vaultView === 'favorites' },
            { key: 'view:trash', label: `Recently Deleted${usage?.deletedCount ? ` (${usage.deletedCount})` : ''}`, pin: false, onPress: () => { setVaultView('trash'); setSelectedFolderId('all') }, active: vaultView === 'trash' },
            { key: 'folder:root', label: 'Root', pin: false, onPress: () => { setVaultView('all'); setSelectedFolderId('root') }, active: vaultView === 'all' && selectedFolderId === 'root' },
            ...folders.map((f) => ({
              key: `folder:${f.id}`,
              label: f.name,
              pin: f.pinProtected,
              onPress: () => { setVaultView('all'); setSelectedFolderId(f.id) },
              active: vaultView === 'all' && selectedFolderId === f.id,
            })),
          ].map((item) => (
            <TouchableOpacity
              key={item.key}
              onPress={item.onPress}
              style={[
                styles.chip,
                {
                  backgroundColor: item.active ? palette.accent : palette.surface,
                  borderColor: item.active ? palette.accent : palette.border,
                },
              ]}
            >
              {item.pin ? (
                <Ionicons name="lock-closed" size={12} color={item.active ? '#FFF' : palette.warning} />
              ) : null}
              <Text style={{ color: item.active ? '#FFF' : palette.text, fontSize: 13, fontWeight: '600' }}>
                {item.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {/* Sort Bar */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        <View style={styles.chipRow}>
          {(
            [
              { id: 'date', label: 'Date' },
              { id: 'name', label: 'Name' },
              { id: 'type', label: 'Kind' },
              { id: 'size', label: 'Size' },
            ] as const
          ).map((s) => {
            const active = sortBy === s.id
            return (
              <TouchableOpacity
                key={s.id}
                onPress={() => {
                  if (active) setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))
                  else {
                    setSortBy(s.id)
                    setSortOrder(s.id === 'name' || s.id === 'type' ? 'asc' : 'desc')
                  }
                }}
                style={[
                  styles.chip,
                  {
                    paddingVertical: 5,
                    backgroundColor: active ? palette.accentSoft : palette.surface,
                    borderColor: active ? palette.accent : palette.border,
                  },
                ]}
              >
                <Text style={{ color: active ? palette.accent : palette.textMuted, fontSize: 12, fontWeight: '600' }}>
                  {s.label} {active ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                </Text>
              </TouchableOpacity>
            )
          })}
        </View>
      </ScrollView>

      {/* Document List */}
      {loading ? (
        <GlassCard>
          <Text style={{ color: palette.textMuted, textAlign: 'center', padding: 12 }}>Loading encrypted files...</Text>
        </GlassCard>
      ) : documents.length === 0 ? (
        <EmptyState
          icon="shield-checkmark-outline"
          title="No documents found"
          subtitle="Upload PDFs, receipts, IDs, spreadsheets, or notes. Every file is encrypted with AES-256-GCM before storage."
        />
      ) : (
        documents.map((doc) => {
          const isLocked =
            (doc.pinProtected && !getValidDocTicket(doc.id)) ||
            (doc.folderPinProtected && !getValidFolderTicket(doc.folderId))
          return (
            <GlassCard key={doc.id}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={[styles.docTitle, { color: palette.text }]} numberOfLines={1}>
                    {doc.title}
                  </Text>
                  <Text style={[styles.metaText, { color: palette.textMuted }]}>
                    {doc.extension.toUpperCase()} • {formatBytes(doc.sizeBytes)} •{' '}
                    {new Date(doc.updatedAt).toLocaleDateString()}
                  </Text>
                </View>
                {doc.pinProtected || doc.folderPinProtected ? (
                  <Badge
                    label={isLocked ? 'PIN Locked' : 'Unlocked'}
                    tone={isLocked ? 'warning' : 'success'}
                  />
                ) : (
                  <Badge label={doc.extension.toUpperCase()} tone="neutral" />
                )}
              </View>

              {doc.tags.length > 0 ? (
                <View style={[styles.chipRow, { marginTop: 8 }]}>
                  {doc.tags.slice(0, 4).map((t) => (
                    <Badge key={t} label={`#${t}`} tone="accent" />
                  ))}
                </View>
              ) : null}

              <View style={styles.docActions}>
                {vaultView === 'trash' ? (
                  <>
                    <TouchableOpacity
                      onPress={() => void handleRestoreDoc(doc)}
                      style={[styles.docBtn, { backgroundColor: palette.accentSoft }]}
                    >
                      <Ionicons name="refresh-outline" size={15} color={palette.accent} />
                      <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '700' }}>Restore</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteDoc(doc, true)}
                      style={[styles.docBtn, { backgroundColor: palette.dangerSoft }]}
                    >
                      <Ionicons name="trash-outline" size={15} color={palette.danger} />
                      <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '700' }}>Erase</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <TouchableOpacity
                      onPress={() => void performPreview(doc)}
                      style={[styles.docBtn, { backgroundColor: palette.accentSoft }]}
                    >
                      <Ionicons name={isLocked ? 'lock-open-outline' : 'eye-outline'} size={15} color={palette.accent} />
                      <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '700' }}>
                        {isLocked ? 'Unlock' : 'Preview'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void performDownload(doc)}
                      style={[styles.docBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Ionicons name="download-outline" size={15} color={palette.text} />
                      <Text style={{ color: palette.text, fontSize: 12, fontWeight: '700' }}>Save</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => void handleToggleFavorite(doc)}
                      style={[styles.docBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Ionicons
                        name={doc.isFavorite ? 'star' : 'star-outline'}
                        size={15}
                        color={doc.isFavorite ? '#F59E0B' : palette.text}
                      />
                    </TouchableOpacity>
                  </>
                )}
                <TouchableOpacity
                  onPress={() => openManageDoc(doc)}
                  style={[styles.docBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <Ionicons name="settings-outline" size={15} color={palette.text} />
                  <Text style={{ color: palette.text, fontSize: 12, fontWeight: '700' }}>Manage</Text>
                </TouchableOpacity>
              </View>
            </GlassCard>
          )
        })
      )}

      {/* Upload Modal */}
      <Modal visible={uploadModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <ScrollView contentContainerStyle={styles.modalCenter}>
            <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>
                Encrypt & Upload ({pickedFiles.length} file{pickedFiles.length > 1 ? 's' : ''})
              </Text>
              <Text style={[styles.metaText, { color: palette.textMuted, marginBottom: 10 }]}>
                {pickedFiles.map((f) => f.name).join(', ')}
              </Text>
              {pickedFiles.length === 1 ? (
                <InputField label="Document Title" value={uploadTitle} onChangeText={setUploadTitle} />
              ) : null}
              <InputField label="Tags (comma-separated)" value={uploadTags} onChangeText={setUploadTags} placeholder="tax, receipt, id" />
              <InputField label="Description (optional)" value={uploadDesc} onChangeText={setUploadDesc} />
              <InputField
                label="Optional PIN Lock (4-8 digits)"
                value={uploadPin}
                onChangeText={setUploadPin}
                keyboardType="number-pad"
                secureTextEntry
                placeholder="Leave blank for standard account encryption"
              />
              <View style={styles.actionBar}>
                <Button
                  title="Cancel"
                  variant="secondary"
                  onPress={() => {
                    setUploadModal(false)
                    setPickedFiles([])
                  }}
                  style={{ flex: 1 }}
                />
                <Button title="Encrypt & Upload" loading={uploading} onPress={() => void handleUploadSubmit()} style={{ flex: 1 }} />
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* New Folder Modal */}
      <Modal visible={folderModal} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>New Vault Folder</Text>
            <InputField label="Folder Name" value={folderName} onChangeText={setFolderName} placeholder="e.g. Taxes 2026" />
            <InputField
              label="Optional Folder PIN (4-8 digits)"
              value={folderPin}
              onChangeText={setFolderPin}
              keyboardType="number-pad"
              secureTextEntry
              placeholder="Optional lock for everything inside"
            />
            <View style={styles.actionBar}>
              <Button title="Cancel" variant="secondary" onPress={() => setFolderModal(false)} style={{ flex: 1 }} />
              <Button title="Create" loading={creatingFolder} onPress={() => void handleCreateFolder()} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Unlock PIN Modal */}
      <Modal visible={Boolean(unlockModal)} animationType="fade" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              {unlockModal?.kind === 'folder' ? 'Unlock Protected Folder' : 'Unlock Protected Document'}
            </Text>
            <Text style={[styles.metaText, { color: palette.textMuted, marginBottom: 10 }]}>
              {unlockModal?.kind === 'folder' ? unlockModal.folder?.name : unlockModal?.doc?.title}
            </Text>
            <InputField
              label="Enter 4-8 Digit PIN"
              value={unlockPin}
              onChangeText={setUnlockPin}
              keyboardType="number-pad"
              secureTextEntry
              placeholder="••••"
            />
            <View style={styles.actionBar}>
              <Button title="Cancel" variant="secondary" onPress={() => setUnlockModal(null)} style={{ flex: 1 }} />
              <Button title="Verify PIN" loading={unlockBusy} onPress={() => void handleUnlockSubmit()} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Manage Document Modal */}
      <Modal visible={Boolean(manageDoc)} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <ScrollView contentContainerStyle={styles.modalCenter}>
            <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.modalTitle, { color: palette.text }]}>Manage Document</Text>
              <InputField label="Title" value={editTitle} onChangeText={setEditTitle} />
              <InputField label="Tags (comma-separated)" value={editTags} onChangeText={setEditTags} />
              <InputField label="Description" value={editDesc} onChangeText={setEditDesc} />

              <Text style={[styles.fieldSub, { color: palette.textSecondary }]}>Folder</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                <View style={styles.chipRow}>
                  {[{ id: '', name: 'Root' }, ...folders.map((f) => ({ id: f.id, name: f.name }))].map((opt) => (
                    <TouchableOpacity
                      key={opt.id || 'root'}
                      onPress={() => setEditFolderId(opt.id)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: editFolderId === opt.id ? palette.accent : palette.surfaceMuted,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Text style={{ color: editFolderId === opt.id ? '#FFF' : palette.text, fontSize: 12 }}>
                        {opt.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>

              <Button title="Save Details" loading={savingDoc} onPress={() => void handleSaveDocMeta()} />

              <View style={[styles.divider, { backgroundColor: palette.border }]} />
              <Text style={[styles.fieldSub, { color: palette.textSecondary }]}>Document PIN Protection</Text>
              {manageDoc?.pinProtected ? (
                <InputField
                  label="Current PIN"
                  value={docPinCurrent}
                  onChangeText={setDocPinCurrent}
                  keyboardType="number-pad"
                  secureTextEntry
                />
              ) : null}
              <InputField
                label={manageDoc?.pinProtected ? 'New PIN (for change)' : 'Set PIN (4-8 digits)'}
                value={docPinNew}
                onChangeText={setDocPinNew}
                keyboardType="number-pad"
                secureTextEntry
              />
              <View style={styles.actionBar}>
                <Button
                  title={manageDoc?.pinProtected ? 'Change PIN' : 'Set PIN'}
                  variant="secondary"
                  loading={savingDoc}
                  onPress={() => void handleManageDocPin(manageDoc?.pinProtected ? 'change' : 'set')}
                  style={{ flex: 1 }}
                />
                {manageDoc?.pinProtected ? (
                  <Button
                    title="Remove PIN"
                    variant="secondary"
                    loading={savingDoc}
                    onPress={() => void handleManageDocPin('remove')}
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>

              <View style={styles.actionBar}>
                <Button title="Close" variant="ghost" onPress={() => setManageDoc(null)} style={{ flex: 1 }} />
                {manageDoc ? (
                  <Button title="Delete" variant="danger" onPress={() => handleDeleteDoc(manageDoc)} style={{ flex: 1 }} />
                ) : null}
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Preview Modal */}
      <Modal visible={Boolean(previewData)} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.previewCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.modalTitle, { color: palette.text, flex: 1 }]} numberOfLines={1}>
                {previewData?.doc.title}
              </Text>
              <TouchableOpacity onPress={() => setPreviewData(null)} style={styles.iconBtn}>
                <Ionicons name="close" size={24} color={palette.text} />
              </TouchableOpacity>
            </View>
            {previewData?.kind === 'image' && previewData.imageDataUri ? (
              <Image
                source={{ uri: previewData.imageDataUri }}
                style={{ width: '100%', height: 340, borderRadius: 12, marginVertical: 10 }}
                resizeMode="contain"
              />
            ) : previewData?.kind === 'text' ? (
              <ScrollView style={[styles.textBox, { backgroundColor: palette.surfaceMuted }]}>
                <Text style={{ color: palette.text, fontSize: 13, lineHeight: 20 }}>
                  {previewData.textBody || '(Empty text file)'}
                </Text>
              </ScrollView>
            ) : (
              <View style={{ paddingVertical: 20 }}>
                <Text style={{ color: palette.textSecondary, textAlign: 'center', lineHeight: 20 }}>
                  In-app binary preview supports images and plain text files cleanly. Tap Save to Downloads to view{' '}
                  {previewData?.doc.extension.toUpperCase()} in a native viewer.
                </Text>
              </View>
            )}
            {previewData ? (
              <Button
                title="Save to Downloads"
                icon="download-outline"
                onPress={() => void performDownload(previewData.doc)}
              />
            ) : null}
          </View>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 8 },
  iconBtn: { padding: 6 },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.4 },
  sub: { fontSize: 12 },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  progressTrack: { height: 8, borderRadius: 4, marginVertical: 10, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4 },
  metaText: { fontSize: 12.5 },
  actionBar: { flexDirection: 'row', gap: 10, marginVertical: 10 },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  docTitle: { fontSize: 15.5, fontWeight: '700', marginBottom: 2 },
  docActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  docBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 10,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.52)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCenter: { flexGrow: 1, justifyContent: 'center' },
  modalCard: { borderRadius: 20, borderWidth: 1, padding: 18 },
  previewCard: { borderRadius: 20, borderWidth: 1, padding: 18, maxHeight: '88%' },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 8 },
  fieldSub: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  divider: { height: 1, marginVertical: 14 },
  textBox: { borderRadius: 12, padding: 12, maxHeight: 320, marginVertical: 10 },
})
