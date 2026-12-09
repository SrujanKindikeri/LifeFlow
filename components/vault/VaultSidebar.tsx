'use client'

import { useMemo, useState } from 'react'
import {
  Files, Clock, Star, Trash2, Folder, FolderLock, ChevronRight, ChevronDown,
  ShieldCheck, Lock, HardDrive, GraduationCap, MoreHorizontal, Pencil, X,
} from 'lucide-react'
import {
  formatBytes,
  type VaultFolderItem,
  type VaultSidebarSection,
  type VaultUsageInfo,
} from './types'

interface VaultSidebarProps {
  section: VaultSidebarSection
  selectedFolderId: string | null
  folders: VaultFolderItem[]
  usage: VaultUsageInfo | null
  unlockedTicketCount: number
  onSelectSection: (section: VaultSidebarSection, folderId?: string | null) => void
  onOpenSecurity: () => void
  onLockAll: () => void
  onRenameFolder: (folder: VaultFolderItem) => void
  onDeleteFolder: (folder: VaultFolderItem) => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

export function VaultSidebar({
  section,
  selectedFolderId,
  folders,
  usage,
  unlockedTicketCount,
  onSelectSection,
  onOpenSecurity,
  onLockAll,
  onRenameFolder,
  onDeleteFolder,
  mobileOpen,
  onCloseMobile,
}: VaultSidebarProps) {
  const [foldersExpanded, setFoldersExpanded] = useState(true)
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [folderMenuId, setFolderMenuId] = useState<string | null>(null)

  const childrenMap = useMemo(() => {
    const map = new Map<string | null, VaultFolderItem[]>()
    for (const f of folders) {
      const key = f.parentId ?? null
      const arr = map.get(key) ?? []
      arr.push(f)
      map.set(key, arr)
    }
    return map
  }, [folders])

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const protectedTotal = (usage?.protectedCount ?? 0) + (usage?.protectedFolderCount ?? 0)
  const usedBytes = usage?.usedBytes ?? 0
  const quotaBytes = usage?.quotaBytes ?? 250 * 1024 * 1024
  const utilizationPct = usage?.utilizationPct ?? 0

  const renderFolderTree = (parentId: string | null, depth = 0): React.ReactNode => {
    const items = childrenMap.get(parentId) ?? []
    if (items.length === 0) return null

    return items.map((folder) => {
      const subItems = childrenMap.get(folder.id) ?? []
      const hasChildren = subItems.length > 0
      const isExpanded = Boolean(expandedIds[folder.id])
      const isSelected = section === 'folder' && selectedFolderId === folder.id
      const isAcademicInbox = folder.name === 'Academic Document Inbox'

      return (
        <div key={folder.id} className="select-none">
          <div
            className={`group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors cursor-pointer ${
              isSelected
                ? 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF] font-medium'
                : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
            }`}
            style={{
              paddingLeft: `${8 + depth * 14}px`,
              color: isSelected ? undefined : 'var(--text-primary)',
            }}
            onClick={() => {
              onSelectSection('folder', folder.id)
              onCloseMobile()
            }}
          >
            <button
              type="button"
              aria-label={hasChildren ? (isExpanded ? 'Collapse folder' : 'Expand folder') : undefined}
              onClick={(e) => {
                e.stopPropagation()
                if (hasChildren) toggleExpand(folder.id)
              }}
              className={`w-4 h-4 flex items-center justify-center rounded transition-opacity ${
                hasChildren ? 'opacity-70 hover:opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>

            {isAcademicInbox ? (
              <GraduationCap size={15} className="shrink-0 text-[#007AFF]" />
            ) : folder.pinProtected ? (
              <FolderLock size={15} className="shrink-0" style={{ color: folder.color || '#007AFF' }} />
            ) : (
              <Folder size={15} className="shrink-0" style={{ color: folder.color || '#007AFF' }} />
            )}

            <span className="truncate flex-1">{folder.name}</span>

            {folder.pinProtected && (
              <Lock size={11} className="shrink-0 opacity-60" aria-label="PIN protected folder" />
            )}

            <div className="relative">
              <button
                type="button"
                aria-label={`Folder actions for ${folder.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setFolderMenuId((prev) => (prev === folder.id ? null : folder.id))
                }}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10"
              >
                <MoreHorizontal size={13} />
              </button>
              {folderMenuId === folder.id && (
                <div
                  className="absolute right-0 top-6 z-30 w-36 rounded-xl border border-black/10 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-lg py-1 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFolderMenuId(null)
                      onRenameFolder(folder)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Pencil size={12} />
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFolderMenuId(null)
                      onDeleteFolder(folder)
                    }}
                    className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-rose-600 hover:bg-rose-500/10"
                  >
                    <Trash2 size={12} />
                    Delete Folder
                  </button>
                </div>
              )}
            </div>
          </div>
          {hasChildren && isExpanded && renderFolderTree(folder.id, depth + 1)}
        </div>
      )
    })
  }

  const navItems: Array<{
    key: VaultSidebarSection
    label: string
    icon: React.ReactNode
    badge?: number
  }> = [
    { key: 'all', label: 'All Documents', icon: <Files size={15} className="text-[#007AFF]" /> },
    { key: 'recents', label: 'Recents', icon: <Clock size={15} className="text-sky-500" /> },
    { key: 'favorites', label: 'Favorites', icon: <Star size={15} className="text-amber-500" /> },
    {
      key: 'trash',
      label: 'Recently Deleted',
      icon: <Trash2 size={15} className="text-rose-500" />,
      badge: usage?.deletedCount && usage.deletedCount > 0 ? usage.deletedCount : undefined,
    },
  ]

  const sidebarBody = (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-black/[0.06] dark:border-white/[0.08]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#007AFF]/12 flex items-center justify-center">
            <ShieldCheck size={16} className="text-[#007AFF]" />
          </div>
          <div>
            <p className="text-[13px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Document Vault
            </p>
            <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              AES-256-GCM Private
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Close sidebar"
        >
          <X size={16} />
        </button>
      </div>

      {/* Scrollable Navigation */}
      <nav aria-label="Vault sections" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        <div className="space-y-0.5">
          <p className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Locations
          </p>
          {navItems.map((item) => {
            const active = section === item.key
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  onSelectSection(item.key, null)
                  onCloseMobile()
                }}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                  active
                    ? 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#409CFF] font-medium'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
                style={{ color: active ? undefined : 'var(--text-primary)' }}
              >
                <span className="flex items-center gap-2.5 truncate">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.1]">
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* My Folders */}
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setFoldersExpanded((v) => !v)}
            className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <span>My Folders</span>
            {foldersExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>

          {foldersExpanded && (
            <div className="space-y-0.5">
              {folders.length === 0 ? (
                <p className="px-2.5 py-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  No folders yet
                </p>
              ) : (
                renderFolderTree(null, 0)
              )}
            </div>
          )}
        </div>
      </nav>

      {/* Bottom Storage & Security Summary */}
      <div className="p-3 border-t border-black/[0.06] dark:border-white/[0.08] space-y-2.5 bg-black/[0.015] dark:bg-white/[0.02]">
        {/* Storage */}
        <div className="rounded-xl p-2.5 bg-white/70 dark:bg-zinc-800/60 border border-black/[0.05] dark:border-white/[0.06] space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-primary)' }}>
              <HardDrive size={12} className="text-[#007AFF]" />
              Storage
            </span>
            <span style={{ color: 'var(--text-muted)' }}>{utilizationPct}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-black/[0.08] dark:bg-white/[0.1] overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(utilizationPct, usedBytes > 0 ? 3 : 0)}%`,
                backgroundColor: utilizationPct > 85 ? '#EF4444' : '#007AFF',
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{formatBytes(usedBytes)} of {formatBytes(quotaBytes)}</span>
            <span>{usage?.documentCount ?? 0} files</span>
          </div>
        </div>

        {/* Security */}
        <div className="rounded-xl p-2.5 bg-white/70 dark:bg-zinc-800/60 border border-black/[0.05] dark:border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-primary)' }}>
              <Lock size={12} className="text-emerald-600 dark:text-emerald-400" />
              Security
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              {unlockedTicketCount > 0 ? `${unlockedTicketCount} Unlocked` : 'Locked'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>Auto-lock: {usage?.autoLockMinutes ?? 5}m</span>
            <span>{protectedTotal} PIN-protected</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSecurity}
              className="flex-1 text-[11px] font-medium py-1 px-2 rounded-lg bg-black/[0.05] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.14] transition-colors"
              style={{ color: 'var(--text-primary)' }}
            >
              Security &amp; Audit
            </button>
            {unlockedTicketCount > 0 && (
              <button
                type="button"
                onClick={onLockAll}
                className="text-[11px] font-medium py-1 px-2 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 transition-colors"
              >
                Lock
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:flex lg:w-72 lg:shrink-0 flex-col rounded-2xl bg-white/50 dark:bg-zinc-900/50 backdrop-blur-xl overflow-hidden">
        {sidebarBody}
      </aside>

      {/* Mobile / Tablet drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/35 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-white/95 dark:bg-zinc-900/95 backdrop-blur-2xl border-r border-black/10 dark:border-white/10 shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  )
}
