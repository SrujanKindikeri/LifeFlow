'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { VaultSidebar } from './VaultSidebar'
import { VaultToolbar } from './VaultToolbar'
import { VaultBrowser } from './VaultBrowser'
import { VaultPreviewModal } from './VaultPreviewModal'
import { VaultSecurityDrawer } from './VaultSecurityDrawer'
import { VaultModals } from './VaultModals'
import type {
  VaultDocItem,
  VaultFolderItem,
  VaultLogItem,
  VaultSidebarSection,
  VaultSortBy,
  VaultSortOrder,
  VaultUsageInfo,
  VaultViewMode,
} from './types'

export function VaultClient() {
  const { success, error: toastError, info } = useToast()
  const toastErrorRef = useRef(toastError)
  useEffect(() => {
    toastErrorRef.current = toastError
  }, [toastError])

  const [documents, setDocuments] = useState<VaultDocItem[]>([])
  const [folders, setFolders] = useState<VaultFolderItem[]>([])
  const [usage, setUsage] = useState<VaultUsageInfo | null>(null)
  const [recentLogs, setRecentLogs] = useState<VaultLogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  // Apple Files Navigation & View State
  const [section, setSection] = useState<VaultSidebarSection>('all')
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [viewMode, setViewMode] = useState<VaultViewMode>('grid')
  const [sortBy, setSortBy] = useState<VaultSortBy>('date')
  const [sortOrder, setSortOrder] = useState<VaultSortOrder>('desc')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)

  // Multi-selection
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set())

  // Short-lived in-memory unlock tickets (never persisted to disk/localStorage)
  const [docTickets, setDocTickets] = useState<Record<string, string>>({})
  const [folderTickets, setFolderTickets] = useState<Record<string, string>>({})

  // Drag & drop + Upload state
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
  const uploadInFlightRef = useRef(false)

  // Folder Modal
  const [folderModalOpen, setFolderModalOpen] = useState(false)
  const [editingFolder, setEditingFolder] = useState<VaultFolderItem | null>(null)
  const [folderNameInput, setFolderNameInput] = useState('')
  const [folderPinInput, setFolderPinInput] = useState('')

  // PIN Unlock Modal
  const [unlockPrompt, setUnlockPrompt] = useState<{
    kind: 'doc' | 'folder'
    id: string
    label: string
    pendingAction?: (ticket: string) => void
  } | null>(null)
  const [unlockPinInput, setUnlockPinInput] = useState('')
  const [unlockError, setUnlockError] = useState<string | null>(null)
  const [unlockBusy, setUnlockBusy] = useState(false)

  // Edit Metadata Modal
  const [editDoc, setEditDoc] = useState<VaultDocItem | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editTags, setEditTags] = useState('')
  const [editFolderId, setEditFolderId] = useState('root')

  // Manage PIN Modal
  const [pinDoc, setPinDoc] = useState<VaultDocItem | null>(null)
  const [pinAction, setPinAction] = useState<'set' | 'change' | 'remove'>('set')
  const [currentPinInput, setCurrentPinInput] = useState('')
  const [newPinInput, setNewPinInput] = useState('')
  const [accountPwInput, setAccountPwInput] = useState('')

  // Preview Modal
  const [previewState, setPreviewState] = useState<{
    doc: VaultDocItem
    objectUrl: string | null
    textContent: string | null
  } | null>(null)

  // Delete Confirm Modal
  const [deleteConfirm, setDeleteConfirm] = useState<{ doc: VaultDocItem; permanent: boolean } | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const autoLockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeFetchRef = useRef<AbortController | null>(null)

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 220)
    return () => clearTimeout(t)
  }, [search])

  const unlockedTicketCount = Object.keys(docTickets).length + Object.keys(folderTickets).length

  const lockAllTickets = useCallback(
    (silent = false) => {
      setDocTickets({})
      setFolderTickets({})
      setPreviewState((prev) => {
        if (prev?.objectUrl) URL.revokeObjectURL(prev.objectUrl)
        return null
      })
      if (!silent) info('All Vault PIN tickets locked.')
    },
    [info],
  )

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

  // Clear preview blob URL on unmount
  useEffect(() => {
    return () => {
      if (previewState?.objectUrl) URL.revokeObjectURL(previewState.objectUrl)
    }
  }, [previewState])

  const fetchVault = useCallback(
    async (opts?: { append?: boolean; targetPage?: number; isRefresh?: boolean }) => {
      const append = Boolean(opts?.append)
      const targetPage = opts?.targetPage ?? 1

      if (!append) {
        activeFetchRef.current?.abort()
      }
      const controller = new AbortController()
      if (!append) {
        activeFetchRef.current = controller
      }
      const timeoutId = setTimeout(() => controller.abort(), 15000)

      if (append) {
        setLoadingMore(true)
      } else if (opts?.isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setLoadError(null)

      try {
        const params = new URLSearchParams()
        if (debouncedSearch) params.set('q', debouncedSearch)
        if (section === 'folder' && selectedFolderId) {
          params.set('folderId', selectedFolderId)
        } else if (section === 'favorites') {
          params.set('view', 'favorites')
        } else if (section === 'trash') {
          params.set('view', 'trash')
        } else if (section === 'recents') {
          params.set('view', 'recents')
        }
        params.set('sort', sortBy)
        params.set('order', sortOrder)
        params.set('page', String(targetPage))
        params.set('limit', '60')

        const [docsRes, usageRes] = await Promise.all([
          fetch(`/api/vault/documents?${params.toString()}`, {
            cache: 'no-store',
            signal: controller.signal,
          }),
          fetch('/api/vault/usage', {
            cache: 'no-store',
            signal: controller.signal,
          }),
        ])

        if (!docsRes.ok) {
          const errBody = (await docsRes.json().catch(() => ({}))) as { error?: string }
          throw new Error(errBody.error || `Vault request failed (${docsRes.status})`)
        }

        const data = (await docsRes.json()) as {
          documents: VaultDocItem[]
          folders: VaultFolderItem[]
          usage: VaultUsageInfo
          pagination?: { page: number; hasMore: boolean }
        }

        setDocuments((prev) => (append ? [...prev, ...data.documents] : data.documents))
        setFolders(data.folders)
        setUsage(data.usage)
        setPage(data.pagination?.page ?? targetPage)
        setHasMore(Boolean(data.pagination?.hasMore))

        if (usageRes.ok) {
          const uData = (await usageRes.json()) as { recentLogs?: VaultLogItem[] }
          setRecentLogs(uData.recentLogs ?? [])
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          // Only surface timeout if this controller wasn't superseded by a newer request
          if (activeFetchRef.current === controller) {
            setLoadError('Request timed out while loading your Document Vault. Please retry.')
          }
          return
        }
        const msg = err instanceof Error ? err.message : 'Failed to load Document Vault.'
        setLoadError(msg)
        toastErrorRef.current(msg)
      } finally {
        clearTimeout(timeoutId)
        setLoading(false)
        setRefreshing(false)
        setLoadingMore(false)
      }
    },
    [debouncedSearch, section, selectedFolderId, sortBy, sortOrder],
  )

  useEffect(() => {
    setSelectedDocIds(new Set())
    void fetchVault({ targetPage: 1 })
  }, [fetchVault])

  // Breadcrumb path
  const breadcrumbs = useMemo(() => {
    if (section === 'recents') return [{ id: null, label: 'Recents' }]
    if (section === 'favorites') return [{ id: null, label: 'Favorites' }]
    if (section === 'trash') return [{ id: null, label: 'Recently Deleted' }]

    const base: Array<{ id: string | null; label: string }> = [{ id: null, label: 'All Documents' }]
    if (section === 'folder' && selectedFolderId) {
      const folderMap = new Map(folders.map((f) => [f.id, f]))
      const chain: VaultFolderItem[] = []
      let curr: VaultFolderItem | undefined = folderMap.get(selectedFolderId)
      while (curr) {
        chain.unshift(curr)
        curr = curr.parentId ? folderMap.get(curr.parentId) : undefined
      }
      for (const f of chain) {
        base.push({ id: f.id, label: f.name })
      }
    }
    return base
  }, [section, selectedFolderId, folders])

  // Subfolders visible in the current folder view
  const visibleFolders = useMemo(() => {
    if (debouncedSearch || section === 'recents' || section === 'favorites' || section === 'trash') {
      return []
    }
    const parentTarget = section === 'folder' ? selectedFolderId : null
    const list = folders.filter((f) => (f.parentId ?? null) === parentTarget)
    return [...list].sort((a, b) =>
      sortOrder === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name),
    )
  }, [debouncedSearch, section, selectedFolderId, folders, sortOrder])

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewState) {
          if (previewState.objectUrl) URL.revokeObjectURL(previewState.objectUrl)
          setPreviewState(null)
        } else if (selectionMode || selectedDocIds.size > 0) {
          setSelectionMode(false)
          setSelectedDocIds(new Set())
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        const tag = (document.activeElement?.tagName ?? '').toLowerCase()
        if (tag !== 'input' && tag !== 'textarea' && documents.length > 0) {
          e.preventDefault()
          setSelectionMode(true)
          setSelectedDocIds(new Set(documents.map((d) => d.id)))
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [previewState, selectionMode, selectedDocIds.size, documents])

  const handleOpenFolder = (folder: VaultFolderItem) => {
    if (folder.pinProtected && !folderTickets[folder.id]) {
      setUnlockPinInput('')
      setUnlockError(null)
      setUnlockPrompt({
        kind: 'folder',
        id: folder.id,
        label: folder.name,
        pendingAction: () => {
          setSection('folder')
          setSelectedFolderId(folder.id)
        },
      })
      return
    }
    setSection('folder')
    setSelectedFolderId(folder.id)
  }

  const executeUpload = (filesToSend: File[]) => {
    if (filesToSend.length === 0 || uploadInFlightRef.current) return
    uploadInFlightRef.current = true

    const fd = new FormData()
    for (const f of filesToSend) fd.append('files', f)
    if (uploadFolderId && uploadFolderId !== 'root') fd.append('folderId', uploadFolderId)
    if (uploadTitle.trim() && filesToSend.length === 1) fd.append('title', uploadTitle.trim())
    if (uploadDescription.trim()) fd.append('description', uploadDescription.trim())
    if (uploadTags.trim()) fd.append('tags', uploadTags.trim())
    if (uploadPin.trim()) fd.append('pin', uploadPin.trim())

    setUploadProgress(0)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/vault/documents')
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100))
    }
    xhr.onload = () => {
      uploadInFlightRef.current = false
      setUploadProgress(null)
      try {
        const data = JSON.parse(xhr.responseText || '{}') as {
          error?: string
          documents?: VaultDocItem[]
          rejectedFiles?: Array<{ filename: string; reason: string }>
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          success(`Encrypted and stored ${data.documents?.length ?? filesToSend.length} document(s).`)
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
          void fetchVault({ targetPage: 1 })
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
      uploadInFlightRef.current = false
      setUploadProgress(null)
      setFailedRetryFiles(filesToSend)
      toastError('Network error during upload. Click Retry to resend.')
    }
    xhr.send(fd)
  }

  const handleDropFiles = (filesList: FileList | null) => {
    if (!filesList || filesList.length === 0) return
    const next = Array.from(filesList).slice(0, 10)
    setQueuedFiles(next)
    setUploadFolderId(section === 'folder' && selectedFolderId ? selectedFolderId : 'root')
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
      setUnlockError(null)
      setUnlockPrompt({
        kind: 'doc',
        id: doc.id,
        label: doc.title,
        pendingAction: (t) => void handleAccessDocument(doc, mode, t, overrideFolderTicket),
      })
      return
    }
    if (doc.folderPinProtected && doc.folderId && !(overrideFolderTicket ?? folderTickets[doc.folderId])) {
      const folder = folders.find((f) => f.id === doc.folderId)
      setUnlockPinInput('')
      setUnlockError(null)
      setUnlockPrompt({
        kind: 'folder',
        id: doc.folderId,
        label: folder?.name || 'Protected Folder',
        pendingAction: (ft) => void handleAccessDocument(doc, mode, overrideDocTicket, ft),
      })
      return
    }

    try {
      const res = await fetch(
        `/api/vault/documents/${doc.id}/download?mode=${mode === 'preview' ? 'inline' : 'attachment'}`,
        { headers: buildAuthHeaders(doc, overrideDocTicket, overrideFolderTicket) },
      )
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        toastError(err.error || 'Failed to decrypt document.')
        return
      }
      const blob = await res.blob()
      if (mode === 'download') {
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = doc.originalFilename
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 5000)
        return
      }

      if (doc.extension === 'txt') {
        const textContent = await blob.text()
        setPreviewState({ doc, objectUrl: null, textContent })
      } else {
        const objectUrl = URL.createObjectURL(blob)
        setPreviewState({ doc, objectUrl, textContent: null })
      }
    } catch {
      toastError('Network error while decrypting document.')
    }
  }

  const handleSubmitUnlock = async () => {
    if (!unlockPrompt || !unlockPinInput.trim()) return
    setUnlockBusy(true)
    setUnlockError(null)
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
      const data = (await res.json().catch(() => ({}))) as { ticket?: string; error?: string }
      if (!res.ok || !data.ticket) {
        setUnlockError(data.error || 'Invalid PIN.')
        return
      }
      if (unlockPrompt.kind === 'doc') {
        setDocTickets((prev) => ({ ...prev, [unlockPrompt.id]: data.ticket! }))
      } else {
        setFolderTickets((prev) => ({ ...prev, [unlockPrompt.id]: data.ticket! }))
      }
      const pending = unlockPrompt.pendingAction
      const ticket = data.ticket
      setUnlockPrompt(null)
      setUnlockPinInput('')
      if (pending) pending(ticket)
    } catch {
      setUnlockError('Failed to verify PIN.')
    } finally {
      setUnlockBusy(false)
    }
  }

  const handleSaveFolder = async () => {
    if (!folderNameInput.trim()) {
      toastError('Folder name is required.')
      return
    }
    try {
      const res = editingFolder
        ? await fetch(`/api/vault/folders/${editingFolder.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: folderNameInput.trim() }),
          })
        : await fetch('/api/vault/folders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: folderNameInput.trim(),
              parentId: section === 'folder' ? selectedFolderId : null,
              pin: folderPinInput.trim() || undefined,
            }),
          })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Folder operation failed.')
        return
      }
      success(editingFolder ? 'Folder renamed.' : 'Folder created.')
      setFolderModalOpen(false)
      setEditingFolder(null)
      setFolderNameInput('')
      setFolderPinInput('')
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while saving folder.')
    }
  }

  const handleDeleteFolder = async (folder: VaultFolderItem) => {
    try {
      const res = await fetch(`/api/vault/folders/${folder.id}`, { method: 'DELETE' })
      if (!res.ok) {
        toastError('Failed to delete folder.')
        return
      }
      success(`Deleted folder "${folder.name}". Documents were moved safely to All Documents.`)
      if (selectedFolderId === folder.id) {
        setSection('all')
        setSelectedFolderId(null)
      }
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while deleting folder.')
    }
  }

  const handleToggleFavorite = async (doc: VaultDocItem) => {
    try {
      const res = await fetch(`/api/vault/documents/${doc.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFavorite: !doc.isFavorite }),
      })
      if (!res.ok) {
        toastError('Failed to update favorite status.')
        return
      }
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, isFavorite: !doc.isFavorite } : d)),
      )
      setPreviewState((prev) =>
        prev && prev.doc.id === doc.id
          ? { ...prev, doc: { ...prev.doc, isFavorite: !doc.isFavorite } }
          : prev,
      )
    } catch {
      toastError('Network error while updating favorite.')
    }
  }

  const handleSaveEditDoc = async () => {
    if (!editDoc || !editTitle.trim()) return
    try {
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
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Failed to update document.')
        return
      }
      success('Document updated.')
      setEditDoc(null)
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while updating document.')
    }
  }

  const handleSubmitManagePin = async () => {
    if (!pinDoc) return
    try {
      const res = await fetch(`/api/vault/documents/${pinDoc.id}/pin`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: pinAction,
          currentPin: currentPinInput.trim() || undefined,
          newPin: newPinInput.trim() || undefined,
          accountPassword: accountPwInput || undefined,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        toastError(data.error || 'Failed to update PIN.')
        return
      }
      success(pinAction === 'remove' ? 'PIN lock removed.' : 'Document PIN updated.')
      setDocTickets((prev) => {
        const next = { ...prev }
        delete next[pinDoc.id]
        return next
      })
      setPinDoc(null)
      setCurrentPinInput('')
      setNewPinInput('')
      setAccountPwInput('')
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while updating PIN.')
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteConfirm) return
    const { doc, permanent } = deleteConfirm
    try {
      const res = await fetch(
        `/api/vault/documents/${doc.id}${permanent ? '?permanent=true' : ''}`,
        { method: 'DELETE' },
      )
      if (!res.ok) {
        toastError('Failed to delete document.')
        return
      }
      success(permanent ? 'Document permanently deleted.' : 'Moved to Recently Deleted.')
      setDeleteConfirm(null)
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while deleting document.')
    }
  }

  const handleRestoreDoc = async (doc: VaultDocItem) => {
    try {
      const res = await fetch(`/api/vault/documents/${doc.id}/restore`, { method: 'POST' })
      if (!res.ok) {
        toastError('Failed to restore document.')
        return
      }
      success(`Restored "${doc.title}".`)
      void fetchVault({ targetPage: 1 })
    } catch {
      toastError('Network error while restoring document.')
    }
  }

  const handleChangeAutoLock = async (minutes: number) => {
    try {
      const res = await fetch('/api/vault/usage', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoLockMinutes: minutes }),
      })
      if (!res.ok) {
        toastError('Failed to update auto-lock setting.')
        return
      }
      const data = (await res.json()) as { usage: VaultUsageInfo }
      setUsage(data.usage)
      success(`Auto-lock set to ${minutes} minute(s).`)
    } catch {
      toastError('Network error while updating auto-lock.')
    }
  }

  const handleBatchFavorite = async (favorite: boolean) => {
    const ids = Array.from(selectedDocIds)
    await Promise.all(
      ids.map((id) =>
        fetch(`/api/vault/documents/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isFavorite: favorite }),
        }),
      ),
    )
    setSelectedDocIds(new Set())
    setSelectionMode(false)
    void fetchVault({ targetPage: 1 })
  }

  const handleBatchDelete = async (permanent: boolean) => {
    const ids = Array.from(selectedDocIds)
    await Promise.all(
      ids.map((id) =>
        fetch(`/api/vault/documents/${id}${permanent ? '?permanent=true' : ''}`, {
          method: 'DELETE',
        }),
      ),
    )
    success(permanent ? `Permanently deleted ${ids.length} item(s).` : `Moved ${ids.length} item(s) to Recently Deleted.`)
    setSelectedDocIds(new Set())
    setSelectionMode(false)
    void fetchVault({ targetPage: 1 })
  }

  const handleBatchRestore = async () => {
    const ids = Array.from(selectedDocIds)
    await Promise.all(ids.map((id) => fetch(`/api/vault/documents/${id}/restore`, { method: 'POST' })))
    success(`Restored ${ids.length} item(s).`)
    setSelectedDocIds(new Set())
    setSelectionMode(false)
    void fetchVault({ targetPage: 1 })
  }

  return (
    <div
      className="relative flex gap-3 min-h-[640px] lg:h-[calc(100vh-2.25rem)] bg-transparent"
      onDragOver={(e) => {
        e.preventDefault()
        setDragActive(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragActive(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDragActive(false)
        handleDropFiles(e.dataTransfer.files)
      }}
    >
      {/* Hidden File Picker */}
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

      {/* Drag & Drop Overlay */}
      {dragActive && (
        <div className="absolute inset-0 z-40 bg-[#007AFF]/12 backdrop-blur-xs border-2 border-dashed border-[#007AFF] rounded-2xl flex flex-col items-center justify-center gap-2 pointer-events-none">
          <div className="w-14 h-14 rounded-2xl bg-[#007AFF] text-white flex items-center justify-center shadow-lg">
            <Upload size={26} />
          </div>
          <p className="text-sm font-semibold text-[#007AFF]">Drop files to encrypt and store in Vault</p>
        </div>
      )}

      {/* Apple Files Sidebar */}
      <VaultSidebar
        section={section}
        selectedFolderId={selectedFolderId}
        folders={folders}
        usage={usage}
        unlockedTicketCount={unlockedTicketCount}
        onSelectSection={(nextSection, nextFolderId) => {
          setSection(nextSection)
          setSelectedFolderId(nextFolderId ?? null)
        }}
        onOpenSecurity={() => setSecurityOpen(true)}
        onLockAll={() => lockAllTickets(false)}
        onRenameFolder={(folder) => {
          setEditingFolder(folder)
          setFolderNameInput(folder.name)
          setFolderPinInput('')
          setFolderModalOpen(true)
        }}
        onDeleteFolder={(folder) => void handleDeleteFolder(folder)}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 rounded-2xl bg-white/45 dark:bg-zinc-900/45 backdrop-blur-xl overflow-hidden">
        <VaultToolbar
          breadcrumbs={breadcrumbs}
          onNavigateCrumb={(fid) => {
            if (fid === null) {
              setSection('all')
              setSelectedFolderId(null)
            } else {
              setSection('folder')
              setSelectedFolderId(fid)
            }
          }}
          search={search}
          onSearchChange={setSearch}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSortChange={(by, order) => {
            setSortBy(by)
            setSortOrder(order)
          }}
          refreshing={refreshing}
          onRefresh={() => void fetchVault({ targetPage: 1, isRefresh: true })}
          onNewFolder={() => {
            setEditingFolder(null)
            setFolderNameInput('')
            setFolderPinInput('')
            setFolderModalOpen(true)
          }}
          onOpenUpload={() => {
            setUploadFolderId(section === 'folder' && selectedFolderId ? selectedFolderId : 'root')
            setUploadOpen(true)
          }}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onOpenSecurity={() => setSecurityOpen(true)}
          onLockAll={() => lockAllTickets(false)}
          unlockedTicketCount={unlockedTicketCount}
          selectionMode={selectionMode}
          onToggleSelectionMode={() => {
            setSelectionMode((v) => !v)
            setSelectedDocIds(new Set())
          }}
          selectedCount={selectedDocIds.size}
          isTrashView={section === 'trash'}
          folders={folders}
        />

        <VaultBrowser
          loading={loading}
          loadError={loadError}
          onRetry={() => void fetchVault({ targetPage: 1 })}
          viewMode={viewMode}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSortChange={(by, order) => {
            setSortBy(by)
            setSortOrder(order)
          }}
          visibleFolders={visibleFolders}
          documents={documents}
          docTickets={docTickets}
          folderTickets={folderTickets}
          selectionMode={selectionMode}
          selectedDocIds={selectedDocIds}
          onToggleSelectDoc={(id) =>
            setSelectedDocIds((prev) => {
              const next = new Set(prev)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              return next
            })
          }
          onSelectAllDocs={() => setSelectedDocIds(new Set(documents.map((d) => d.id)))}
          onClearSelection={() => setSelectedDocIds(new Set())}
          onOpenFolder={handleOpenFolder}
          onPreviewDoc={(doc) => void handleAccessDocument(doc, 'preview')}
          onDownloadDoc={(doc) => void handleAccessDocument(doc, 'download')}
          onToggleFavorite={(doc) => void handleToggleFavorite(doc)}
          onEditDoc={(doc) => {
            setEditDoc(doc)
            setEditTitle(doc.title)
            setEditDescription(doc.description)
            setEditTags(doc.tags.join(', '))
            setEditFolderId(doc.folderId ?? 'root')
          }}
          onManagePin={(doc) => {
            setPinDoc(doc)
            setPinAction(doc.pinProtected ? 'change' : 'set')
            setCurrentPinInput('')
            setNewPinInput('')
            setAccountPwInput('')
          }}
          onLockDoc={(doc) => {
            setDocTickets((prev) => {
              const next = { ...prev }
              delete next[doc.id]
              return next
            })
            info(`Locked "${doc.title}".`)
          }}
          onDeleteDoc={(doc, permanent = false) => setDeleteConfirm({ doc, permanent })}
          onRestoreDoc={(doc) => void handleRestoreDoc(doc)}
          onBatchFavorite={(fav) => void handleBatchFavorite(fav)}
          onBatchDelete={(perm) => void handleBatchDelete(perm)}
          onBatchRestore={() => void handleBatchRestore()}
          onOpenUpload={() => {
            setUploadFolderId(section === 'folder' && selectedFolderId ? selectedFolderId : 'root')
            setUploadOpen(true)
          }}
          isTrashView={section === 'trash'}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => void fetchVault({ append: true, targetPage: page + 1 })}
          usage={usage}
        />
      </div>

      {/* Preview Modal */}
      <VaultPreviewModal
        preview={previewState}
        onClose={() => {
          if (previewState?.objectUrl) URL.revokeObjectURL(previewState.objectUrl)
          setPreviewState(null)
        }}
        onDownload={(doc) => void handleAccessDocument(doc, 'download')}
        onRename={(doc) => {
          setEditDoc(doc)
          setEditTitle(doc.title)
          setEditDescription(doc.description)
          setEditTags(doc.tags.join(', '))
          setEditFolderId(doc.folderId ?? 'root')
        }}
        onToggleFavorite={(doc) => void handleToggleFavorite(doc)}
      />

      {/* Security & Audit Drawer */}
      <VaultSecurityDrawer
        open={securityOpen}
        onClose={() => setSecurityOpen(false)}
        usage={usage}
        unlockedTicketCount={unlockedTicketCount}
        recentLogs={recentLogs}
        onChangeAutoLock={(m) => void handleChangeAutoLock(m)}
        onLockAll={() => lockAllTickets(false)}
      />

      {/* Modals */}
      <VaultModals
        folders={folders}
        maxFileBytes={usage?.maxFileBytes ?? 15 * 1024 * 1024}
        uploadOpen={uploadOpen}
        onCloseUpload={() => setUploadOpen(false)}
        queuedFiles={queuedFiles}
        onPickMoreFiles={() => fileInputRef.current?.click()}
        uploadTitle={uploadTitle}
        onUploadTitleChange={setUploadTitle}
        uploadFolderId={uploadFolderId}
        onUploadFolderIdChange={setUploadFolderId}
        uploadTags={uploadTags}
        onUploadTagsChange={setUploadTags}
        uploadDescription={uploadDescription}
        onUploadDescriptionChange={setUploadDescription}
        uploadPin={uploadPin}
        onUploadPinChange={setUploadPin}
        uploadProgress={uploadProgress}
        failedRetryFiles={failedRetryFiles}
        onStartUpload={executeUpload}
        folderModalOpen={folderModalOpen}
        editingFolder={editingFolder}
        onCloseFolderModal={() => setFolderModalOpen(false)}
        folderNameInput={folderNameInput}
        onFolderNameInputChange={setFolderNameInput}
        folderPinInput={folderPinInput}
        onFolderPinInputChange={setFolderPinInput}
        onSaveFolder={() => void handleSaveFolder()}
        unlockPrompt={unlockPrompt}
        onCloseUnlock={() => setUnlockPrompt(null)}
        unlockPinInput={unlockPinInput}
        onUnlockPinInputChange={setUnlockPinInput}
        unlockError={unlockError}
        unlockBusy={unlockBusy}
        onSubmitUnlock={() => void handleSubmitUnlock()}
        editDoc={editDoc}
        onCloseEditDoc={() => setEditDoc(null)}
        editTitle={editTitle}
        onEditTitleChange={setEditTitle}
        editDescription={editDescription}
        onEditDescriptionChange={setEditDescription}
        editTags={editTags}
        onEditTagsChange={setEditTags}
        editFolderId={editFolderId}
        onEditFolderIdChange={setEditFolderId}
        onSaveEditDoc={() => void handleSaveEditDoc()}
        pinDoc={pinDoc}
        onClosePinDoc={() => setPinDoc(null)}
        pinAction={pinAction}
        onPinActionChange={setPinAction}
        currentPinInput={currentPinInput}
        onCurrentPinInputChange={setCurrentPinInput}
        newPinInput={newPinInput}
        onNewPinInputChange={setNewPinInput}
        accountPwInput={accountPwInput}
        onAccountPwInputChange={setAccountPwInput}
        onSubmitManagePin={() => void handleSubmitManagePin()}
        deleteConfirm={deleteConfirm}
        onCloseDeleteConfirm={() => setDeleteConfirm(null)}
        onConfirmDelete={() => void handleConfirmDelete()}
      />
    </div>
  )
}
