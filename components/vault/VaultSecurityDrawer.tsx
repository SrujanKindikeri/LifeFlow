'use client'

import { ShieldCheck, Lock, Clock, KeyRound, Activity, X, EyeOff } from 'lucide-react'
import { formatBytes, type VaultLogItem, type VaultUsageInfo } from './types'

interface VaultSecurityDrawerProps {
  open: boolean
  onClose: () => void
  usage: VaultUsageInfo | null
  unlockedTicketCount: number
  recentLogs: VaultLogItem[]
  onChangeAutoLock: (minutes: number) => void
  onLockAll: () => void
}

export function VaultSecurityDrawer({
  open,
  onClose,
  usage,
  unlockedTicketCount,
  recentLogs,
  onChangeAutoLock,
  onLockAll,
}: VaultSecurityDrawerProps) {
  if (!open) return null

  const autoLockMinutes = usage?.autoLockMinutes ?? 5
  const protectedTotal = (usage?.protectedCount ?? 0) + (usage?.protectedFolderCount ?? 0)

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Vault Security and Audit Activity"
    >
      <aside
        className="w-full max-w-md h-full bg-white/95 dark:bg-zinc-900/95 backdrop-blur-2xl border-l border-black/10 dark:border-white/10 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-black/[0.07] dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/12 flex items-center justify-center">
              <ShieldCheck size={17} className="text-emerald-600 dark:text-emerald-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Vault Security &amp; Audit
              </h2>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                AES-256-GCM · Private by default
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security drawer"
            className="p-1.5 rounded-lg hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Status Summary */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl p-3 border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] space-y-1">
              <div className="flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <Lock size={12} />
                <span>Lock Status</span>
              </div>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {unlockedTicketCount > 0 ? `${unlockedTicketCount} Unlocked` : 'All Locked'}
              </p>
              {unlockedTicketCount > 0 && (
                <button
                  type="button"
                  onClick={onLockAll}
                  className="text-[11px] font-medium text-amber-600 hover:underline"
                >
                  Lock all now
                </button>
              )}
            </div>

            <div className="rounded-xl p-3 border border-black/[0.06] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] space-y-1">
              <div className="flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                <KeyRound size={12} />
                <span>PIN-Protected</span>
              </div>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {protectedTotal} {protectedTotal === 1 ? 'item' : 'items'}
              </p>
              <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {usage?.protectedCount ?? 0} files · {usage?.protectedFolderCount ?? 0} folders
              </p>
            </div>
          </div>

          {/* Auto-Lock Configuration */}
          <div className="rounded-xl p-3.5 border border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
                <Clock size={13} className="text-[#007AFF]" />
                Auto-Lock Duration
              </span>
              <span className="font-medium text-[#007AFF]">{autoLockMinutes} min</span>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              In-memory PIN unlock tickets automatically clear after inactivity.
            </p>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 5, 15, 30, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChangeAutoLock(m)}
                  className={`py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                    autoLockMinutes === m
                      ? 'bg-[#007AFF] text-white border-[#007AFF]'
                      : 'border-black/[0.08] dark:border-white/[0.1] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>

          {/* AI Privacy Guarantee */}
          <div className="rounded-xl p-3.5 border border-emerald-500/20 bg-emerald-500/[0.06] space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
              <EyeOff size={13} />
              <span>AI Privacy Protection</span>
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Your Document Vault is private by default. LifeFlow AI cannot read, summarize, or search your documents unless you explicitly approve a contextual request for that specific document and operation.
            </p>
          </div>

          {/* Audit Activity */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
              <Activity size={13} className="text-[#007AFF]" />
              <span>Recent Security Activity</span>
            </div>

            {recentLogs.length === 0 ? (
              <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                No audit activity recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06] rounded-xl border border-black/[0.06] dark:border-white/[0.08] overflow-hidden">
                {recentLogs.map((log) => (
                  <div key={log._id} className="px-3 py-2.5 flex items-center justify-between gap-2 bg-white/60 dark:bg-zinc-900/40">
                    <div className="min-w-0">
                      <p className="font-medium capitalize truncate" style={{ color: 'var(--text-primary)' }}>
                        {log.action.replace(/_/g, ' ')}
                      </p>
                      <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {log.platform.toUpperCase()}
                        {log.sizeBytes ? ` · ${formatBytes(log.sizeBytes)}` : ''}
                        {log.reason ? ` · ${log.reason}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-medium ${
                          log.outcome === 'success'
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                            : 'bg-rose-500/12 text-rose-600'
                        }`}
                      >
                        {log.outcome}
                      </span>
                      <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {new Date(log.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  )
}
