'use client'

import { useEffect, useRef, useState } from 'react'
import { UserPlus, Users, Check, X, Search, Trash2, ChevronLeft, ChevronRight } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface FriendPerson {
  friendshipId: string
  userId: string
  name: string
  username: string
  publicId: string
  avatar: string | null
}

interface SearchPerson {
  id: string
  displayName: string
  username: string
  publicId: string
  avatar: string | null
  friendshipStatus: 'none' | 'friends' | 'incoming_pending' | 'outgoing_pending' | 'blocked'
  friendshipId: string | null
}

function AvatarBadge({
  avatar,
  name,
}: {
  avatar: string | null
  name: string
}) {
  const initials =
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'LF'

  if (avatar) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element */
      <img
        src={avatar}
        alt={name}
        className="w-9 h-9 rounded-xl object-cover shrink-0 ring-1 ring-black/10"
      />
    )
  }

  return (
    <span
      className="w-9 h-9 rounded-xl flex items-center justify-center text-xs font-bold shrink-0"
      style={{
        background: 'var(--accent-dim)',
        color: 'var(--accent-text)',
        border: '1px solid rgba(37,99,235,0.20)',
      }}
    >
      {initials}
    </span>
  )
}

export default function EntertainmentFriendsPage() {
  const { success, error } = useToast()
  const [friends, setFriends] = useState<FriendPerson[]>([])
  const [incoming, setIncoming] = useState<FriendPerson[]>([])
  const [outgoing, setOutgoing] = useState<FriendPerson[]>([])
  const [searchResults, setSearchResults] = useState<SearchPerson[]>([])
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [totalResults, setTotalResults] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [identifierInput, setIdentifierInput] = useState('')
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    void loadFriends('', 1)
  }, [])

  // Debounced search whenever query changes
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setPage(1)
      void loadFriends(query, 1)
    }, 300)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query])

  async function loadFriends(q = '', targetPage = page) {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (q.trim().length >= 2) {
        params.set('q', q.trim())
        params.set('page', String(targetPage))
        params.set('limit', '6')
      }
      const qs = params.toString()
      const res = await fetch(`/api/entertainment/friends${qs ? `?${qs}` : ''}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const d = await res.json()
        setFriends(d.friends ?? [])
        setIncoming(d.incoming ?? [])
        setOutgoing(d.outgoing ?? [])
        setSearchResults(d.searchResults ?? [])
        setTotalResults(d.pagination?.total ?? 0)
        setHasMore(Boolean(d.pagination?.hasMore))
      }
    } finally {
      setLoading(false)
    }
  }

  async function sendRequest(identifier: string) {
    const trimmed = identifier.trim()
    if (!trimmed || sending) return
    setSending(true)
    try {
      const res = await fetch('/api/entertainment/friends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: trimmed }),
      })
      const d = await res.json().catch(() => ({}))
      if (res.ok) {
        success('Friend request sent!')
        setIdentifierInput('')
        await loadFriends(query, page)
      } else {
        error(d.error || 'Could not send friend request.')
      }
    } finally {
      setSending(false)
    }
  }

  async function respond(friendshipId: string, action: 'accept' | 'decline' | 'remove') {
    const res = await fetch('/api/entertainment/friends', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendshipId, action }),
    })
    if (res.ok) {
      success(
        action === 'accept'
          ? 'Friend request accepted!'
          : action === 'decline'
            ? 'Friend request declined'
            : 'Removed',
      )
      await loadFriends(query, page)
    } else {
      const d = await res.json().catch(() => ({}))
      error(d.error || 'Action failed.')
    }
  }

  const trimmedId = identifierInput.trim()
  const detectedType = /^LF-[A-Z0-9]{4,12}$/i.test(trimmedId)
    ? 'LifeFlow ID detected'
    : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedId)
      ? 'Email address detected'
      : null

  return (
    <div className="space-y-6 pb-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
          Friends &amp; Invitations
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Connect with friends by email or LifeFlow ID (
          <code className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
            LF-XXXXXXXX
          </code>
          ) to watch movies together.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void sendRequest(identifierInput)
            }}
            className="space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <UserPlus size={15} style={{ color: 'var(--accent)' }} /> Add Friend by Email or LifeFlow ID
              </h2>
              {detectedType && (
                <span
                  className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                  style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                >
                  {detectedType}
                </span>
              )}
            </div>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="text"
                value={identifierInput}
                onChange={(e) => setIdentifierInput(e.target.value)}
                placeholder="friend@example.com or LF-12345678"
                className="glass-input flex-1 min-w-[160px] px-3 py-2 rounded-xl text-sm"
              />
              <GlassButton type="submit" variant="primary" size="sm" loading={sending}>
                Send Request
              </GlassButton>
            </div>
          </form>
        </GlassCard>

        <GlassCard>
          <div className="space-y-3">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Search size={15} style={{ color: 'var(--accent)' }} /> Find LifeFlow Users
            </h2>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search display name, username, email, or LF-ID…"
                className="glass-input flex-1 min-w-[160px] px-3 py-2 rounded-xl text-sm"
              />
              <GlassButton
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadFriends(query, 1)}
              >
                Search
              </GlassButton>
            </div>

            {query.trim().length >= 2 && (
              <div className="space-y-2 pt-1">
                {searchResults.length === 0 && !loading ? (
                  <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>
                    No matching users found.
                  </p>
                ) : (
                  searchResults.map((u) => (
                    <div
                      key={u.id}
                      className="glass-subtle rounded-xl px-3 py-2.5 flex items-center justify-between gap-2.5"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarBadge avatar={u.avatar} name={u.displayName} />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {u.displayName}
                          </p>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            @{u.username} • <span className="font-mono">{u.publicId}</span>
                          </p>
                        </div>
                      </div>

                      {u.friendshipStatus === 'friends' ? (
                        <span
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0"
                          style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}
                        >
                          Friends
                        </span>
                      ) : u.friendshipStatus === 'outgoing_pending' ? (
                        <span
                          className="text-[11px] font-semibold px-2.5 py-1 rounded-lg shrink-0"
                          style={{ background: 'var(--warning-dim)', color: 'var(--warning-text)' }}
                        >
                          Pending
                        </span>
                      ) : u.friendshipStatus === 'incoming_pending' && u.friendshipId ? (
                        <GlassButton
                          variant="success"
                          size="xs"
                          onClick={() => void respond(u.friendshipId!, 'accept')}
                        >
                          Accept
                        </GlassButton>
                      ) : (
                        <GlassButton
                          variant="primary"
                          size="xs"
                          disabled={sending}
                          onClick={() => void sendRequest(u.publicId)}
                        >
                          Send Request
                        </GlassButton>
                      )}
                    </div>
                  ))
                )}

                {totalResults > 6 && (
                  <div className="flex items-center justify-between pt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span>
                      Page {page} • {totalResults} results
                    </span>
                    <div className="flex items-center gap-1.5">
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={page <= 1}
                        onClick={() => {
                          const next = Math.max(1, page - 1)
                          setPage(next)
                          void loadFriends(query, next)
                        }}
                        icon={<ChevronLeft size={12} />}
                      >
                        Prev
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={!hasMore}
                        onClick={() => {
                          const next = page + 1
                          setPage(next)
                          void loadFriends(query, next)
                        }}
                        iconRight={<ChevronRight size={12} />}
                      >
                        Next
                      </GlassButton>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </GlassCard>
      </div>

      {/* Incoming requests */}
      {incoming.length > 0 && (
        <GlassCard className="space-y-3">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Incoming Friend Requests ({incoming.length})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {incoming.map((req) => (
              <div
                key={req.friendshipId}
                className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AvatarBadge avatar={req.avatar} name={req.name} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {req.name}
                    </p>
                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      @{req.username} • <span className="font-mono">{req.publicId}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <GlassButton
                    variant="success"
                    size="xs"
                    onClick={() => void respond(req.friendshipId, 'accept')}
                    aria-label="Accept"
                  >
                    <Check size={14} />
                  </GlassButton>
                  <GlassButton
                    variant="danger"
                    size="xs"
                    onClick={() => void respond(req.friendshipId, 'decline')}
                    aria-label="Decline"
                  >
                    <X size={14} />
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Friends list */}
      <GlassCard className="space-y-3">
        <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
          <Users size={16} style={{ color: 'var(--accent)' }} /> Your Friends ({friends.length})
        </h2>
        {loading && friends.length === 0 ? (
          <div className="h-24 rounded-xl glass-subtle animate-pulse" />
        ) : friends.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No friends added yet. Send a friend request above to invite people to Watch Together rooms!
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {friends.map((f) => (
              <div
                key={f.friendshipId}
                className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <AvatarBadge avatar={f.avatar} name={f.name} />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {f.name}
                    </p>
                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      @{f.username} • <span className="font-mono">{f.publicId}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void respond(f.friendshipId, 'remove')}
                  className="p-2 rounded-lg nav-hover-danger cursor-pointer shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="Remove friend"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {outgoing.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Sent Requests ({outgoing.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {outgoing.map((o) => (
              <div
                key={o.friendshipId}
                className="glass-subtle px-3 py-1.5 rounded-full text-xs flex items-center gap-2"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>
                  {o.name} (<span className="font-mono">{o.publicId}</span>)
                </span>
                <button
                  type="button"
                  onClick={() => void respond(o.friendshipId, 'remove')}
                  className="cursor-pointer hover:opacity-75"
                  aria-label="Cancel request"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
