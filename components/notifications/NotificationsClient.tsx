'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, CheckCheck, Trash2, X, Bell, Flame, ListChecks, DollarSign, Clock, ShieldAlert } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { EmptyState, SkeletonList } from '@/components/ui/Loading'
import { useToast } from '@/components/ui/Toast'
import { resolveNotificationWebPath } from '@/lib/notifications/deep-link'
import { cn, formatRelativeTime } from '@/lib/utils'
import type { Notification } from '@/types'

type TabFilter = 'all' | 'unread' | 'task' | 'habit' | 'expense' | 'reminder' | 'security'

const TYPE_ICONS: Record<string, React.ReactNode> = {
  habit:    <Flame       size={14} className="text-orange-500" />,
  task:     <ListChecks  size={14} className="text-indigo-500" />,
  expense:  <DollarSign  size={14} className="text-emerald-500" />,
  reminder: <Clock       size={14} className="text-sky-500" />,
  security: <ShieldAlert size={14} className="text-red-500" />,
  general:  <Bell        size={14} className="text-gray-400" />,
}

const TYPE_DOT: Record<string, string> = {
  habit:    'bg-orange-500',
  task:     'bg-indigo-500',
  expense:  'bg-emerald-500',
  reminder: 'bg-sky-500',
  security: 'bg-red-500',
  general:  'bg-gray-400',
}

function emitNotificationsUpdated() {
  invalidateNotificationsCache()
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('lifeflow:notifications-updated'))
  }
}

const PAGE_SIZE = 25
const CACHE_TTL_MS = 30_000

interface NotificationsCacheEntry {
  notifications: Notification[]
  unreadCount: number
  hasMore: boolean
  fetchedAt: number
}

let notificationsCache: NotificationsCacheEntry | null = null
let inFlightInitialFetch: Promise<NotificationsCacheEntry> | null = null

export function invalidateNotificationsCache() {
  notificationsCache = null
}

async function fetchInitialNotificationsPage(force = false): Promise<NotificationsCacheEntry> {
  if (!force && notificationsCache && Date.now() - notificationsCache.fetchedAt < CACHE_TTL_MS) {
    return notificationsCache
  }
  if (!force && inFlightInitialFetch) {
    return inFlightInitialFetch
  }
  const req = fetch(`/api/notifications?limit=${PAGE_SIZE}&offset=0`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`Failed to load notifications (${res.status})`)
      const data = (await res.json()) as {
        notifications?: Notification[]
        unreadCount?: number
        hasMore?: boolean
      }
      const entry: NotificationsCacheEntry = {
        notifications: data.notifications ?? [],
        unreadCount: data.unreadCount ?? 0,
        hasMore: Boolean(data.hasMore),
        fetchedAt: Date.now(),
      }
      notificationsCache = entry
      return entry
    })
    .finally(() => {
      inFlightInitialFetch = null
    })
  if (!force) {
    inFlightInitialFetch = req
  }
  return req
}

export function NotificationsClient() {
  const [notifications, setNotifications] = useState<Notification[]>(
    () => notificationsCache?.notifications ?? [],
  )
  const [unreadCount, setUnreadCount] = useState(
    () => notificationsCache?.unreadCount ?? 0,
  )
  const [hasMore, setHasMore] = useState(
    () => notificationsCache?.hasMore ?? false,
  )
  const [loading, setLoading] = useState(() => !notificationsCache)
  const [loadingMore, setLoadingMore] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [isOffline, setIsOffline] = useState(false)
  const [tab, setTab] = useState<TabFilter>('all')
  const [clearing, setClearing] = useState(false)
  const [selectedUpdateNotif, setSelectedUpdateNotif] = useState<Notification | null>(null)
  const { success, error: toastError } = useToast()

  const fetchNotifications = useCallback(async (force = false) => {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false
    setIsOffline(offline)
    setFetchError(null)
    if (!notificationsCache || force) {
      setLoading(true)
    }
    try {
      const entry = await fetchInitialNotificationsPage(force)
      setNotifications(entry.notifications)
      setUnreadCount(entry.unreadCount)
      setHasMore(entry.hasMore)
    } catch {
      const msg = offline
        ? 'You are offline. Reconnect to refresh notifications.'
        : 'Failed to load notifications.'
      setFetchError(msg)
      if (!notificationsCache) {
        toastError(msg)
      }
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void fetchNotifications(false)
    const onUpdated = () => {
      invalidateNotificationsCache()
      void fetchNotifications(true)
    }
    window.addEventListener('lifeflow:notifications-updated', onUpdated)
    return () => window.removeEventListener('lifeflow:notifications-updated', onUpdated)
  }, [fetchNotifications])

  async function loadMore() {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const res = await fetch(
        `/api/notifications?limit=${PAGE_SIZE}&offset=${notifications.length}`,
      )
      if (!res.ok) throw new Error()
      const data = (await res.json()) as {
        notifications?: Notification[]
        unreadCount?: number
        hasMore?: boolean
      }
      const nextBatch = data.notifications ?? []
      setNotifications((prev) => {
        const seen = new Set(prev.map((n) => n._id))
        return [...prev, ...nextBatch.filter((n) => !seen.has(n._id))]
      })
      if (typeof data.unreadCount === 'number') setUnreadCount(data.unreadCount)
      setHasMore(Boolean(data.hasMore))
    } catch {
      toastError('Failed to load more notifications')
    } finally {
      setLoadingMore(false)
    }
  }

  const filtered = notifications.filter((n) => {
    if (tab === 'unread')   return !n.read
    if (tab === 'task')     return n.type === 'task'
    if (tab === 'habit')    return n.type === 'habit'
    if (tab === 'expense')  return n.type === 'expense'
    if (tab === 'reminder') return n.type === 'reminder'
    if (tab === 'security') return n.type === 'security' || n.type === 'general'
    return true
  })

  async function markRead(id: string, currentRead: boolean) {
    setNotifications((p) => p.map((n) => n._id === id ? { ...n, read: !currentRead } : n))
    setUnreadCount((c) => Math.max(0, c + (currentRead ? 1 : -1)))
    try {
      const res = await fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, read: !currentRead }) })
      if (!res.ok) throw new Error()
      emitNotificationsUpdated()
    } catch {
      setNotifications((p) => p.map((n) => n._id === id ? { ...n, read: currentRead } : n))
      setUnreadCount((c) => Math.max(0, c + (currentRead ? -1 : 1)))
      toastError('Failed to update notification')
    }
  }

  async function markAllRead() {
    if (notifications.every((n) => n.read)) return
    setNotifications((p) => p.map((n) => ({ ...n, read: true })))
    setUnreadCount(0)
    try {
      const res = await fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'markAllRead' }) })
      if (!res.ok) throw new Error()
      emitNotificationsUpdated()
      success('All notifications marked as read')
    } catch { await fetchNotifications(); toastError('Failed to mark all read') }
  }

  async function deleteNotification(id: string) {
    const target = notifications.find((n) => n._id === id)
    setNotifications((p) => p.filter((n) => n._id !== id))
    if (target && !target.read) setUnreadCount((c) => Math.max(0, c - 1))
    try {
      const res = await fetch(`/api/notifications?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      emitNotificationsUpdated()
    } catch { await fetchNotifications(); toastError('Failed to delete notification') }
  }

  async function clearAll() {
    setClearing(true)
    try {
      const res = await fetch('/api/notifications?all=true', { method: 'DELETE' })
      if (!res.ok) throw new Error()
      setNotifications([]); setUnreadCount(0)
      emitNotificationsUpdated()
      success('All notifications cleared')
    } catch { toastError('Failed to clear notifications') }
    finally   { setClearing(false) }
  }

  const tabs: { key: TabFilter; label: string }[] = [
    { key: 'all',      label: 'All' },
    { key: 'unread',   label: unreadCount > 0 ? `Unread (${unreadCount})` : 'Unread' },
    { key: 'task',     label: 'Tasks' },
    { key: 'habit',    label: 'Habits' },
    { key: 'expense',  label: 'Money' },
    { key: 'reminder', label: 'Reminders' },
    { key: 'security', label: 'Security & General' },
  ]

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>Notifications</h1>
          <p className="text-[13px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {unreadCount > 0 ? `${unreadCount} unread` : 'You\'re all caught up'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unreadCount > 0 && (
            <GlassButton variant="secondary" size="sm" onClick={markAllRead}>
              <CheckCheck size={13} /><span className="hidden sm:inline">Mark all read</span>
            </GlassButton>
          )}
          {notifications.length > 0 && (
            <GlassButton variant="danger" size="sm" onClick={clearAll} loading={clearing}>
              <Trash2 size={13} /><span className="hidden sm:inline">Clear all</span>
            </GlassButton>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 p-1 glass rounded-xl w-fit max-w-full overflow-x-auto flex-wrap" style={{ boxShadow: 'inset 0 1px 0 var(--glass-catchlight)' }}>
        {tabs.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              'px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all duration-150',
              tab === key
                ? 'glass-segment-active'
                : 'hover:bg-black/[0.04]'
            )}
            style={tab === key
              ? { color: 'var(--accent-text)' }
              : { color: 'var(--text-muted)' }
            }
          >
            {label}
          </button>
        ))}
      </div>

      {/* Error / Offline Banner */}
      {fetchError && (
        <div
          role="alert"
          className="rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-3 border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
        >
          <span>{isOffline ? 'Offline: ' : ''}{fetchError}</span>
          <GlassButton variant="secondary" size="sm" onClick={() => void fetchNotifications(true)}>
            Retry
          </GlassButton>
        </div>
      )}

      {/* List */}
      {loading ? (
        <SkeletonList lines={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="🔔"
          title={tab === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          description={tab === 'all' ? 'Notifications from your tasks, habits, and expenses will appear here.' : undefined}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <motion.div layout className="flex flex-col gap-1.5">
            <AnimatePresence mode="popLayout">
              {filtered.map((notif) => (
                <NotificationItem
                  key={notif._id}
                  notification={notif}
                  onMarkRead={markRead}
                  onDelete={deleteNotification}
                  onOpenUpdate={(n) => {
                    if (typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')) {
                      window.dispatchEvent(
                        new CustomEvent('lifeflow:open-app-update', {
                          detail: {
                            platform: (n as Notification & { metadata?: Record<string, unknown> }).metadata?.platform,
                            version: (n as Notification & { metadata?: Record<string, unknown> }).metadata?.version,
                          },
                        }),
                      )
                      return
                    }
                    setSelectedUpdateNotif(n)
                  }}
                />
              ))}
            </AnimatePresence>
          </motion.div>
          {hasMore && (
            <div className="flex justify-center pt-1">
              <GlassButton variant="secondary" size="sm" onClick={() => void loadMore()} loading={loadingMore}>
                Load older notifications
              </GlassButton>
            </div>
          )}
        </div>
      )}

      {selectedUpdateNotif && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="App update details"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl glass-elevated p-5 space-y-3 border border-indigo-500/20">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  {selectedUpdateNotif.title}
                </h2>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  {selectedUpdateNotif.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUpdateNotif(null)}
                aria-label="Close update details"
                className="p-1 rounded-lg hover:bg-black/5"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setSelectedUpdateNotif(null)}>
                Close
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                onClick={() => {
                  window.open('https://github.com/SrujanKindikeri/LifeFlow/releases/latest', '_blank', 'noopener,noreferrer')
                  setSelectedUpdateNotif(null)
                }}
              >
                View Release
              </GlassButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function isUpdateNotificationItem(notification: Notification): boolean {
  const ext = notification as Notification & {
    category?: string
    deepLink?: string
    metadata?: Record<string, unknown>
  }
  return (
    ext.category === 'app_update' ||
    ext.metadata?.action === 'app_update' ||
    Boolean(ext.deepLink?.includes('action=app_update')) ||
    ext.deepLink === '/app/settings/desktop'
  )
}

/* ── Notification Item ─────────────────────────────────────────────────────── */
function NotificationItem({ notification: n, onMarkRead, onDelete, onOpenUpdate }: {
  notification: Notification
  onMarkRead: (id: string, current: boolean) => void
  onDelete:   (id: string) => void
  onOpenUpdate: (n: Notification) => void
}) {
  const router = useRouter()
  const ext = n as Notification & {
    relatedEntityId?: string
    deepLink?: string
    target?: { module: string; entityType?: string; entityId?: string; action?: string }
  }
  const targetPath = resolveNotificationWebPath({
    notificationId: n._id,
    type: n.type,
    deepLink: ext.deepLink,
    relatedEntityId: ext.relatedEntityId,
    target: ext.target as never,
  })

  function handleOpen() {
    if (!n.read) {
      onMarkRead(n._id, false)
    }
    if (isUpdateNotificationItem(n)) {
      const meta = (n as Notification & { metadata?: Record<string, unknown> }).metadata
      const platform = meta?.platform === 'android' ? 'android' : 'windows'
      const version = typeof meta?.version === 'string' ? meta.version : ''
      if (version) {
        const deviceId =
          typeof window !== 'undefined'
            ? window.localStorage.getItem('lifeflow:desktop:deviceId') || `web-${platform}`
            : `web-${platform}`
        void fetch('/api/app-updates/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform,
            deviceId,
            action: 'notification_opened',
            version,
          }),
        }).catch(() => undefined)
      }
      router.push(targetPath.startsWith('/app/updates') ? targetPath : `/app/updates?platform=${platform}`)
      return
    }
    router.push(targetPath)
  }

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -24, height: 0, marginBottom: 0 }}
      transition={{ duration: 0.2 }}
      onClick={handleOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleOpen() } }}
      className={cn(
        'group rounded-xl flex items-start gap-3.5 px-4 py-3.5 cursor-pointer',
        'transition-all duration-200',
        !n.read
          ? 'glass-elevated border-l-[3px] border-indigo-500 hover:shadow-[var(--glass-hover-shadow)]'
          : 'glass hover:bg-black/[0.02]',
      )}
    >
      {/* Icon */}
      <div className={cn(
        'w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5',
        !n.read ? 'bg-indigo-500/10 ring-1 ring-indigo-500/20' : 'glass-subtle'
      )}
      >
        {TYPE_ICONS[n.type] ?? <Bell size={14} style={{ color: 'var(--text-muted)' }} />}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[13px] font-semibold leading-snug"
            style={{ color: n.read ? 'var(--text-muted)' : 'var(--text-primary)' }}
          >
            {n.title}
          </p>
          {!n.read && (
            <span className={cn('w-2 h-2 rounded-full flex-shrink-0 mt-1', TYPE_DOT[n.type] ?? 'bg-indigo-500')} />
          )}
        </div>
        <p className="text-[12px] mt-0.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{n.message}</p>
        <p className="text-[10px] mt-1.5" style={{ color: 'var(--text-faint)' }}>{formatRelativeTime(n.createdAt)}</p>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity flex-shrink-0 touch-visible">
        <button
          onClick={(e) => { e.stopPropagation(); onMarkRead(n._id, n.read) }}
          title={n.read ? 'Mark unread' : 'Mark read'}
          aria-label={n.read ? 'Mark as unread' : 'Mark as read'}
          className="p-1.5 rounded-lg nav-hover hover:text-indigo-500 transition-colors"
          style={{ color: 'var(--text-faint)' }}
        >
          <Check size={13} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(n._id) }}
          title="Delete"
          aria-label="Delete notification"
          className="p-1.5 rounded-lg nav-hover-danger hover:text-red-500 transition-colors"
          style={{ color: 'var(--text-faint)' }}
        >
          <X size={13} />
        </button>
      </div>
    </motion.div>
  )
}
