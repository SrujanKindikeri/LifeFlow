'use client'

import { useState } from 'react'
import {
  Folder, FolderLock, FileText, Image as ImageIcon, FileSpreadsheet, Archive, File,
  Lock, Unlock, Star, MoreHorizontal, Eye, Download, Pencil, KeyRound, Trash2,
  RotateCcw, AlertCircle, RefreshCw, ShieldCheck, Upload, Check, GraduationCap,
  FolderInput,
} from 'lucide-react'
import {
  formatBytes,
  formatShortDate,
  formatTypeLabel,
  type VaultDocItem,
  type VaultFolderItem,
  type VaultSortBy,
  type VaultSortOrder,
  type VaultUsageInfo,
  type VaultViewMode,
} from './types'

interface VaultBrowserProps {
  loading: boolean
  loadError: string | null
  onRetry: () => void
  viewMode: VaultViewMode
  sortBy: VaultSortBy
  sortOrder: VaultSortOrder
  onSortChange: (by: VaultSortBy, order: VaultSortOrder) => void
  visibleFolders: VaultFolderItem[]
  documents: VaultDocItem[]
  docTickets: Record<string, string>
  folderTickets: Record<string, string>
  selectionMode: boolean
  selectedDocIds: Set<string>
  onToggleSelectDoc: (id: string) => void
  onSelectAllDocs: () => void
  onClearSelection: () => void
  onOpenFolder: (folder: VaultFolderItem) => void
  onPreviewDoc: (doc: VaultDocItem) => void
  onDownloadDoc: (doc: VaultDocItem) => void
  onToggleFavorite: (doc: VaultDocItem) => void
  onEditDoc: (doc: VaultDocItem) => void
  onManagePin: (doc: VaultDocItem) => void
  onLockDoc: (doc: VaultDocItem) => void
  onDeleteDoc: (doc: VaultDocItem, permanent?: boolean) => void
  onRestoreDoc: (doc: VaultDocItem) => void
  onBatchFavorite: (favorite: boolean) => void
  onBatchDelete: (permanent: boolean) => void
  onBatchRestore: () => void
  onOpenUpload: () => void
  isTrashView: boolean
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  usage: VaultUsageInfo | null
}

export function renderVaultFileIcon(ext: string, size = 20) {
  const e = ext.toLowerCase()
  if (['jpg', 'jpeg', 'png', 'heic'].includes(e)) return <ImageIcon size={size} className="text-sky-500" />
  if (['xls', 'xlsx'].includes(e)) return <FileSpreadsheet size={size} className="text-emerald-600" />
  if (['ppt', 'pptx'].includes(e)) return <FileText size={size} className="text-orange-500" />
  if (e === 'zip') return <Archive size={size} className="text-amber-500" />
  if (['pdf', 'doc', 'docx', 'txt'].includes(e)) return <FileText size={size} className="text-[#007AFF]" />
  return <File size={size} className="text-slate-400" />
}

export function VaultBrowser({
  loading,
  loadError,
  onRetry,
  viewMode,
  sortBy,
  sortOrder,
  onSortChange,
  visibleFolders,
  documents,
  docTickets,
  folderTickets,
  selectionMode,
  selectedDocIds,
  onToggleSelectDoc,
  onSelectAllDocs,
  onClearSelection,
  onOpenFolder,
  onPreviewDoc,
  onDownloadDoc,
  onToggleFavorite,
  onEditDoc,
  onManagePin,
  onLockDoc,
  onDeleteDoc,
  onRestoreDoc,
  onBatchFavorite,
  onBatchDelete,
  onBatchRestore,
  onOpenUpload,
  isTrashView,
  hasMore,
  loadingMore,
  onLoadMore,
  usage,
}: VaultBrowserProps) {
  const [menuState, setMenuState] = useState<{ docId: string; x?: number; y?: number } | null>(null)

  const isDocUnlocked = (doc: VaultDocItem) => {
    const docOk = !doc.pinProtected || Boolean(docTickets[doc.id])
    const folderOk = !doc.folderPinProtected || (doc.folderId ? Boolean(folderTickets[doc.folderId]) : true)
    return docOk && folderOk
  }

  const renderContextMenu = (doc: VaultDocItem) => {
    if (menuState?.docId !== doc.id) return null
    const unlocked = isDocUnlocked(doc)

    return (
      <div
        role="menu"
        className="absolute right-2 top-9 z-40 w-48 rounded-xl border border-black/10 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-2xl py-1.5 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        {isTrashView ? (
          <>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onRestoreDoc(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <RotateCcw size={13} className="text-[#007AFF]" />
              Restore to Vault
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onDeleteDoc(doc, true)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-rose-600 hover:bg-rose-500/10"
            >
              <Trash2 size={13} />
              Delete Permanently
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onPreviewDoc(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Eye size={13} />
              Quick Look
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onDownloadDoc(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Download size={13} />
              Download
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onToggleFavorite(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Star size={13} className={doc.isFavorite ? 'fill-amber-400 text-amber-400' : ''} />
              {doc.isFavorite ? 'Remove Favorite' : 'Add to Favorites'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onEditDoc(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Pencil size={13} />
              Rename &amp; Details
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onEditDoc(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <FolderInput size={13} />
              Move to Folder
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onManagePin(doc)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <KeyRound size={13} />
              {doc.pinProtected ? 'Manage PIN Lock' : 'Add PIN Lock'}
            </button>
            {doc.pinProtected && unlocked && (
              <button
                type="button"
                onClick={() => {
                  setMenuState(null)
                  onLockDoc(doc)
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-amber-600 hover:bg-amber-500/10"
              >
                <Lock size={13} />
                Lock Now
              </button>
            )}
            <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
            <button
              type="button"
              onClick={() => {
                setMenuState(null)
                onDeleteDoc(doc, false)
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-rose-600 hover:bg-rose-500/10"
            >
              <Trash2 size={13} />
              Move to Recently Deleted
            </button>
          </>
        )}
      </div>
    )
  }

  // Error State with Retry
  if (loadError && !loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 px-4 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 flex items-center justify-center">
          <AlertCircle size={24} className="text-rose-500" />
        </div>
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Could not load Document Vault
        </p>
        <p className="text-xs max-w-sm" style={{ color: 'var(--text-muted)' }}>
          {loadError}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[#007AFF] text-white hover:bg-[#0066D6] transition-colors"
        >
          <RefreshCw size={13} />
          Retry
        </button>
      </div>
    )
  }

  // Loading Skeletons (never permanent!)
  if (loading && documents.length === 0 && visibleFolders.length === 0) {
    return (
      <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
        {Array.from({ length: 10 }).map((_, i) => (
          <div
            key={i}
            className="rounded-2xl p-4 border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.025] dark:bg-white/[0.03] animate-pulse space-y-3"
          >
            <div className="w-10 h-10 rounded-xl bg-black/[0.08] dark:bg-white/[0.08]" />
            <div className="h-3.5 w-3/4 rounded bg-black/[0.08] dark:bg-white/[0.08]" />
            <div className="h-2.5 w-1/2 rounded bg-black/[0.06] dark:bg-white/[0.06]" />
          </div>
        ))}
      </div>
    )
  }

  // Empty State
  if (!loading && visibleFolders.length === 0 && documents.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 px-4 text-center space-y-3">
        <div className="w-14 h-14 rounded-2xl bg-[#007AFF]/10 flex items-center justify-center">
          <ShieldCheck size={28} className="text-[#007AFF]" />
        </div>
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {isTrashView ? 'Recently Deleted is Empty' : 'This Folder is Empty'}
        </p>
        <p className="text-xs max-w-sm" style={{ color: 'var(--text-muted)' }}>
          {isTrashView
            ? 'Deleted documents appear here so you can restore them or permanently erase them.'
            : 'Drag and drop files here or click Upload to encrypt and store documents privately.'}
        </p>
        {!isTrashView && (
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-[#007AFF] text-white hover:bg-[#0066D6] transition-colors"
          >
            <Upload size={13} />
            Upload Files
          </button>
        )}
      </div>
    )
  }

  const showSelectionBar = selectionMode || selectedDocIds.size > 0

  return (
    <div className="flex-1 flex flex-col min-h-0" onClick={() => setMenuState(null)}>
      {/* Batch Selection Bar */}
      {showSelectionBar && (
        <div className="px-4 py-2 border-b border-black/[0.06] dark:border-white/[0.08] bg-[#007AFF]/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-[#007AFF]">{selectedDocIds.size} selected</span>
            <button type="button" onClick={onSelectAllDocs} className="hover:underline">
              Select All
            </button>
            {selectedDocIds.size > 0 && (
              <button type="button" onClick={onClearSelection} className="hover:underline opacity-75">
                Clear
              </button>
            )}
          </div>
          {selectedDocIds.size > 0 && (
            <div className="flex items-center gap-2">
              {isTrashView ? (
                <>
                  <button
                    type="button"
                    onClick={onBatchRestore}
                    className="px-2.5 py-1 rounded-lg bg-[#007AFF] text-white font-medium"
                  >
                    Restore Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => onBatchDelete(true)}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-medium"
                  >
                    Delete Permanently
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onBatchFavorite(true)}
                    className="px-2.5 py-1 rounded-lg bg-black/[0.06] dark:bg-white/[0.1] font-medium"
                  >
                    Favorite
                  </button>
                  <button
                    type="button"
                    onClick={() => onBatchDelete(false)}
                    className="px-2.5 py-1 rounded-lg bg-rose-600/12 text-rose-600 font-medium"
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Grid View */}
      {viewMode === 'grid' ? (
        <div className="flex-1 flex flex-col p-4 sm:p-5 gap-5 overflow-y-auto">
          {/* Folders Section */}
          {visibleFolders.length > 0 && (
            <section className="space-y-2.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider px-0.5" style={{ color: 'var(--text-muted)' }}>
                Folders
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
                {visibleFolders.map((folder) => {
                  const unlocked = !folder.pinProtected || Boolean(folderTickets[folder.id])
                  const isAcademicInbox = folder.name === 'Academic Document Inbox'
                  return (
                    <div
                      key={folder.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenFolder(folder)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onOpenFolder(folder)
                        }
                      }}
                      className="group relative rounded-2xl p-3.5 border border-black/[0.06] dark:border-white/[0.08] bg-white/80 dark:bg-zinc-900/60 hover:bg-white dark:hover:bg-zinc-800/80 hover:border-[#007AFF]/40 transition-all cursor-pointer select-none shadow-2xs"
                    >
                      <div className="flex items-start justify-between mb-3">
                        <div className="w-11 h-11 rounded-xl bg-[#007AFF]/10 flex items-center justify-center">
                          {isAcademicInbox ? (
                            <GraduationCap size={22} className="text-[#007AFF]" />
                          ) : folder.pinProtected ? (
                            <FolderLock size={22} style={{ color: folder.color || '#007AFF' }} />
                          ) : (
                            <Folder size={22} style={{ color: folder.color || '#007AFF' }} />
                          )}
                        </div>
                        {folder.pinProtected && (
                          <span className="p-1 rounded-full bg-black/[0.05] dark:bg-white/[0.08]">
                            {unlocked ? <Unlock size={11} className="text-emerald-600" /> : <Lock size={11} className="text-amber-500" />}
                          </span>
                        )}
                      </div>
                      <p className="text-[13px] font-medium line-clamp-2 leading-snug" style={{ color: 'var(--text-primary)' }}>
                        {folder.name}
                      </p>
                      <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                        {folder.pinProtected ? 'PIN-Protected Folder' : 'Folder'}
                      </p>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {/* Documents Section or Balanced Dropzone */}
          {documents.length > 0 ? (
            <section className="space-y-2.5">
              {visibleFolders.length > 0 && (
                <p className="text-[11px] font-semibold uppercase tracking-wider px-0.5" style={{ color: 'var(--text-muted)' }}>
                  Documents
                </p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
                {documents.map((doc) => {
            const unlocked = isDocUnlocked(doc)
            const selected = selectedDocIds.has(doc.id)
            return (
              <div
                key={doc.id}
                tabIndex={0}
                onClick={(e) => {
                  if (selectionMode || e.metaKey || e.ctrlKey) {
                    onToggleSelectDoc(doc.id)
                  } else if (!isTrashView) {
                    onPreviewDoc(doc)
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenuState({ docId: doc.id })
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isTrashView) {
                    e.preventDefault()
                    onPreviewDoc(doc)
                  }
                }}
                className={`group relative rounded-2xl p-3.5 border transition-all cursor-pointer select-none ${
                  selected
                    ? 'border-[#007AFF] bg-[#007AFF]/[0.08] ring-1 ring-[#007AFF]/40'
                    : 'border-black/[0.06] dark:border-white/[0.08] bg-white/75 dark:bg-zinc-900/60 hover:bg-white dark:hover:bg-zinc-800/80 hover:border-[#007AFF]/35'
                }`}
              >
                <div className="flex items-start justify-between gap-1 mb-3">
                  <div className="w-11 h-11 rounded-xl bg-black/[0.035] dark:bg-white/[0.06] flex items-center justify-center shrink-0">
                    {renderVaultFileIcon(doc.extension, 22)}
                  </div>

                  <div className="flex items-center gap-1">
                    {selectionMode && (
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                          selected
                            ? 'bg-[#007AFF] border-[#007AFF] text-white'
                            : 'border-black/25 dark:border-white/25'
                        }`}
                      >
                        {selected && <Check size={10} />}
                      </span>
                    )}
                    {doc.isFavorite && !isTrashView && (
                      <Star size={12} className="fill-amber-400 text-amber-400" />
                    )}
                    {(doc.pinProtected || doc.folderPinProtected) && (
                      <span title={unlocked ? 'Unlocked in memory' : 'PIN Locked'}>
                        {unlocked ? (
                          <Unlock size={12} className="text-emerald-600" />
                        ) : (
                          <Lock size={12} className="text-amber-500" />
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={`Actions for ${doc.title}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setMenuState((prev) => (prev?.docId === doc.id ? null : { docId: doc.id }))
                      }}
                      className="p-1 rounded-lg opacity-60 group-hover:opacity-100 hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                    >
                      <MoreHorizontal size={14} />
                    </button>
                  </div>
                </div>

                <p className="text-[13px] font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                  {doc.title}
                </p>
                <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {doc.extension.toUpperCase()} · {formatBytes(doc.sizeBytes)}
                </p>
                <p className="text-[10px] truncate mt-0.5 opacity-75" style={{ color: 'var(--text-muted)' }}>
                  {formatShortDate(doc.updatedAt)}
                </p>

                {renderContextMenu(doc)}
              </div>
            )
          })}
              </div>
            </section>
          ) : !isTrashView ? (
            <div
              onClick={onOpenUpload}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onOpenUpload()
                }
              }}
              className="flex-1 min-h-[220px] rounded-2xl border border-dashed border-black/[0.12] dark:border-white/[0.14] bg-black/[0.015] dark:bg-white/[0.02] hover:bg-[#007AFF]/[0.04] hover:border-[#007AFF]/45 transition-all flex flex-col items-center justify-center text-center p-6 gap-2.5 cursor-pointer"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#007AFF]/10 flex items-center justify-center">
                <Upload size={22} className="text-[#007AFF]" />
              </div>
              <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                Drop files here or click to Upload
              </p>
              <p className="text-xs max-w-md" style={{ color: 'var(--text-muted)' }}>
                Encrypted with AES-256-GCM before storage · Supports PDF, Word, Excel, PowerPoint, JPG, PNG, HEIC, TXT, and ZIP (up to {formatBytes(usage?.maxFileBytes ?? 15 * 1024 * 1024)} each).
              </p>
            </div>
          ) : null}
        </div>
      ) : (
        /* List View */
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                {selectionMode && <th className="py-2.5 pl-4 w-8" />}
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => onSortChange('name', sortBy === 'name' && sortOrder === 'asc' ? 'desc' : 'asc')}
                    className="hover:opacity-100 opacity-80"
                  >
                    Name {sortBy === 'name' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2.5 px-3 hidden sm:table-cell">
                  <button
                    type="button"
                    onClick={() => onSortChange('date', sortBy === 'date' && sortOrder === 'desc' ? 'asc' : 'desc')}
                    className="hover:opacity-100 opacity-80"
                  >
                    Date Modified {sortBy === 'date' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2.5 px-3 hidden md:table-cell">
                  <button
                    type="button"
                    onClick={() => onSortChange('type', sortBy === 'type' && sortOrder === 'asc' ? 'desc' : 'asc')}
                    className="hover:opacity-100 opacity-80"
                  >
                    Kind {sortBy === 'type' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => onSortChange('size', sortBy === 'size' && sortOrder === 'desc' ? 'asc' : 'desc')}
                    className="hover:opacity-100 opacity-80"
                  >
                    Size {sortBy === 'size' ? (sortOrder === 'asc' ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th className="py-2.5 pr-4 w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
              {visibleFolders.map((folder) => {
                const isAcademicInbox = folder.name === 'Academic Document Inbox'
                return (
                  <tr
                    key={folder.id}
                    onClick={() => onOpenFolder(folder)}
                    className="hover:bg-black/[0.03] dark:hover:bg-white/[0.04] cursor-pointer transition-colors"
                  >
                    {selectionMode && <td className="py-2.5 pl-4" />}
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2.5">
                        {isAcademicInbox ? (
                          <GraduationCap size={17} className="text-[#007AFF] shrink-0" />
                        ) : folder.pinProtected ? (
                          <FolderLock size={17} style={{ color: folder.color || '#007AFF' }} className="shrink-0" />
                        ) : (
                          <Folder size={17} style={{ color: folder.color || '#007AFF' }} className="shrink-0" />
                        )}
                        <span className="font-medium truncate">{folder.name}</span>
                        {folder.pinProtected && <Lock size={11} className="text-amber-500 shrink-0" />}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 hidden sm:table-cell text-xs" style={{ color: 'var(--text-muted)' }}>
                      {formatShortDate(folder.createdAt)}
                    </td>
                    <td className="py-2.5 px-3 hidden md:table-cell text-xs" style={{ color: 'var(--text-muted)' }}>
                      Folder
                    </td>
                    <td className="py-2.5 px-3 text-right text-xs" style={{ color: 'var(--text-muted)' }}>
                      —
                    </td>
                    <td className="py-2.5 pr-4" />
                  </tr>
                )
              })}

              {documents.map((doc) => {
                const unlocked = isDocUnlocked(doc)
                const selected = selectedDocIds.has(doc.id)
                return (
                  <tr
                    key={doc.id}
                    onClick={(e) => {
                      if (selectionMode || e.metaKey || e.ctrlKey) {
                        onToggleSelectDoc(doc.id)
                      } else if (!isTrashView) {
                        onPreviewDoc(doc)
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setMenuState({ docId: doc.id })
                    }}
                    className={`cursor-pointer transition-colors ${
                      selected
                        ? 'bg-[#007AFF]/[0.08]'
                        : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {selectionMode && (
                      <td className="py-2.5 pl-4">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => onToggleSelectDoc(doc.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Select ${doc.title}`}
                        />
                      </td>
                    )}
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderVaultFileIcon(doc.extension, 17)}
                        <span className="font-medium truncate max-w-[260px]" style={{ color: 'var(--text-primary)' }}>
                          {doc.title}
                        </span>
                        {doc.isFavorite && !isTrashView && (
                          <Star size={12} className="fill-amber-400 text-amber-400 shrink-0" />
                        )}
                        {(doc.pinProtected || doc.folderPinProtected) && (
                          unlocked ? (
                            <Unlock size={12} className="text-emerald-600 shrink-0" />
                          ) : (
                            <Lock size={12} className="text-amber-500 shrink-0" />
                          )
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 hidden sm:table-cell text-xs" style={{ color: 'var(--text-muted)' }}>
                      {formatShortDate(doc.updatedAt)}
                    </td>
                    <td className="py-2.5 px-3 hidden md:table-cell text-xs" style={{ color: 'var(--text-muted)' }}>
                      {formatTypeLabel(doc.extension)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-xs" style={{ color: 'var(--text-muted)' }}>
                      {formatBytes(doc.sizeBytes)}
                    </td>
                    <td className="py-2.5 pr-4 text-right relative">
                      <button
                        type="button"
                        aria-label={`Actions for ${doc.title}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          setMenuState((prev) => (prev?.docId === doc.id ? null : { docId: doc.id }))
                        }}
                        className="p-1 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                      >
                        <MoreHorizontal size={14} />
                      </button>
                      {renderContextMenu(doc)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination Load More */}
      {hasMore && (
        <div className="py-4 flex justify-center border-t border-black/[0.05] dark:border-white/[0.06]">
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="px-4 py-1.5 rounded-xl text-xs font-medium bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.12] transition-colors disabled:opacity-50"
          >
            {loadingMore ? 'Loading more...' : 'Load More Documents'}
          </button>
        </div>
      )}

      {/* macOS Finder-style Status Bar */}
      <footer className="px-4 py-2 border-t border-black/[0.06] dark:border-white/[0.08] bg-black/[0.015] dark:bg-white/[0.02] flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
        <span>
          {visibleFolders.length} {visibleFolders.length === 1 ? 'folder' : 'folders'} · {documents.length}{' '}
          {documents.length === 1 ? 'document' : 'documents'}
        </span>
        <span>
          {formatBytes(Math.max(0, (usage?.quotaBytes ?? 250 * 1024 * 1024) - (usage?.usedBytes ?? 0)))} available · AES-256-GCM Encrypted
        </span>
      </footer>
    </div>
  )
}
