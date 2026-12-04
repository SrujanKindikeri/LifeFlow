'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ShieldCheck, Upload, FolderPlus, Search, Lock, Unlock,
  FileText, Image as ImageIcon, FileSpreadsheet, Archive, File,
  Eye, Download, Pencil, Trash2, KeyRound, Clock, RefreshCw, X, CheckCircle2,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

export interface VaultFolderItem {
  id: string
  name: string
  parentId: string | null
  color: string
  pinProtected: boolean
  pinVersion: number
  createdAt: string
}

export interface VaultDocItem {
  id: string
  folderId: string | null
  title: string
  originalFilename: string
  extension: string
  mimeType: string
  sizeBytes: number
  checksumSha256: string
  tags: string[]
  description: string
  textPreview: string | null
  pinProtected: boolean
  folderPinProtected: boolean
  pinVersion: number
  createdAt: string
  updatedAt: string
}

export interface VaultUsageInfo {
  documentCount: number
  folderCount: number
  protectedCount: number
  usedBytes: number
  encryptedUsedBytes: number
  quotaBytes: number
  maxFileBytes: number
  utilizationPct: number
  autoLockMinutes: number
  storageProvider: string
}

interface VaultLogItem {
  _id: string
  action: string
  outcome: string
  platform: string
  reason?: string | null
  sizeBytes?: number | null
  createdAt: string
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / Math.pow(1024, idx)
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

function renderFileIcon(ext: string) {
  if (['jpg', 'jpeg', 'png', 'heic'].includes(ext)) return <ImageIcon size={18} className="text-sky-500" />
  if (['xls', 'xlsx'].includes(ext)) return <FileSpreadsheet size={18} className="text-emerald-500" />
  if (ext === 'zip') return <Archive size={18} className="text-amber-500" />
  if (['pdf', 'doc', 'docx', 'ppt', 'pptx', 'txt'].includes(ext)) return <FileText size={18} className="text-blue-500" />
  return <File size={18} className="text-slate-400" />
}

export function VaultClient() {
  const { success, error: toastError, info } = useToast()

  const [documents, setDocuments] = useState<VaultDocItem[]>([])
  const [folders, setFolders] = useState<VaultFolderItem[]>([])
  const [usage, setUsage] = useState<VaultUsageInfo | null>(null)
  const [recentLogs, setRecentLogs] = useState<VaultLogItem[]>([])
  const [loading, setLoading] = useState(true)

  const [search, setSearch] = useState('')
  const [selectedFolder, setSelectedFolder] = useState<string>('all')
  const [extFilter, setExtFilter] = useState<string>('all')
  const [showLogs, setShowLogs] = useState(false)

  // Unlocked PIN tickets stored strictly in memory — wiped on auto-lock or page leave
  const [docTickets, setDocTickets] = useState<Record<string, string>>({})
  const [folderTickets, setFolderTickets] = useState<Record<string, string>>({})

  // Drag & drop + Upload UI state
  const [dragActive, setDragActive] = useState(false)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [queuedFiles, setQueuedFiles] = useState<File[]>([])
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadTags, setUploadTags] = useState('')
  const [uploadDescription, setUploadDescription] = useState('')
  const [uploadPin, setUploadPin] = useState('')
  const [uploadFolderId, setUploadFolderId] = useState<string>('root')
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [failedRetryFiles, setFailedRetryFiles] = useState<File[]>([])

  // Modals
  const [folderModalOpen, setFolderModalOpen] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [newFolderPin, setNewFolderPin] = useState('')

  const [editDoc, setEditDoc] = useState<VaultDocItem | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editTags, setEditTags] = useState('')
  const [editFolderId, setEditFolderId] = useState<string>('root')

  const [pinDoc, setPinDoc] = useState<VaultDocItem | null>(null)
  const [pinAction, setPinAction] = useState<'set' | 'change' | 'remove'>('set')
  const [currentPinInput, setCurrentPinInput] = useState('')
  const [newPinInput, setNewPinInput] = useState('')
  const [accountPwInput, setAccountPwInput] = useState('')

  const [unlockPrompt, setUnlockPrompt] = useState<{
    kind: 'doc' | 'folder'
    id: string
    label: string
    pendingAction?: () => void
  } | null>(null)
  const [unlockPinInput, setUnlockPinInput] = useState('')
  const [unlockBusy, setUnlockBusy] = useState(false)

  const [previewState, setPreviewState] = useState<{
    doc: VaultDocItem
    objectUrl: string | null
    textContent: string | null
  } | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<VaultDocItem | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const autoLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const lockAllTickets = useCallback((silent = false) => {
    setDocTickets({})
    setFolderTickets({})
    if (!silent) info('Vault tickets locked.')
  }, [info])

  const resetAutoLockTimer = useCallback(() => {
    if (autoLockTimerRef.current) clearTimeout(autoLockTimerRef.current)
    const minutes = usage?.autoLockMinutes ?? 5
    autoLockTimerRef.current = setTimeout(() => {
      setDocTickets((prev) => (Object.keys(prev).length > 0 ? {} : prev))
      setFolderTickets((prev) => (Object.keys(prev).length > 0 ? {} : prev))
    }, minutes * 60 * 1000)
  }, [usage?.autoLockMinutes])

  useEffect(() => {
    resetAutoLockTimer()
    return () => {
      if (autoLockTimerRef.current) clearTimeout(autoLockTimerRef.current)
    }
  }, [docTickets, folderTickets, resetAutoLockTimer])

  const fetchVault = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('q', search.trim())
      if (selectedFolder !== 'all') params.set('folderId', selectedFolder)
      if (extFilter !== 'all') params.set('extension', extFilter)

      const [docsRes, usageRes] = await Promise.all([
        fetch(`/api/vault/documents?${params.toString()}`, { cache: 'no-store' }),
        fetch('/api/vault/usage', { cache: 'no-store' }),
      ])
      if (docsRes.ok) {
        const data = (await docsRes.json()) as {
          documents: VaultDocItem[]
          folders: VaultFolderItem[]
          usage: VaultUsageInfo
        }
        setDocuments(data.documents)
        setFolders(data.folders)
        setUsage(data.usage)
      }
      if (usageRes.ok) {
        const uData = (await usageRes.json()) as { recentLogs?: VaultLogItem[] }
        setRecentLogs(uData.recentLogs ?? [])
      }
    } catch {
      toastError('Failed to load Document Vault.')
    } finally {
      setLoading(false)
    }
  }, [search, selectedFolder, extFilter, toastError])

  useEffect(() => {
    void fetchVault()
  }, [fetchVault])

  const executeUpload = (filesToSend: File[]) => {
    if (filesToSend.length === 0) return
    const fd = new FormData()
    for (const f of filesToSend) {
      fd.append('files', f)
    }
    if (uploadFolderId && uploadFolderId !== 'root') fd.append('folderId', uploadFolderId)
    if (uploadTitle.trim() && filesToSend.length === 1) fd.append('title', uploadTitle.trim())
    if (uploadDescription.trim()) fd.append('description', uploadDescription.trim())
    if (uploadTags.trim()) fd.append('tags', uploadTags.trim())
    if (uploadPin.trim()) fd.append('pin', uploadPin.trim())

    setUploadProgress(0)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/vault/documents')
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setUploadProgress(Math.round((ev.loaded / ev.total) * 100))
      }
    }
    xhr.onload = () => {
      setUploadProgress(null)
      try {
        const data = JSON.parse(xhr.responseText || '{}') as {
          error?: string
          documents?: VaultDocItem[]
          rejectedFiles?: Array<{ filename: string; reason: string }>
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          const count = data.documents?.length ?? filesToSend.length
          success(`Encrypted and stored ${count} document(s).`)
          if (data.rejectedFiles && data.rejectedFiles.length > 0) {
            toastError(
              `Rejected: ${data.rejectedFiles.map((r) => `${r.filename} (${r.reason})`).join('; ')}`,
            )
          }
          setQueuedFiles([])
          setFailedRetryFiles([])
          setUploadTitle('')
          setUploadTags('')
          setUploadDescription('')
          setUploadPin('')
          setUploadOpen(false)
          void fetchVault()
        } else {
          setFailedRetryFiles(filesToSend)
          toastError(data.error || 'Upload failed.')
        }
      } catch {
        setFailedRetryFiles(filesToSend)
        toastError('Upload failed with unexpected response.')
      }
    }
    xhr.onerror = () => {
      setUploadProgress(null)
      setFailedRetryFiles(filesToSend)
      toastError('Network error during upload. You can retry without re-selecting files.')
    }
    xhr.send(fd)
  }

  const handleDropFiles = (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return
    const next = Array.from(filesList).slice(0, 10)
    setQueuedFiles(next)
    setUploadFolderId(selectedFolder === 'all' ? 'root' : selectedFolder)
    setUploadOpen(true)
  }

  const buildAuthHeaders = (doc: VaultDocItem, overrideDocTicket?: string, overrideFolderTicket?: string) => {
    const h: Record<string, string> = {}
    const dt = overrideDocTicket ?? docTickets[doc.id]
    if (dt) h['x-vault-ticket'] = dt
    if (doc.folderId) {
      const ft = overrideFolderTicket ?? folderTickets[doc.folderId]
      if (ft) h['x-vault-folder-ticket'] = ft
    }
    return h
  }

  const handleAccessDocument = async (
    doc: VaultDocItem,
    mode: 'preview' | 'download',
    overrideDocTicket?: string,
    overrideFolderTicket?: string,
  ) => {
    if (doc.pinProtected && !(overrideDocTicket ?? docTickets[doc.id])) {
      setUnlockPinInput('')
      setUnlockPrompt({
        kind: 'doc',
        id: doc.id,
        label: doc.title,
        pendingAction: () => {
          void handleAccessDocument(doc, mode)
        },
      })
      return
    }
    if (doc.folderPinProtected && doc.folderId && !(overrideFolderTicket ?? folderTickets[doc.folderId])) {
      const folderName = folders.find((f) => f.id === doc.folderId)?.name ?? 'Protected Folder'
      setUnlockPinInput('')
      setUnlockPrompt({
        kind: 'folder',
        id: doc.folderId,
        label: folderName,
        pendingAction: () => {
          void handleAccessDocument(doc, mode)
        },
      })
      return
    }

    try {
      resetAutoLockTimer()
      const res = await fetch(
        `/api/vault/documents/${doc.id}/download?mode=${mode === 'preview' ? 'inline' : 'attachment'}`,
        {
          headers: buildAuthHeaders(doc, overrideDocTicket, overrideFolderTicket),
          cache: 'no-store',
        },
      )
      if (res.status === 403) {
        const errData = (await res.json().catch(() => ({}))) as { code?: string; error?: string }
        if (errData.code === 'VAULT_FOLDER_PIN_REQUIRED' && doc.folderId) {
          setFolderTickets((prev) => {
            const copy = { ...prev }
            delete copy[doc.folderId!]
            return copy
          })
          setUnlockPrompt({ kind: 'folder', id: doc.folderId, label: 'Folder PIN required' })
          return
        }
        setDocTickets((prev) => {
          const copy = { ...prev }
          delete copy[doc.id]
          return copy
        })
        setUnlockPrompt({ kind: 'doc', id: doc.id, label: doc.title })
        return
      }
      if (!res.ok) {
        toastError('Unable to stream decrypted document.')
        return
      }

      const blob = await res.blob()
      if (mode === 'preview') {
        if (doc.extension === 'txt') {
          const textContent = await blob.text()
          setPreviewState({ doc, objectUrl: null, textContent })
        } else {
          const objectUrl = URL.createObjectURL(blob)
          setPreviewState({ doc, objectUrl, textContent: null })
        }
        return
      }

      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = doc.originalFilename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      success(`Downloaded ${doc.originalFilename}`)
    } catch {
      toastError('Document request failed.')
    }
  }

  const handleSubmitUnlock = async () => {
    if (!unlockPrompt || !unlockPinInput.trim()) return
    setUnlockBusy(true)
    try {
      const endpoint =
        unlockPrompt.kind === 'doc'
          ? `/api/vault/documents/${unlockPrompt.id}/unlock`
          : `/api/vault/folders/${unlockPrompt.id}/unlock`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: unlockPinInput.trim() }),
      })
      const data = (await res.json()) as {
        ticket?: string
        folderTicket?: string
        error?: string
      }
      if (!res.ok) {
        toastError(data.error || 'Incorrect PIN.')
        return
      }
      const nextDocTicket = unlockPrompt.kind === 'doc' ? data.ticket : undefined
      const nextFolderTicket = unlockPrompt.kind === 'folder' ? data.folderTicket : undefined
      if (nextDocTicket) {
        setDocTickets((prev) => ({ ...prev, [unlockPrompt.id]: nextDocTicket }))
      }
      if (nextFolderTicket) {
        setFolderTickets((prev) => ({ ...prev, [unlockPrompt.id]: nextFolderTicket }))
      }
      const targetDoc =
        unlockPrompt.kind === 'doc' ? documents.find((d) => d.id === unlockPrompt.id) : undefined
      const pending = unlockPrompt.pendingAction
      setUnlockPrompt(null)
      setUnlockPinInput('')
      success('Unlocked securely.')
      if (targetDoc && pending) {
        void handleAccessDocument(targetDoc, 'preview', nextDocTicket, nextFolderTicket)
      }
    } finally {
      setUnlockBusy(false)
    }
  }

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return
    const res = await fetch('/api/vault/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newFolderName.trim(),
        pin: newFolderPin.trim() || undefined,
      }),
    })
    const data = (await res.json()) as { error?: string }
    if (!res.ok) {
      toastError(data.error || 'Unable to create folder.')
      return
    }
    success('Folder created.')
    setNewFolderName('')
    setNewFolderPin('')
    setFolderModalOpen(false)
    void fetchVault()
  }

  const handleSaveDocMeta = async () => {
    if (!editDoc) return
    const res = await fetch(`/api/vault/documents/${editDoc.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: editTitle.trim(),
        description: editDescription.trim(),
        tags: editTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        folderId: editFolderId === 'root' ? null : editFolderId,
      }),
    })
    const data = (await res.json()) as { error?: string }
    if (!res.ok) {
      toastError(data.error || 'Unable to update document.')
      return
    }
    success('Document updated.')
    setEditDoc(null)
    void fetchVault()
  }

  const handleSavePinAction = async () => {
    if (!pinDoc) return
    const res = await fetch(`/api/vault/documents/${pinDoc.id}/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: pinAction,
        currentPin: currentPinInput.trim() || undefined,
        newPin: newPinInput.trim() || undefined,
        accountPassword: accountPwInput || undefined,
      }),
    })
    const data = (await res.json()) as { error?: string }
    if (!res.ok) {
      toastError(data.error || 'Unable to update PIN.')
      return
    }
    setDocTickets((prev) => {
      const next = { ...prev }
      delete next[pinDoc.id]
      return next
    })
    success('Document PIN settings updated.')
    setPinDoc(null)
    setCurrentPinInput('')
    setNewPinInput('')
    setAccountPwInput('')
    void fetchVault()
  }

  const handleDeleteDoc = async () => {
    if (!deleteTarget) return
    const res = await fetch(`/api/vault/documents/${deleteTarget.id}`, { method: 'DELETE' })
    if (!res.ok) {
      toastError('Failed to delete document.')
      return
    }
    success('Document permanently deleted.')
    setDeleteTarget(null)
    void fetchVault()
  }

  const handleUpdateAutoLock = async (minutes: number) => {
    const res = await fetch('/api/vault/usage', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoLockMinutes: minutes }),
    })
    if (res.ok) {
      const data = (await res.json()) as { usage: VaultUsageInfo }
      setUsage(data.usage)
      success(`Vault auto-lock set to ${minutes} minute(s).`)
    }
  }

  const unlockedCount = useMemo(
    () => Object.keys(docTickets).length + Object.keys(folderTickets).length,
    [docTickets, folderTickets],
  )

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck size={22} className="text-blue-500" />
            <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Secure Document Vault
            </h1>
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>
            Encrypted private files with optional PIN locks and authenticated streaming.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unlockedCount > 0 && (
            <GlassButton variant="secondary" size="sm" icon={<Lock size={14} />} onClick={() => lockAllTickets(false)}>
              Lock All ({unlockedCount})
            </GlassButton>
          )}
          <GlassButton variant="secondary" size="sm" icon={<FolderPlus size={14} />} onClick={() => setFolderModalOpen(true)}>
            New Folder
          </GlassButton>
          <GlassButton
            variant="primary"
            size="sm"
            icon={<Upload size={14} />}
            onClick={() => {
              setUploadFolderId(selectedFolder === 'all' ? 'root' : selectedFolder)
              setUploadOpen(true)
            }}
          >
            Upload Files
          </GlassButton>
        </div>
      </div>

      {/* Storage & Auto-Lock Banner */}
      {usage && (
        <GlassCard className="p-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex-1 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium">
                <span style={{ color: 'var(--text-secondary)' }}>
                  Storage Used: {formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} ({usage.utilizationPct}%)
                </span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {usage.documentCount} files • {usage.protectedCount} PIN-locked • AES-256-GCM
                </span>
              </div>
              <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--glass-subtle-bg)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.max(2, usage.utilizationPct)}%`,
                    background: usage.utilizationPct > 85 ? '#ef4444' : 'var(--accent)',
                  }}
                />
              </div>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <Clock size={13} />
                Auto-lock:
                <select
                  value={usage.autoLockMinutes}
                  onChange={(e) => void handleUpdateAutoLock(Number(e.target.value))}
                  className="glass-input rounded-lg px-2 py-1 text-xs"
                >
                  {[1, 5, 10, 15, 30, 60].map((m) => (
                    <option key={m} value={m}>{m} min</option>
                  ))}
                </select>
              </label>
              <GlassButton variant="ghost" size="xs" onClick={() => setShowLogs((v) => !v)}>
                {showLogs ? 'Hide Activity' : 'Audit Activity'}
              </GlassButton>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Drag & Drop Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragActive(false)
          handleDropFiles(e.dataTransfer.files)
        }}
        onClick={() => fileInputRef.current?.click()}
        className="glass-subtle rounded-2xl p-5 text-center cursor-pointer transition-all border border-dashed"
        style={{
          borderColor: dragActive ? 'var(--accent)' : 'var(--glass-border)',
          background: dragActive ? 'rgba(37,99,235,0.08)' : undefined,
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            handleDropFiles(e.target.files)
            e.target.value = ''
          }}
        />
        <Upload size={20} className="mx-auto mb-1.5 text-blue-500" />
        <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
          Drag and drop documents here, or click to select multiple files
        </p>
        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
          PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, JPG/PNG/HEIC, TXT, ZIP (max {formatBytes(usage?.maxFileBytes ?? 15 * 1024 * 1024)} each)
        </p>
      </div>

      {/* Filters & Folders */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, filename, tags, or description..."
            className="glass-input w-full pl-9 pr-3 py-2 rounded-xl text-sm"
          />
        </div>
        <select
          value={extFilter}
          onChange={(e) => setExtFilter(e.target.value)}
          className="glass-input rounded-xl px-3 py-2 text-sm"
        >
          <option value="all">All Types</option>
          {['pdf', 'docx', 'xlsx', 'pptx', 'jpg', 'png', 'heic', 'txt', 'zip'].map((ext) => (
            <option key={ext} value={ext}>.{ext.toUpperCase()}</option>
          ))}
        </select>
        <GlassButton variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={() => void fetchVault()}>
          Refresh
        </GlassButton>
      </div>

      {/* Folder pills */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setSelectedFolder('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
            selectedFolder === 'all' ? 'nav-active-pill text-blue-600' : 'glass-subtle'
          }`}
        >
          All Documents
        </button>
        <button
          onClick={() => setSelectedFolder('root')}
          className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
            selectedFolder === 'root' ? 'nav-active-pill text-blue-600' : 'glass-subtle'
          }`}
        >
          Root Vault
        </button>
        {folders.map((folder) => (
          <div key={folder.id} className="flex items-center gap-1">
            <button
              onClick={() => setSelectedFolder(folder.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-all ${
                selectedFolder === folder.id ? 'nav-active-pill text-blue-600' : 'glass-subtle'
              }`}
            >
              {folder.pinProtected && <Lock size={11} className="text-amber-500" />}
              <span>{folder.name}</span>
            </button>
          </div>
        ))}
      </div>

      {/* Optional Activity Panel */}
      {showLogs && (
        <GlassCard className="p-4">
          <h3 className="text-sm font-semibold mb-3" style={{ color: 'var(--text-primary)' }}>
            Recent Vault Access Audit
          </h3>
          <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
            {recentLogs.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>No vault activity recorded yet.</p>
            ) : (
              recentLogs.map((log) => (
                <div key={log._id} className="flex items-center justify-between py-1.5 border-b border-black/5">
                  <div>
                    <span className="font-medium capitalize">{log.action.replace('_', ' ')}</span>
                    <span className="ml-2 px-1.5 py-0.5 rounded bg-black/5 uppercase text-[10px]">
                      {log.platform}
                    </span>
                    {log.reason && <span className="ml-2 text-rose-500">({log.reason})</span>}
                  </div>
                  <div className="flex items-center gap-3" style={{ color: 'var(--text-muted)' }}>
                    <span className={log.outcome === 'success' ? 'text-emerald-600' : 'text-rose-500'}>
                      {log.outcome}
                    </span>
                    <span>{new Date(log.createdAt).toLocaleString()}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </GlassCard>
      )}

      {/* Document Grid */}
      {loading ? (
        <GlassCard className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          Loading encrypted vault records...
        </GlassCard>
      ) : documents.length === 0 ? (
        <GlassCard className="p-10 text-center space-y-2">
          <ShieldCheck size={32} className="mx-auto text-blue-500/70" />
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            No documents in this view
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Upload files above to encrypt and store them privately under your LifeFlow account.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {documents.map((doc) => {
            const unlocked = !doc.pinProtected || Boolean(docTickets[doc.id])
            return (
              <GlassCard key={doc.id} className="p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl glass-subtle flex items-center justify-center shrink-0">
                        {renderFileIcon(doc.extension)}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {doc.title}
                        </h3>
                        <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                          {doc.originalFilename} • {formatBytes(doc.sizeBytes)}
                        </p>
                      </div>
                    </div>

                    {doc.pinProtected || doc.folderPinProtected ? (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 shrink-0 ${
                          unlocked ? 'bg-emerald-500/15 text-emerald-600' : 'bg-amber-500/15 text-amber-600'
                        }`}
                      >
                        {unlocked ? <Unlock size={10} /> : <Lock size={10} />}
                        {unlocked ? 'Unlocked' : 'PIN'}
                      </span>
                    ) : null}
                  </div>

                  {doc.description ? (
                    <p className="text-xs line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                      {doc.description}
                    </p>
                  ) : null}

                  {doc.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {doc.tags.map((tag) => (
                        <span key={tag} className="px-2 py-0.5 rounded-md text-[10px] glass-subtle">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Updated {new Date(doc.updatedAt).toLocaleDateString()}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-black/5">
                  <div className="flex items-center gap-1">
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      icon={<Eye size={12} />}
                      onClick={() => void handleAccessDocument(doc, 'preview')}
                    >
                      Preview
                    </GlassButton>
                    <GlassButton
                      variant="ghost"
                      size="xs"
                      icon={<Download size={12} />}
                      onClick={() => void handleAccessDocument(doc, 'download')}
                    >
                      Download
                    </GlassButton>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      title="Manage PIN"
                      onClick={() => {
                        setPinDoc(doc)
                        setPinAction(doc.pinProtected ? 'change' : 'set')
                        setCurrentPinInput('')
                        setNewPinInput('')
                        setAccountPwInput('')
                      }}
                      className="p-1.5 rounded-lg hover:bg-black/5 text-slate-500"
                    >
                      <KeyRound size={14} />
                    </button>
                    <button
                      title="Rename / Tags / Move"
                      onClick={() => {
                        setEditDoc(doc)
                        setEditTitle(doc.title)
                        setEditDescription(doc.description)
                        setEditTags(doc.tags.join(', '))
                        setEditFolderId(doc.folderId ?? 'root')
                      }}
                      className="p-1.5 rounded-lg hover:bg-black/5 text-slate-500"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      title="Delete Document"
                      onClick={() => setDeleteTarget(doc)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-500"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </GlassCard>
            )
          })}
        </div>
      )}

      {/* Upload Modal */}
      <Modal isOpen={uploadOpen} onClose={() => setUploadOpen(false)} title="Upload Encrypted Documents">
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Selected: {queuedFiles.length} file(s)
            </span>
            <GlassButton variant="secondary" size="xs" onClick={() => fileInputRef.current?.click()}>
              Choose Files
            </GlassButton>
          </div>
          {queuedFiles.length > 0 && (
            <div className="max-h-28 overflow-y-auto space-y-1 text-xs">
              {queuedFiles.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="flex items-center justify-between glass-subtle px-2.5 py-1.5 rounded-lg">
                  <span className="truncate">{f.name}</span>
                  <span style={{ color: 'var(--text-muted)' }}>{formatBytes(f.size)}</span>
                </div>
              ))}
            </div>
          )}

          {queuedFiles.length === 1 && (
            <input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="Display title (optional)"
              className="glass-input w-full px-3 py-2 rounded-xl text-sm"
            />
          )}

          <select
            value={uploadFolderId}
            onChange={(e) => setUploadFolderId(e.target.value)}
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          >
            <option value="root">Root Vault</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>

          <input
            value={uploadTags}
            onChange={(e) => setUploadTags(e.target.value)}
            placeholder="Tags (comma separated, e.g. tax, identity, receipt)"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />

          <textarea
            value={uploadDescription}
            onChange={(e) => setUploadDescription(e.target.value)}
            placeholder="Private description (optional)"
            rows={2}
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />

          <input
            type="password"
            inputMode="numeric"
            value={uploadPin}
            onChange={(e) => setUploadPin(e.target.value)}
            placeholder="Optional PIN (4–12 digits; leave empty for no PIN)"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />

          {uploadProgress !== null && (
            <div className="space-y-1">
              <div className="text-xs flex justify-between">
                <span>Encrypting & uploading...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-black/10 overflow-hidden">
                <div className="h-full bg-blue-500 transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            {failedRetryFiles.length > 0 && (
              <GlassButton variant="secondary" onClick={() => executeUpload(failedRetryFiles)}>
                Retry Failed Upload
              </GlassButton>
            )}
            <GlassButton
              variant="primary"
              loading={uploadProgress !== null}
              disabled={queuedFiles.length === 0}
              onClick={() => executeUpload(queuedFiles)}
            >
              Encrypt & Upload
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Folder Create Modal */}
      <Modal isOpen={folderModalOpen} onClose={() => setFolderModalOpen(false)} title="Create Vault Folder" size="sm">
        <div className="space-y-3">
          <input
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name (e.g. Tax 2026)"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <input
            type="password"
            inputMode="numeric"
            value={newFolderPin}
            onChange={(e) => setNewFolderPin(e.target.value)}
            placeholder="Optional folder PIN (4–12 digits)"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setFolderModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={() => void handleCreateFolder()}>Create</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Edit Metadata Modal */}
      <Modal isOpen={Boolean(editDoc)} onClose={() => setEditDoc(null)} title="Edit Document Details" size="sm">
        <div className="space-y-3">
          <input
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            placeholder="Title"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <select
            value={editFolderId}
            onChange={(e) => setEditFolderId(e.target.value)}
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          >
            <option value="root">Root Vault</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
          <input
            value={editTags}
            onChange={(e) => setEditTags(e.target.value)}
            placeholder="Tags (comma separated)"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <textarea
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            placeholder="Description"
            rows={2}
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setEditDoc(null)}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={() => void handleSaveDocMeta()}>Save</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Document PIN Configuration Modal */}
      <Modal isOpen={Boolean(pinDoc)} onClose={() => setPinDoc(null)} title="Document PIN Protection" size="sm">
        <div className="space-y-3">
          {pinDoc?.pinProtected && (
            <div className="flex gap-2">
              <GlassButton
                variant={pinAction === 'change' ? 'primary' : 'secondary'}
                size="xs"
                onClick={() => setPinAction('change')}
              >
                Change PIN
              </GlassButton>
              <GlassButton
                variant={pinAction === 'remove' ? 'danger' : 'secondary'}
                size="xs"
                onClick={() => setPinAction('remove')}
              >
                Remove PIN
              </GlassButton>
            </div>
          )}

          {pinDoc?.pinProtected && (
            <>
              <input
                type="password"
                inputMode="numeric"
                value={currentPinInput}
                onChange={(e) => setCurrentPinInput(e.target.value)}
                placeholder="Current document PIN"
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              />
              <input
                type="password"
                value={accountPwInput}
                onChange={(e) => setAccountPwInput(e.target.value)}
                placeholder="Or account password (if forgot PIN)"
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              />
            </>
          )}

          {(pinAction === 'set' || pinAction === 'change') && (
            <input
              type="password"
              inputMode="numeric"
              value={newPinInput}
              onChange={(e) => setNewPinInput(e.target.value)}
              placeholder="New PIN (4–12 digits)"
              className="glass-input w-full px-3 py-2 rounded-xl text-sm"
            />
          )}

          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setPinDoc(null)}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={() => void handleSavePinAction()}>
              {pinAction === 'remove' ? 'Remove PIN' : 'Save PIN'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Unlock PIN Modal */}
      <Modal isOpen={Boolean(unlockPrompt)} onClose={() => setUnlockPrompt(null)} title="Unlock Protected Item" size="xs">
        <div className="space-y-3">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Enter PIN for <strong>{unlockPrompt?.label}</strong>
          </p>
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={unlockPinInput}
            onChange={(e) => setUnlockPinInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void handleSubmitUnlock() }}
            placeholder="4–12 digit PIN"
            className="glass-input w-full px-3 py-2 rounded-xl text-sm"
          />
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setUnlockPrompt(null)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={unlockBusy} onClick={() => void handleSubmitUnlock()}>
              Unlock
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Preview Modal */}
      <Modal
        isOpen={Boolean(previewState)}
        onClose={() => {
          if (previewState?.objectUrl) URL.revokeObjectURL(previewState.objectUrl)
          setPreviewState(null)
        }}
        title={previewState?.doc.title ?? 'Preview'}
        size="xl"
      >
        {previewState && (
          <div className="space-y-3">
            {['jpg', 'jpeg', 'png'].includes(previewState.doc.extension) && previewState.objectUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={previewState.objectUrl}
                alt={previewState.doc.title}
                className="max-h-[65vh] mx-auto rounded-xl object-contain"
              />
            ) : previewState.doc.extension === 'pdf' && previewState.objectUrl ? (
              <iframe
                src={previewState.objectUrl}
                title={previewState.doc.title}
                className="w-full h-[65vh] rounded-xl border border-black/10"
              />
            ) : previewState.textContent !== null ? (
              <pre className="p-4 rounded-xl glass-subtle text-xs overflow-auto max-h-[60vh] whitespace-pre-wrap">
                {previewState.textContent}
              </pre>
            ) : (
              <div className="p-6 text-center space-y-2">
                <CheckCircle2 size={28} className="mx-auto text-blue-500" />
                <p className="text-sm font-medium">
                  Decrypted and ready for download ({previewState.doc.originalFilename})
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Inline browser rendering is unavailable for .{previewState.doc.extension.toUpperCase()} files.
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <GlassButton
                variant="primary"
                size="sm"
                icon={<Download size={14} />}
                onClick={() => void handleAccessDocument(previewState.doc, 'download')}
              >
                Download Original
              </GlassButton>
              <GlassButton
                variant="secondary"
                size="sm"
                icon={<X size={14} />}
                onClick={() => {
                  if (previewState.objectUrl) URL.revokeObjectURL(previewState.objectUrl)
                  setPreviewState(null)
                }}
              >
                Close
              </GlassButton>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal isOpen={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Delete Document?" size="xs">
        <div className="space-y-3">
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Permanently erase <strong>{deleteTarget?.title}</strong> and invalidate all download links? This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</GlassButton>
            <GlassButton variant="danger" onClick={() => void handleDeleteDoc()}>Delete Permanently</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
