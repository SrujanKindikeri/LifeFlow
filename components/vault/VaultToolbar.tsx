'use client'

import { useState } from 'react'
import {
  FolderPlus, Upload, Search, LayoutGrid, List, ArrowUpDown, RefreshCw,
  MoreHorizontal, Menu, ChevronRight, Lock, ShieldCheck, CheckSquare, X,
} from 'lucide-react'
import type {
  VaultFolderItem,
  VaultSortBy,
  VaultSortOrder,
  VaultViewMode,
} from './types'

interface VaultToolbarProps {
  breadcrumbs: Array<{ id: string | null; label: string }>
  onNavigateCrumb: (folderId: string | null) => void
  search: string
  onSearchChange: (val: string) => void
  viewMode: VaultViewMode
  onViewModeChange: (mode: VaultViewMode) => void
  sortBy: VaultSortBy
  sortOrder: VaultSortOrder
  onSortChange: (by: VaultSortBy, order: VaultSortOrder) => void
  refreshing: boolean
  onRefresh: () => void
  onNewFolder: () => void
  onOpenUpload: () => void
  onOpenMobileSidebar: () => void
  onOpenSecurity: () => void
  onLockAll: () => void
  unlockedTicketCount: number
  selectionMode: boolean
  onToggleSelectionMode: () => void
  selectedCount: number
  isTrashView: boolean
  folders: VaultFolderItem[]
}

export function VaultToolbar({
  breadcrumbs,
  onNavigateCrumb,
  search,
  onSearchChange,
  viewMode,
  onViewModeChange,
  sortBy,
  sortOrder,
  onSortChange,
  refreshing,
  onRefresh,
  onNewFolder,
  onOpenUpload,
  onOpenMobileSidebar,
  onOpenSecurity,
  onLockAll,
  unlockedTicketCount,
  selectionMode,
  onToggleSelectionMode,
  isTrashView,
}: VaultToolbarProps) {
  const [sortOpen, setSortOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)

  const sortOptions: Array<{ value: VaultSortBy; label: string }> = [
    { value: 'name', label: 'Name' },
    { value: 'date', label: 'Date Modified' },
    { value: 'type', label: 'Kind' },
    { value: 'size', label: 'Size' },
  ]

  return (
    <header className="border-b border-black/[0.05] dark:border-white/[0.07] bg-transparent px-3 sm:px-5 py-2.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Left: Sidebar trigger + Breadcrumbs */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="lg:hidden p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            aria-label="Open Vault sidebar"
          >
            <Menu size={17} />
          </button>

          <nav aria-label="Breadcrumb" className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1
              return (
                <div key={`${crumb.id ?? 'root'}-${idx}`} className="flex items-center gap-1 min-w-0">
                  {idx > 0 && <ChevronRight size={13} className="shrink-0 opacity-45" />}
                  <button
                    type="button"
                    onClick={() => onNavigateCrumb(crumb.id)}
                    className={`px-1.5 py-0.5 rounded-md text-[13px] truncate max-w-[180px] transition-colors ${
                      isLast
                        ? 'font-semibold'
                        : 'hover:bg-black/[0.05] dark:hover:bg-white/[0.08] opacity-75 hover:opacity-100'
                    }`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {crumb.label}
                  </button>
                </div>
              )
            })}
          </nav>
        </div>

        {/* Right: Apple Files Compact Toolbar Actions */}
        <div className="flex items-center gap-1.5 flex-wrap">
          {!isTrashView && (
            <>
              <button
                type="button"
                onClick={onNewFolder}
                title="New Folder"
                aria-label="New Folder"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] transition-colors"
                style={{ color: 'var(--text-primary)' }}
              >
                <FolderPlus size={14} className="text-[#007AFF]" />
                <span className="hidden sm:inline">New Folder</span>
              </button>

              <button
                type="button"
                onClick={onOpenUpload}
                title="Upload Files"
                aria-label="Upload Files"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[#007AFF] hover:bg-[#0066D6] text-white transition-colors shadow-xs"
              >
                <Upload size={14} />
                <span className="hidden sm:inline">Upload</span>
              </button>
            </>
          )}

          {/* Grid / List segmented control */}
          <div
            role="group"
            aria-label="View mode"
            className="inline-flex items-center rounded-lg p-0.5 bg-black/[0.05] dark:bg-white/[0.08]"
          >
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-md transition-all ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-zinc-800 shadow-xs text-[#007AFF]'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-md transition-all ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-zinc-800 shadow-xs text-[#007AFF]'
                  : 'opacity-65 hover:opacity-100'
              }`}
            >
              <List size={14} />
            </button>
          </div>

          {/* Sort dropdown */}
          <div className="relative">
            <button
              type="button"
              aria-label="Sort files"
              onClick={() => {
                setSortOpen((v) => !v)
                setMoreOpen(false)
              }}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] transition-colors"
              style={{ color: 'var(--text-primary)' }}
            >
              <ArrowUpDown size={13} />
              <span className="hidden md:inline">Sort</span>
            </button>

            {sortOpen && (
              <div className="absolute right-0 top-9 z-40 w-44 rounded-xl border border-black/10 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-xl py-1.5 text-xs">
                {sortOptions.map((opt) => {
                  const active = sortBy === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        const nextOrder =
                          active && sortOrder === 'asc'
                            ? 'desc'
                            : active && sortOrder === 'desc'
                              ? 'asc'
                              : opt.value === 'name' || opt.value === 'type'
                                ? 'asc'
                                : 'desc'
                        onSortChange(opt.value, nextOrder)
                        setSortOpen(false)
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      <span className={active ? 'font-semibold text-[#007AFF]' : ''}>{opt.label}</span>
                      {active && (
                        <span className="text-[10px] opacity-70 uppercase">{sortOrder}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Refresh */}
          <button
            type="button"
            aria-label="Refresh Vault"
            title="Refresh"
            onClick={onRefresh}
            className="p-1.5 rounded-lg bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] transition-colors"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin text-[#007AFF]' : ''} />
          </button>

          {/* More actions */}
          <div className="relative">
            <button
              type="button"
              aria-label="More Vault actions"
              onClick={() => {
                setMoreOpen((v) => !v)
                setSortOpen(false)
              }}
              className="p-1.5 rounded-lg bg-black/[0.04] hover:bg-black/[0.08] dark:bg-white/[0.07] dark:hover:bg-white/[0.12] transition-colors"
            >
              <MoreHorizontal size={14} />
            </button>

            {moreOpen && (
              <div className="absolute right-0 top-9 z-40 w-52 rounded-xl border border-black/10 dark:border-white/10 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-xl shadow-xl py-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    onToggleSelectionMode()
                    setMoreOpen(false)
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <CheckSquare size={13} />
                  {selectionMode ? 'Done Selecting' : 'Select Multiple'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenSecurity()
                    setMoreOpen(false)
                  }}
                  className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <ShieldCheck size={13} className="text-emerald-600" />
                  Security &amp; Audit Activity
                </button>
                {unlockedTicketCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onLockAll()
                      setMoreOpen(false)
                    }}
                    className="w-full px-3 py-2 text-left flex items-center gap-2 text-amber-600 hover:bg-amber-500/10"
                  >
                    <Lock size={13} />
                    Lock All Unlocked Items
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Compact Search Bar */}
      <div className="relative">
        <Search
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-50"
        />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search titles, filenames, tags, or descriptions..."
          aria-label="Search Document Vault"
          className="w-full pl-8 pr-8 py-1.5 rounded-lg text-[13px] bg-black/[0.04] dark:bg-white/[0.06] border border-transparent focus:border-[#007AFF]/50 focus:bg-white dark:focus:bg-zinc-900 outline-none transition-all"
          style={{ color: 'var(--text-primary)' }}
        />
        {search && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onSearchChange('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 opacity-50 hover:opacity-100"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </header>
  )
}
