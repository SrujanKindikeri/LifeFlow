'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  Film, Tv, Users, CheckCircle2, AlertTriangle, HeadphonesIcon,
  Search, RefreshCw, Plus, Eye, Trash2, XCircle, Star, ShieldAlert,
} from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'
import {
  AdminCard, StatCard, SectionHeader, EmptyState, ErrorState,
  LoadingSpinner, Pagination,
} from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'
import type { AdminRole } from '@/models/AdminUser'
import { CinemaAdminTab } from './CinemaAdminTab'

type TabId = 'overview' | 'content' | 'rooms' | 'chat' | 'cinema'

interface EntertainmentOverview {
  metrics: {
    totalEntertainmentUsers: number
    activeUsers: number
    totalContentItems: number
    activeWatchRooms: number
    totalWatchRooms: number
    activeListeningRooms: number
    completedWatchSessions: number
    openReports: number
    pendingTickets: number
  }
  recentReports: Array<{
    _id: string
    subject: string
    category: string
    priority: string
    status: string
    userName: string
    lifeFlowId: string
    targetType: string | null
    targetLabel: string | null
    createdAt: string
  }>
  recentRooms?: Array<{
    _id: string
    roomCode: string
    name: string
    movieTitle: string
    privacy: string
    isActive: boolean
    participantCount: number
    createdAt: string
  }>
  recentModeration?: Array<{
    _id: string
    actionType: string
    userName: string
    lifeFlowId: string
    reason: string
    actorName: string
    createdAt: string
  }>
  activityTrend?: Array<{
    date: string
    rooms: number
  }>
}

interface ContentItem {
  _id: string
  movieId: string
  title: string
  tagline: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  director: string
  streamUrl: string
  featured: boolean
  enabled: boolean
  provider: string
  licenseRegion: string
  openReportCount: number
}

interface WatchRoomItem {
  _id: string
  roomCode: string
  name: string
  hostId: string
  sourceType: string
  movieTitle: string
  privacy: string
  isActive: boolean
  participants: Array<{
    userId: string
    name: string
    publicId: string
    role: string
  }>
  openReportCount: number
  createdAt: string
}

interface ChatTicketItem {
  _id: string
  subject: string
  category: string
  status: string
  priority: string
  targetType: string | null
  targetId: string | null
  targetLabel: string | null
  userName: string
  lifeFlowId: string
  createdAt: string
}

interface ChatMessageItem {
  _id: string
  roomId: string
  senderId: string
  senderName: string
  type: string
  content: string
  createdAt: string
}

interface ModerationHistoryItem {
  _id: string
  userId: string
  lifeFlowId: string
  userName: string
  actionType: string
  reason: string
  actorName: string
  createdAt: string
}

export function EntertainmentAdminClient({ adminRole: _adminRole }: { adminRole: AdminRole }) {
  const [tab, setTab] = useState<TabId>('overview')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [overview, setOverview] = useState<EntertainmentOverview | null>(null)

  // Content state
  const [content, setContent] = useState<ContentItem[]>([])
  const [contentSearch, setContentSearch] = useState('')
  const [showAddContent, setShowAddContent] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newGenres, setNewGenres] = useState('Drama')
  const [newStreamUrl, setNewStreamUrl] = useState('')
  const [newDirector, setNewDirector] = useState('')
  const [newFeatured, setNewFeatured] = useState(false)

  // Rooms state
  const [rooms, setRooms] = useState<WatchRoomItem[]>([])
  const [roomFilter, setRoomFilter] = useState<'all' | 'active' | 'completed'>('all')
  const [roomSearch, setRoomSearch] = useState('')
  const [roomPage, setRoomPage] = useState(1)
  const [roomPages, setRoomPages] = useState(1)
  const [selectedRoom, setSelectedRoom] = useState<WatchRoomItem | null>(null)

  // Chat moderation state
  const [chatTickets, setChatTickets] = useState<ChatTicketItem[]>([])
  const [modHistory, setModHistory] = useState<ModerationHistoryItem[]>([])
  const [inspectedMessages, setInspectedMessages] = useState<ChatMessageItem[]>([])
  const [inspectedRoomName, setInspectedRoomName] = useState<string | null>(null)
  const [activeTicketId, setActiveTicketId] = useState<string | null>(null)

  const fetchOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/entertainment/overview')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load entertainment overview')
      setOverview(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchContent = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (contentSearch.trim()) qs.set('q', contentSearch.trim())
      const res = await fetch(`/api/admin/entertainment/content?${qs}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load content')
      setContent(json?.items ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [contentSearch])

  const fetchRooms = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        status: roomFilter,
        page: String(roomPage),
        limit: '15',
      })
      if (roomSearch.trim()) qs.set('q', roomSearch.trim())
      const res = await fetch(`/api/admin/entertainment/rooms?${qs}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load watch rooms')
      setRooms(json?.rooms ?? [])
      setRoomPages(json?.pages ?? 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [roomFilter, roomPage, roomSearch])

  const fetchChatModeration = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/entertainment/chat')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load chat moderation')
      setChatTickets(json?.reportedTickets ?? [])
      setModHistory(json?.moderationHistory ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'overview') void fetchOverview()
    if (tab === 'content') void fetchContent()
    if (tab === 'rooms') void fetchRooms()
    if (tab === 'chat') void fetchChatModeration()
  }, [tab, fetchOverview, fetchContent, fetchRooms, fetchChatModeration])

  async function handleCreateContent(e: React.FormEvent) {
    e.preventDefault()
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/entertainment/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle,
          genres: newGenres.split(',').map((g) => g.trim()).filter(Boolean),
          streamUrl: newStreamUrl,
          director: newDirector || 'Unknown',
          featured: newFeatured,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to add listing')
      setShowAddContent(false)
      setNewTitle('')
      setNewStreamUrl('')
      setFeedback('Content listing created.')
      await fetchContent()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create listing')
    }
  }

  async function handleToggleContent(item: ContentItem, field: 'enabled' | 'featured') {
    try {
      const res = await fetch('/api/admin/entertainment/content', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item._id, [field]: !item[field] }),
      })
      if (!res.ok) {
        const json = await res.json()
        throw new Error(json?.error?.message ?? 'Update failed')
      }
      setFeedback(`Updated "${item.title}" (${field}).`)
      await fetchContent()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  async function handleCloseRoom(room: WatchRoomItem) {
    const reason = window.prompt(`Enter reason for closing room "${room.name}" (${room.roomCode}):`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/entertainment/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: room._id, action: 'close_room', reason: reason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to close room')
      setFeedback(`Room "${room.name}" closed.`)
      setSelectedRoom(null)
      await fetchRooms()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to close room')
    }
  }

  async function handleRemoveParticipant(room: WatchRoomItem, userId: string, name: string) {
    const reason = window.prompt(`Reason for removing ${name} from "${room.name}":`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/entertainment/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId: room._id,
          action: 'remove_participant',
          targetUserId: userId,
          reason: reason.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to remove participant')
      setFeedback(`Removed ${name} from "${room.name}".`)
      await fetchRooms()
      setSelectedRoom(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove participant')
    }
  }

  async function handleInspectTicketChat(ticket: ChatTicketItem) {
    setError(null)
    try {
      const res = await fetch(`/api/admin/entertainment/chat?ticketId=${encodeURIComponent(ticket._id)}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Unable to inspect chat')
      setInspectedRoomName(json?.room?.name ?? ticket.targetLabel ?? 'Reported Room')
      setInspectedMessages(json?.messages ?? [])
      setActiveTicketId(ticket._id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to inspect chat')
    }
  }

  async function handleRemoveMessage(messageId: string) {
    const reason = window.prompt('Reason for removing this message:')
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/entertainment/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'remove_message',
          messageId,
          reason: reason.trim(),
          ticketId: activeTicketId ?? undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to remove message')
      setFeedback('Message removed and logged.')
      setInspectedMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, content: '[Message removed by moderation]', type: 'system' } : m)),
      )
      await fetchChatModeration()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove message')
    }
  }

  async function handleModerateUser(userId: string, senderName: string, action: 'warn_user' | 'suspend_user') {
    const reason = window.prompt(`Reason for ${action === 'warn_user' ? 'warning' : '24h suspension'} for ${senderName}:`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/entertainment/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          userId,
          reason: reason.trim(),
          durationHours: 24,
          ticketId: activeTicketId ?? undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Moderation action failed')
      setFeedback(`${action === 'warn_user' ? 'Warning issued to' : 'Suspended'} ${senderName}.`)
      await fetchChatModeration()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Moderation action failed')
    }
  }

  const tabs: { id: TabId; label: string }[] = [
    { id: 'overview', label: 'Overview & Reports' },
    { id: 'content', label: 'Content Catalog' },
    { id: 'rooms', label: 'Watch Rooms' },
    { id: 'chat', label: 'Chat Moderation' },
    { id: 'cinema', label: 'Cinema Hub' },
  ]

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="px-3.5 py-2 rounded-xl text-[12.5px] font-semibold transition-all cursor-pointer"
              style={{
                background: tab === t.id ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                color: tab === t.id ? 'var(--accent-text)' : 'var(--text-secondary)',
                border: tab === t.id ? '1px solid rgba(37,99,235,0.25)' : '1px solid var(--border)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => {
            if (tab === 'overview') void fetchOverview()
            if (tab === 'content') void fetchContent()
            if (tab === 'rooms') void fetchRooms()
            if (tab === 'chat') void fetchChatModeration()
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium cursor-pointer"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error && (
        <div className="space-y-2">
          <ErrorState message={error} />
          <button
            onClick={() => {
              if (tab === 'overview') void fetchOverview()
              if (tab === 'content') void fetchContent()
              if (tab === 'rooms') void fetchRooms()
              if (tab === 'chat') void fetchChatModeration()
            }}
            className="px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer"
            style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
          >
            Retry
          </button>
        </div>
      )}
      {feedback && (
        <div
          className="rounded-xl px-4 py-2.5 text-[12.5px] font-medium"
          style={{ background: 'var(--success-dim)', color: 'var(--success-text)', border: '1px solid rgba(22,163,74,0.2)' }}
        >
          {feedback}
        </div>
      )}

      {loading && <LoadingSpinner />}

      {/* OVERVIEW */}
      {!loading && tab === 'overview' && overview && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
            <StatCard label="Entertainment Users" value={overview.metrics.totalEntertainmentUsers} icon={<Users size={16} />} />
            <StatCard label="Active Now" value={overview.metrics.activeUsers} color="success" icon={<Users size={16} />} />
            <StatCard label="Content Items" value={overview.metrics.totalContentItems ?? 0} icon={<Film size={16} />} />
            <StatCard label="Active Watch Rooms" value={overview.metrics.activeWatchRooms} color="info" icon={<Tv size={16} />} />
            <StatCard label="Completed Sessions" value={overview.metrics.completedWatchSessions} icon={<CheckCircle2 size={16} />} />
            <StatCard label="Open Reports" value={overview.metrics.openReports} color="warning" icon={<AlertTriangle size={16} />} />
            <StatCard label="Pending Tickets" value={overview.metrics.pendingTickets} color="danger" icon={<HeadphonesIcon size={16} />} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdminCard>
              <SectionHeader title="Watch Room Activity (Last 7 Days)" subtitle="Daily newly created watch rooms" />
              {!overview.activityTrend || overview.activityTrend.length === 0 ? (
                <EmptyState message="No watch room activity in the last 7 days." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.activityTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="rooms" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </AdminCard>

            <AdminCard>
              <SectionHeader title="Recently Created Watch Rooms" subtitle="Latest rooms opened across Entertainment" />
              {!overview.recentRooms || overview.recentRooms.length === 0 ? (
                <EmptyState message="No watch rooms created yet." />
              ) : (
                <div className="space-y-2">
                  {overview.recentRooms.map((r) => (
                    <div key={r._id} className="p-2.5 rounded-xl flex items-center justify-between text-[12px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                      <div className="min-w-0">
                        <p className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{r.name} ({r.roomCode})</p>
                        <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>{r.movieTitle} · {r.participantCount} participants</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10.5px] font-semibold" style={{ background: r.isActive ? 'var(--success-dim)' : 'var(--glass-subtle-bg)', color: r.isActive ? 'var(--success-text)' : 'var(--text-muted)' }}>
                        {r.isActive ? 'Active' : 'Ended'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </AdminCard>
          </div>

          {overview.recentModeration && overview.recentModeration.length > 0 && (
            <AdminCard>
              <SectionHeader title="Recent Moderation Activity" subtitle="Latest chat, room, and user moderation actions" />
              <div className="space-y-1.5">
                {overview.recentModeration.map((m) => (
                  <div key={m._id} className="flex items-center justify-between text-[12px] py-1.5" style={{ borderBottom: '1px solid var(--border)' }}>
                    <span><strong>{m.actionType}</strong> — {m.userName} ({m.lifeFlowId}): {m.reason}</span>
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{m.actorName} · {formatRelativeTime(m.createdAt)}</span>
                  </div>
                ))}
              </div>
            </AdminCard>
          )}

          <AdminCard>
            <SectionHeader title="Recent Entertainment Reports & Tickets" subtitle="Latest user-submitted reports across movies, watch rooms, and chat" />
            {overview.recentReports.length === 0 ? (
              <EmptyState message="No entertainment reports found." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                      <th className="py-2 pr-3 font-semibold">Subject</th>
                      <th className="py-2 pr-3 font-semibold">Category</th>
                      <th className="py-2 pr-3 font-semibold">Reporter</th>
                      <th className="py-2 pr-3 font-semibold">Target</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 font-semibold">Submitted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentReports.map((r) => (
                      <tr key={r._id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td className="py-2.5 pr-3 font-medium" style={{ color: 'var(--text-primary)' }}>{r.subject}</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{r.category}</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{r.userName} ({r.lifeFlowId})</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-muted)' }}>{r.targetLabel || r.targetType || '—'}</td>
                        <td className="py-2.5 pr-3 uppercase text-[11px] font-semibold">{r.status}</td>
                        <td className="py-2.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </div>
      )}

      {/* CONTENT CATALOG */}
      {!loading && tab === 'content' && (
        <AdminCard>
          <SectionHeader
            title="Entertainment Content Management"
            subtitle="Manage movie & video listings, categories, featured flags, and reported items"
            action={
              <button
                onClick={() => setShowAddContent((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer"
                style={{ background: 'var(--accent)', color: '#fff' }}
              >
                <Plus size={13} /> Add Listing
              </button>
            }
          />

          {showAddContent && (
            <form onSubmit={handleCreateContent} className="mb-5 p-4 rounded-xl space-y-3" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  required
                  placeholder="Title"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--bg-base)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
                <input
                  required
                  placeholder="Genres (comma-separated, e.g. Sci-Fi, Drama)"
                  value={newGenres}
                  onChange={(e) => setNewGenres(e.target.value)}
                  className="px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--bg-base)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
                <input
                  required
                  type="url"
                  placeholder="Licensed Stream URL (https://...)"
                  value={newStreamUrl}
                  onChange={(e) => setNewStreamUrl(e.target.value)}
                  className="px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--bg-base)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
                <input
                  placeholder="Director"
                  value={newDirector}
                  onChange={(e) => setNewDirector(e.target.value)}
                  className="px-3 py-2 rounded-xl text-[12.5px]"
                  style={{ background: 'var(--bg-base)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </div>
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  <input type="checkbox" checked={newFeatured} onChange={(e) => setNewFeatured(e.target.checked)} />
                  Mark as Featured
                </label>
                <button type="submit" className="px-4 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer" style={{ background: 'var(--accent)', color: '#fff' }}>
                  Save Listing
                </button>
              </div>
            </form>
          )}

          <div className="flex items-center gap-2 mb-4">
            <div className="relative flex-1 max-w-xs">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
              <input
                value={contentSearch}
                onChange={(e) => setContentSearch(e.target.value)}
                placeholder="Search title, ID, or director..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-[12.5px]"
                style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          {content.length === 0 ? (
            <EmptyState message="No managed entertainment listings yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3 font-semibold">Title</th>
                    <th className="py-2 pr-3 font-semibold">Genres</th>
                    <th className="py-2 pr-3 font-semibold">Provider / Region</th>
                    <th className="py-2 pr-3 font-semibold">Reports</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {content.map((item) => (
                    <tr key={item._id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{item.title}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{item.movieId} · {item.releaseYear}</p>
                      </td>
                      <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{item.genres.join(', ')}</td>
                      <td className="py-2.5 pr-3 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>{item.provider} ({item.licenseRegion})</td>
                      <td className="py-2.5 pr-3">
                        <span className="font-semibold" style={{ color: item.openReportCount > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                          {item.openReportCount}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                          style={{
                            background: item.enabled ? 'var(--success-dim)' : 'var(--danger-dim)',
                            color: item.enabled ? 'var(--success-text)' : 'var(--danger-text)',
                          }}
                        >
                          {item.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td className="py-2.5 flex items-center gap-2">
                        <button
                          onClick={() => void handleToggleContent(item, 'featured')}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                          style={{
                            background: item.featured ? 'var(--warning-dim)' : 'var(--glass-subtle-bg)',
                            color: item.featured ? 'var(--warning-text)' : 'var(--text-secondary)',
                          }}
                        >
                          <Star size={11} /> {item.featured ? 'Featured' : 'Feature'}
                        </button>
                        <button
                          onClick={() => void handleToggleContent(item, 'enabled')}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                        >
                          {item.enabled ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      )}

      {/* WATCH ROOMS */}
      {!loading && tab === 'rooms' && (
        <AdminCard>
          <SectionHeader title="Watch Room Management" subtitle="Inspect active and completed watch rooms, participants, and close reported rooms" />
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {(['all', 'active', 'completed'] as const).map((f) => (
              <button
                key={f}
                onClick={() => { setRoomFilter(f); setRoomPage(1) }}
                className="px-3 py-1.5 rounded-xl text-[12px] font-medium capitalize cursor-pointer"
                style={{
                  background: roomFilter === f ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                  color: roomFilter === f ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {f}
              </button>
            ))}
            <input
              value={roomSearch}
              onChange={(e) => { setRoomSearch(e.target.value); setRoomPage(1) }}
              placeholder="Search room name, code, movie..."
              className="px-3 py-1.5 rounded-xl text-[12.5px] flex-1 max-w-xs"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            />
          </div>

          {rooms.length === 0 ? (
            <EmptyState message="No watch rooms match your filter." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3 font-semibold">Room</th>
                    <th className="py-2 pr-3 font-semibold">Movie / Source</th>
                    <th className="py-2 pr-3 font-semibold">Participants</th>
                    <th className="py-2 pr-3 font-semibold">Reports</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms.map((room) => (
                    <tr key={room._id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{room.name}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{room.roomCode} · {room.privacy}</p>
                      </td>
                      <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{room.movieTitle}</td>
                      <td className="py-2.5 pr-3">{room.participants.length}</td>
                      <td className="py-2.5 pr-3">
                        <span style={{ color: room.openReportCount > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>
                          {room.openReportCount}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                          style={{
                            background: room.isActive ? 'var(--success-dim)' : 'var(--glass-subtle-bg)',
                            color: room.isActive ? 'var(--success-text)' : 'var(--text-muted)',
                          }}
                        >
                          {room.isActive ? 'Active' : 'Closed'}
                        </span>
                      </td>
                      <td className="py-2.5 flex items-center gap-2">
                        <button
                          onClick={() => setSelectedRoom(room)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
                        >
                          <Eye size={11} /> Inspect
                        </button>
                        {room.isActive && (
                          <button
                            onClick={() => void handleCloseRoom(room)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                            style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                          >
                            <XCircle size={11} /> Close
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {roomPages > 1 && (
            <div className="mt-4">
              <Pagination
                page={roomPage}
                hasMore={roomPage < roomPages}
                onPrev={() => setRoomPage((p) => Math.max(1, p - 1))}
                onNext={() => setRoomPage((p) => p + 1)}
                total={roomPages * 15}
                limit={15}
              />
            </div>
          )}

          {selectedRoom && (
            <div className="mt-4 p-4 rounded-xl" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[13.5px] font-bold" style={{ color: 'var(--text-primary)' }}>
                  Participants in {selectedRoom.name} ({selectedRoom.roomCode})
                </h3>
                <button onClick={() => setSelectedRoom(null)} className="text-[11.5px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                  Close panel
                </button>
              </div>
              <div className="space-y-2">
                {selectedRoom.participants.map((p) => (
                  <div key={p.userId} className="flex items-center justify-between text-[12.5px] py-1.5" style={{ borderBottom: '1px solid var(--border)' }}>
                    <span>{p.name} ({p.publicId || p.userId}) — <strong className="uppercase text-[10.5px]">{p.role}</strong></span>
                    <button
                      onClick={() => void handleRemoveParticipant(selectedRoom, p.userId, p.name)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                      style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                    >
                      Remove User
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </AdminCard>
      )}

      {/* CHAT MODERATION */}
      {!loading && tab === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AdminCard>
            <SectionHeader
              title="Reported Chat & Room Cases"
              subtitle="Chat inspection is strictly scoped to reported rooms and audit-logged"
            />
            {chatTickets.length === 0 ? (
              <EmptyState message="No reported chat cases pending." />
            ) : (
              <div className="space-y-2.5">
                {chatTickets.map((t) => (
                  <div key={t._id} className="p-3 rounded-xl flex items-center justify-between gap-3" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                    <div className="min-w-0">
                      <p className="text-[12.5px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>{t.subject}</p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {t.category} · {t.userName} ({t.lifeFlowId}) · {formatRelativeTime(t.createdAt)}
                      </p>
                    </div>
                    <button
                      onClick={() => void handleInspectTicketChat(t)}
                      className="px-3 py-1.5 rounded-lg text-[11.5px] font-semibold shrink-0 cursor-pointer"
                      style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                    >
                      Inspect Chat
                    </button>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          <AdminCard>
            <SectionHeader
              title={inspectedRoomName ? `Inspected Chat: ${inspectedRoomName}` : 'Message Inspection & Moderation'}
              subtitle="Select a reported case to inspect messages and apply moderation"
            />
            {inspectedMessages.length === 0 ? (
              <EmptyState message="Select a reported case on the left to inspect its room messages." />
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {inspectedMessages.map((m) => (
                  <div key={m._id} className="p-2.5 rounded-xl text-[12px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{m.senderName}</span>
                      <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(m.createdAt)}</span>
                    </div>
                    <p className="mb-2" style={{ color: 'var(--text-secondary)' }}>{m.content}</p>
                    {m.type !== 'system' && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          onClick={() => void handleRemoveMessage(m._id)}
                          className="px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer inline-flex items-center gap-1"
                          style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                        >
                          <Trash2 size={10} /> Remove
                        </button>
                        <button
                          onClick={() => void handleModerateUser(m.senderId, m.senderName, 'warn_user')}
                          className="px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer inline-flex items-center gap-1"
                          style={{ background: 'var(--warning-dim)', color: 'var(--warning-text)' }}
                        >
                          <ShieldAlert size={10} /> Warn
                        </button>
                        <button
                          onClick={() => void handleModerateUser(m.senderId, m.senderName, 'suspend_user')}
                          className="px-2 py-0.5 rounded-md text-[10.5px] font-medium cursor-pointer"
                          style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                        >
                          Suspend 24h
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {modHistory.length > 0 && (
              <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
                <p className="text-[12px] font-bold mb-2" style={{ color: 'var(--text-primary)' }}>Recent Moderation History</p>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {modHistory.map((h) => (
                    <div key={h._id} className="text-[11.5px] flex items-center justify-between" style={{ color: 'var(--text-secondary)' }}>
                      <span><strong>{h.actionType}</strong> — {h.userName} ({h.reason})</span>
                      <span style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(h.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </AdminCard>
        </div>
      )}

      {tab === 'cinema' && <CinemaAdminTab canWrite={Boolean(_adminRole)} />}
    </div>
  )
}
