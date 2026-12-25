'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Check,
  Loader2,
  Search,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

type FriendsTab = 'all' | 'online' | 'offline' | 'incoming' | 'outgoing'
type RelationStatus = 'none' | 'friends' | 'incoming_pending' | 'outgoing_pending' | 'blocked'

interface FriendItem {
  friendshipId: string
  userId: string
  name: string
  username: string
  publicId: string
  avatar: string | null
  isOnline?: boolean
  createdAt?: string
}

interface SearchUserResult {
  id: string
  displayName: string
  username: string
  publicId: string
  avatar: string | null
  friendshipStatus: RelationStatus
  friendshipId: string | null
}

interface GameInviteItem {
  _id: string
  roomId: string
  roomCode: string
  roomName: string
  inviterName: string
}

export default function PlayFlowFriendsPage() {
  const router = useRouter()
  const { error, success } = useToast()

  const [tab, setTab] = useState<FriendsTab>('all')
  const [friends, setFriends] = useState<FriendItem[]>([])
  const [incoming, setIncoming] = useState<FriendItem[]>([])
  const [outgoing, setOutgoing] = useState<FriendItem[]>([])
  const [invites, setInvites] = useState<GameInviteItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Add / Search Friends Modal state (stays inside PlayFlow)
  const [searchModalOpen, setSearchModalOpen] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [searchResults, setSearchResults] = useState<SearchUserResult[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchPage, setSearchPage] = useState(1)
  const [searchHasMore, setSearchHasMore] = useState(false)
  const [directSending, setDirectSending] = useState(false)

  // Remove Friend Confirmation Modal
  const [removeTarget, setRemoveTarget] = useState<FriendItem | null>(null)

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput.trim()), 250)
    return () => clearTimeout(t)
  }, [searchInput])

  const loadFriendsData = useCallback(async () => {
    setLoading(true)
    try {
      const [fRes, iRes] = await Promise.all([
        fetch('/api/entertainment/friends', { cache: 'no-store' }),
        fetch('/api/playflow/invitations', { cache: 'no-store' }),
      ])
      if (fRes.ok) {
        const fData = await fRes.json()
        setFriends(fData.friends ?? [])
        setIncoming(fData.incoming ?? [])
        setOutgoing(fData.outgoing ?? [])
      }
      if (iRes.ok) {
        const iData = await iRes.json()
        setInvites(iData.invitations ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadFriendsData()
  }, [loadFriendsData])

  const runSearch = useCallback(async (query: string, pageNum: number, append: boolean) => {
    if (query.length < 2) {
      setSearchResults([])
      setSearchHasMore(false)
      return
    }
    setSearchLoading(true)
    try {
      const params = new URLSearchParams({
        q: query,
        page: String(pageNum),
        limit: '10',
      })
      const res = await fetch(`/api/entertainment/friends?${params.toString()}`, {
        cache: 'no-store',
      })
      if (!res.ok) return
      const d = await res.json()
      const incomingList: SearchUserResult[] = Array.isArray(d.searchResults) ? d.searchResults : []
      setSearchResults((prev) => {
        if (!append) return incomingList
        const seen = new Set(prev.map((u) => u.id))
        return [...prev, ...incomingList.filter((u) => !seen.has(u.id))]
      })
      setSearchPage(pageNum)
      setSearchHasMore(Boolean(d.pagination?.hasMore))
    } finally {
      setSearchLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!searchModalOpen) return
    void runSearch(debouncedSearch, 1, false)
  }, [debouncedSearch, searchModalOpen, runSearch])

  async function sendFriendRequest(identifier: string) {
    if (!identifier.trim()) return
    setDirectSending(true)
    setBusyId(identifier)
    try {
      const res = await fetch('/api/entertainment/friends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), source: 'playflow' }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not send friend request.')
        return
      }
      success('Friend request sent!')
      await loadFriendsData()
      if (debouncedSearch.length >= 2) {
        await runSearch(debouncedSearch, 1, false)
      }
    } finally {
      setDirectSending(false)
      setBusyId(null)
    }
  }

  async function respondFriendship(friendshipId: string, action: 'accept' | 'decline' | 'remove' | 'block') {
    setBusyId(friendshipId)
    try {
      const res = await fetch('/api/entertainment/friends', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ friendshipId, action, source: 'playflow' }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not update friend status.')
        return
      }
      if (action === 'accept') success('Friend request accepted!')
      else if (action === 'decline') success('Request declined.')
      else if (action === 'remove') success('Removed.')
      else if (action === 'block') success('User blocked.')
      setRemoveTarget(null)
      await loadFriendsData()
      if (searchModalOpen && debouncedSearch.length >= 2) {
        await runSearch(debouncedSearch, 1, false)
      }
    } finally {
      setBusyId(null)
    }
  }

  async function respondGameInvite(invitationId: string, decision: 'accepted' | 'declined') {
    const res = await fetch('/api/playflow/invitations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId, decision }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not respond.')
      return
    }
    if (decision === 'accepted' && d.roomId) {
      await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: d.roomId }),
      })
      router.push(`/playflow/rooms/${d.roomId}`)
      return
    }
    success('Invitation declined.')
    setInvites((prev) => prev.filter((i) => i._id !== invitationId))
  }

  const onlineFriends = friends.filter((f) => f.isOnline)
  const offlineFriends = friends.filter((f) => !f.isOnline)
  const displayedFriends =
    tab === 'online' ? onlineFriends : tab === 'offline' ? offlineFriends : friends

  const canDirectAdd =
    /^LF-[A-Z0-9]{4,12}$/i.test(searchInput.trim()) ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(searchInput.trim())

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Users size={20} style={{ color: 'var(--accent)' }} />
            <span>PlayFlow Friends</span>
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Manage your LifeFlow friends, requests, and game invitations inside PlayFlow.
          </p>
        </div>

        <GlassButton
          variant="primary"
          size="sm"
          onClick={() => setSearchModalOpen(true)}
          icon={<UserPlus size={15} />}
        >
          Add / Search Friends
        </GlassButton>
      </div>

      {/* Pending Game Invitations */}
      {invites.length > 0 && (
        <GlassCard level="regular" className="space-y-2.5">
          <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            Pending Game Invitations ({invites.length})
          </h2>
          {invites.map((inv) => (
            <div key={inv._id} className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {inv.inviterName} • {inv.roomName}
                </p>
                <p className="font-mono" style={{ color: 'var(--text-muted)' }}>
                  Room Code: {inv.roomCode}
                </p>
              </div>
              <div className="flex gap-2">
                <GlassButton variant="primary" size="xs" onClick={() => void respondGameInvite(inv._id, 'accepted')}>
                  Accept &amp; Join
                </GlassButton>
                <GlassButton variant="secondary" size="xs" onClick={() => void respondGameInvite(inv._id, 'declined')}>
                  Decline
                </GlassButton>
              </div>
            </div>
          ))}
        </GlassCard>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-white/60 bg-white/75 p-2 backdrop-blur-xl">
        {(
          [
            { key: 'all', label: `All Friends (${friends.length})` },
            { key: 'online', label: `Online (${onlineFriends.length})` },
            { key: 'offline', label: `Offline (${offlineFriends.length})` },
            { key: 'incoming', label: `Pending Requests (${incoming.length})` },
            { key: 'outgoing', label: `Sent Requests (${outgoing.length})` },
          ] as const
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              tab === item.key
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {loading ? (
        <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
          Loading PlayFlow Friends…
        </GlassCard>
      ) : tab === 'incoming' ? (
        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            Received Friend Requests ({incoming.length})
          </h2>
          {incoming.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No pending incoming friend requests.
            </p>
          ) : (
            <div className="space-y-2">
              {incoming.map((req) => (
                <div key={req.friendshipId} className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold" style={{ color: 'var(--text-primary)' }}>{req.name}</p>
                    <p className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      @{req.username} • {req.publicId}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={busyId === req.friendshipId}
                      onClick={() => void respondFriendship(req.friendshipId, 'accept')}
                      icon={<Check size={13} />}
                    >
                      Accept
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={busyId === req.friendshipId}
                      onClick={() => void respondFriendship(req.friendshipId, 'decline')}
                      icon={<X size={13} />}
                    >
                      Reject
                    </GlassButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      ) : tab === 'outgoing' ? (
        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            Sent Friend Requests ({outgoing.length})
          </h2>
          {outgoing.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No outgoing friend requests.
            </p>
          ) : (
            <div className="space-y-2">
              {outgoing.map((req) => (
                <div key={req.friendshipId} className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-bold" style={{ color: 'var(--text-primary)' }}>{req.name}</p>
                    <p className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      @{req.username} • {req.publicId}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                      Request Sent
                    </span>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={busyId === req.friendshipId}
                      onClick={() => void respondFriendship(req.friendshipId, 'remove')}
                    >
                      Cancel
                    </GlassButton>
                  </div>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      ) : (
        <GlassCard level="regular" className="space-y-3">
          {displayedFriends.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {tab === 'online'
                  ? 'No friends online right now'
                  : tab === 'offline'
                    ? 'No offline friends'
                    : 'No friends added yet'}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Use Add / Search Friends to connect by LifeFlow ID, username, or display name.
              </p>
              {tab === 'all' && (
                <GlassButton variant="primary" size="xs" onClick={() => setSearchModalOpen(true)}>
                  Add / Search Friends
                </GlassButton>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {displayedFriends.map((f) => (
                <div
                  key={f.friendshipId || f.userId}
                  className="rounded-2xl border border-white/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {f.avatar ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={f.avatar}
                        alt={f.name}
                        className="h-10 w-10 shrink-0 rounded-full object-cover border border-white shadow-xs"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-bold text-blue-600 border border-blue-100">
                        {(f.name || 'F').charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold truncate text-slate-900">
                          {f.name}
                        </p>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                            f.isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              f.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                            }`}
                          />
                          {f.isOnline ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] truncate text-slate-500 mt-0.5">
                        @{f.username} • {f.publicId}
                      </p>
                    </div>
                  </div>

                  <GlassButton
                    variant="danger"
                    size="xs"
                    disabled={busyId === f.friendshipId}
                    onClick={() => setRemoveTarget(f)}
                    icon={<UserMinus size={13} />}
                  >
                    Remove Friend
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      {/* Add / Search Friends Modal (inside PlayFlow) */}
      {searchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Add or Search Friends"
        >
          <GlassCard level="elevated" className="w-full max-w-lg max-h-[85vh] flex flex-col space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Add / Search LifeFlow Friends
                </h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Search by LifeFlow ID (e.g. LF-12345678), username, display name, or email.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setSearchModalOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search LifeFlow ID, username, or name..."
                  className="w-full rounded-xl border border-slate-200 bg-white/95 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-400"
                />
              </div>
              {canDirectAdd && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={directSending}
                  onClick={() => void sendFriendRequest(searchInput)}
                >
                  Send Request
                </GlassButton>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {searchLoading && searchResults.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                  Searching LifeFlow accounts…
                </div>
              ) : debouncedSearch.length < 2 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  Enter at least 2 characters to search registered LifeFlow users.
                </p>
              ) : searchResults.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No matching LifeFlow users found.
                </p>
              ) : (
                <>
                  {searchResults.map((u) => (
                    <div
                      key={u.id}
                      className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                          {(u.displayName || 'U').charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                            {u.displayName}
                          </p>
                          <p className="font-mono text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            @{u.username} • {u.publicId}
                          </p>
                        </div>
                      </div>

                      {u.friendshipStatus === 'none' ? (
                        <GlassButton
                          variant="primary"
                          size="xs"
                          loading={busyId === u.publicId}
                          onClick={() => void sendFriendRequest(u.publicId)}
                          icon={<UserPlus size={13} />}
                        >
                          Add Friend
                        </GlassButton>
                      ) : u.friendshipStatus === 'outgoing_pending' ? (
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-700">
                            Request Sent
                          </span>
                          {u.friendshipId && (
                            <GlassButton
                              variant="secondary"
                              size="xs"
                              onClick={() => void respondFriendship(u.friendshipId!, 'remove')}
                            >
                              Cancel
                            </GlassButton>
                          )}
                        </div>
                      ) : u.friendshipStatus === 'incoming_pending' ? (
                        <div className="flex items-center gap-1.5">
                          {u.friendshipId && (
                            <>
                              <GlassButton
                                variant="primary"
                                size="xs"
                                onClick={() => void respondFriendship(u.friendshipId!, 'accept')}
                              >
                                Accept
                              </GlassButton>
                              <GlassButton
                                variant="secondary"
                                size="xs"
                                onClick={() => void respondFriendship(u.friendshipId!, 'decline')}
                              >
                                Reject
                              </GlassButton>
                            </>
                          )}
                        </div>
                      ) : u.friendshipStatus === 'friends' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                          <UserCheck size={12} /> Friends
                        </span>
                      ) : (
                        <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700">
                          Blocked
                        </span>
                      )}
                    </div>
                  ))}
                  {searchHasMore && (
                    <div className="pt-2 text-center">
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        loading={searchLoading}
                        onClick={() => void runSearch(debouncedSearch, searchPage + 1, true)}
                      >
                        Load More
                      </GlassButton>
                    </div>
                  )}
                </>
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* Remove Friend Confirmation Modal */}
      {removeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Remove Friend"
        >
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Remove Friend?
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Are you sure you want to remove <strong>{removeTarget.name}</strong> ({removeTarget.publicId}) from your LifeFlow friends list?
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setRemoveTarget(null)}>
                Cancel
              </GlassButton>
              <GlassButton
                variant="danger"
                size="sm"
                loading={busyId === removeTarget.friendshipId}
                onClick={() => void respondFriendship(removeTarget.friendshipId, 'remove')}
              >
                Remove Friend
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
