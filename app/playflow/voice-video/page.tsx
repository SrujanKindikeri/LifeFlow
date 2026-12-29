'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  Copy,
  Globe,
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  Users,
  Video,
  VideoOff,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import { usePlayFlowComm } from '@/components/playflow/PlayFlowCommProvider'
import type { PlayFlowCommMode } from '@/lib/playflow/commClient'

interface CommRoomItem {
  roomId: string
  roomCode: string
  name: string
  gameType: string
  privacy: string
  hostId: string
  hostName: string
  maxVideoParticipants: number
  hasVoice: boolean
  hasVideo: boolean
  canDelete?: boolean
  participants: Array<{
    userId: string
    name: string
    avatar: string | null
    mode: PlayFlowCommMode
    audioEnabled: boolean
    videoEnabled: boolean
  }>
}

interface OnlineFriendItem {
  userId: string
  name: string
  publicId: string
  avatar: string | null
  inComm: {
    roomId: string
    roomName: string
    mode: PlayFlowCommMode
  } | null
}

interface DashboardOverview {
  activeVoiceRooms: number
  activeVideoRooms: number
  totalActiveRooms: number
  onlineFriendsCount: number
  friendsInVoiceCount: number
  friendsInVideoCount: number
}

export default function PlayFlowVoiceVideoPage() {
  const router = useRouter()
  const { success, error, info } = useToast()
  const {
    supported,
    activeRoom,
    setActiveRoom,
    commRoom,
    joined,
    commMode,
    audioEnabled,
    videoEnabled,
    connectionStatus,
    joinComm,
    leaveComm,
    toggleAudio,
    toggleVideo,
  } = usePlayFlowComm()

  const [myUserId, setMyUserId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [overview, setOverview] = useState<DashboardOverview>({
    activeVoiceRooms: 0,
    activeVideoRooms: 0,
    totalActiveRooms: 0,
    onlineFriendsCount: 0,
    friendsInVoiceCount: 0,
    friendsInVideoCount: 0,
  })
  const [rooms, setRooms] = useState<CommRoomItem[]>([])
  const [onlineFriends, setOnlineFriends] = useState<OnlineFriendItem[]>([])

  const [newRoomName, setNewRoomName] = useState('')
  const [newPrivacy, setNewPrivacy] = useState<'friends' | 'public' | 'private'>('friends')
  const [joinCode, setJoinCode] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<CommRoomItem | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    void fetchAuthMeOnce().then(({ data }) => {
      if (data?.user?._id) setMyUserId(String(data.user._id))
    })
  }, [])

  const loadDashboard = useCallback(async () => {
    if (!supported) {
      setLoading(false)
      return
    }
    try {
      const res = await fetch('/api/playflow/comm', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      if (data.overview) setOverview(data.overview)
      if (Array.isArray(data.rooms)) setRooms(data.rooms)
      if (Array.isArray(data.onlineFriends)) setOnlineFriends(data.onlineFriends)
    } finally {
      setLoading(false)
    }
  }, [supported])

  useEffect(() => {
    void loadDashboard()
    const timer = setInterval(() => void loadDashboard(), 8000)
    return () => clearInterval(timer)
  }, [loadDashboard])

  const handleCreateCommRoom = async (mode: PlayFlowCommMode) => {
    if (!myUserId) return
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/comm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          mode,
          name: newRoomName.trim() || undefined,
          privacy: newPrivacy,
          maxPlayers: 4,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(data.error || 'Could not create communication room.')
        return
      }
      setNewRoomName('')
      setActiveRoom({
        roomId: data.roomId,
        roomName: data.name,
        gameType: data.gameType,
        myUserId,
      })
      await joinComm(mode)
      success(`Created ${mode === 'video' ? 'Video' : 'Voice'} room (${data.roomCode})`)
      void loadDashboard()
    } finally {
      setBusy(false)
    }
  }

  const handleJoinExisting = async (roomId: string, roomName: string, gameType: string, mode: PlayFlowCommMode) => {
    if (!myUserId) return
    setBusy(true)
    try {
      setActiveRoom({
        roomId,
        roomName,
        gameType,
        myUserId,
      })
      await joinComm(mode)
      void loadDashboard()
    } finally {
      setBusy(false)
    }
  }

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!myUserId || !joinCode.trim()) return
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/comm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'join_by_code',
          roomCode: joinCode.trim().toUpperCase(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(data.error || 'Could not join room with that code.')
        return
      }
      setJoinCode('')
      setActiveRoom({
        roomId: data.roomId,
        roomName: data.name,
        gameType: data.gameType,
        myUserId,
      })
      await joinComm('voice')
      success(`Joined ${data.name}`)
      void loadDashboard()
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmDeleteRoom = async () => {
    if (!deleteTarget || deleteBusy) return
    setDeleteBusy(true)
    const targetId = deleteTarget.roomId
    try {
      const res = await fetch('/api/playflow/comm', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: targetId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(data.error || 'Could not delete communication room.')
        return
      }
      if (activeRoom?.roomId === targetId) {
        if (joined) await leaveComm()
        setActiveRoom(null)
      }
      setRooms((prev) => prev.filter((item) => item.roomId !== targetId))
      setDeleteTarget(null)
      success('Communication room deleted.')
      void loadDashboard()
    } finally {
      setDeleteBusy(false)
    }
  }

  if (!supported) {
    return (
      <GlassCard level="elevated" className="p-8 text-center space-y-3">
        <Radio size={32} className="mx-auto text-slate-400" />
        <h1 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
          Voice &amp; Video Rooms
        </h1>
        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          Voice &amp; Video rooms are available on LifeFlow Web and Windows Desktop only.
        </p>
      </GlassCard>
    )
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <GlassCard level="elevated" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-500/15 text-blue-600">
            <Radio size={20} />
          </span>
          <div>
            <h1 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
              Voice &amp; Video Rooms
            </h1>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Talk and video chat with PlayFlow friends across lobbies and live matches.
            </p>
          </div>
        </div>
        <GlassButton
          variant="secondary"
          size="xs"
          onClick={() => void loadDashboard()}
          icon={<RefreshCw size={13} />}
        >
          Refresh
        </GlassButton>
      </GlassCard>

      {/* Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <GlassCard padding="sm" className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Active Voice Rooms
          </p>
          <p className="text-2xl font-black" style={{ color: 'var(--text-primary)' }}>
            {overview.activeVoiceRooms}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {overview.friendsInVoiceCount} friends in voice
          </p>
        </GlassCard>

        <GlassCard padding="sm" className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Active Video Rooms
          </p>
          <p className="text-2xl font-black" style={{ color: 'var(--text-primary)' }}>
            {overview.activeVideoRooms}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            {overview.friendsInVideoCount} friends on video
          </p>
        </GlassCard>

        <GlassCard padding="sm" className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Online Friends
          </p>
          <p className="text-2xl font-black" style={{ color: 'var(--text-primary)' }}>
            {overview.onlineFriendsCount}
          </p>
          <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
            Ready to squad up
          </p>
        </GlassCard>

        <GlassCard padding="sm" className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Your Status
          </p>
          <p className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            {joined ? `${commMode === 'video' ? 'Video' : 'Voice'} • ${connectionStatus}` : 'Not Connected'}
          </p>
          <p className="text-[11px] truncate" style={{ color: 'var(--text-secondary)' }}>
            {joined && activeRoom ? activeRoom.roomName : 'Create or join a room below'}
          </p>
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Left: My Communication & Room Discovery */}
        <div className="lg:col-span-2 space-y-5">
          {/* My Communication */}
          <GlassCard level="elevated" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                My Communication
              </h2>
              {joined && activeRoom && (
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => router.push(`/playflow/rooms/${activeRoom.roomId}`)}
                  iconRight={<ArrowRight size={13} />}
                >
                  Open Game Room
                </GlassButton>
              )}
            </div>

            {joined && activeRoom ? (
              <div className="space-y-3">
                <div className="glass-subtle rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                      Connected to {activeRoom.roomName}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                      {(commRoom?.participants.length ?? 1)} active participant(s)
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <GlassButton
                      variant={audioEnabled ? 'secondary' : 'danger'}
                      size="xs"
                      onClick={() => void toggleAudio()}
                      icon={audioEnabled ? <Mic size={13} /> : <MicOff size={13} />}
                    >
                      {audioEnabled ? 'Mute Mic' : 'Unmute Mic'}
                    </GlassButton>
                    <GlassButton
                      variant={videoEnabled ? 'primary' : 'secondary'}
                      size="xs"
                      onClick={() => void toggleVideo()}
                      icon={videoEnabled ? <Video size={13} /> : <VideoOff size={13} />}
                    >
                      {videoEnabled ? 'Disable Cam' : 'Enable Cam'}
                    </GlassButton>
                    <GlassButton
                      variant="danger"
                      size="xs"
                      onClick={() => void leaveComm()}
                      icon={<PhoneOff size={13} />}
                    >
                      Leave
                    </GlassButton>
                  </div>
                </div>

                {commRoom && commRoom.participants.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {commRoom.participants.map((p) => (
                      <div
                        key={p.userId}
                        className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between text-xs"
                      >
                        <span className="font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {p.name}
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {p.audioEnabled ? (
                            <Mic size={12} className="text-emerald-500" />
                          ) : (
                            <MicOff size={12} className="text-rose-500" />
                          )}
                          {p.videoEnabled && <Video size={12} className="text-blue-500" />}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2.5">
                  <input
                    type="text"
                    value={newRoomName}
                    onChange={(e) => setNewRoomName(e.target.value)}
                    placeholder="Room name (optional)"
                    className="glass-subtle w-full rounded-xl px-3 py-2 text-xs"
                    style={{ border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={newPrivacy}
                      onChange={(e) => setNewPrivacy(e.target.value as 'friends' | 'public' | 'private')}
                      className="glass-subtle rounded-xl px-2.5 py-2 text-xs"
                      style={{ border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                    >
                      <option value="friends">Friends</option>
                      <option value="public">Public</option>
                      <option value="private">Private</option>
                    </select>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      disabled={busy || !myUserId}
                      onClick={() => void handleCreateCommRoom('voice')}
                      icon={<Mic size={14} />}
                    >
                      Create Voice
                    </GlassButton>
                    <GlassButton
                      variant="primary"
                      size="sm"
                      disabled={busy || !myUserId}
                      onClick={() => void handleCreateCommRoom('video')}
                      icon={<Video size={14} />}
                    >
                      Create Video
                    </GlassButton>
                  </div>
                </div>

                <form onSubmit={handleJoinByCode} className="space-y-2.5">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="Enter room code (e.g. A1B2C3)"
                    className="glass-subtle w-full rounded-xl px-3 py-2 font-mono text-xs uppercase"
                    style={{ border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                  <GlassButton
                    type="submit"
                    variant="secondary"
                    size="sm"
                    fullWidth
                    disabled={busy || !joinCode.trim()}
                    icon={<Plus size={14} />}
                  >
                    Join Using Room Code
                  </GlassButton>
                </form>
              </div>
            )}
          </GlassCard>

          {/* Room Discovery */}
          <GlassCard level="elevated" className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Active Communication Rooms ({rooms.length})
              </h2>
            </div>

            {loading ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Loading rooms...</p>
            ) : rooms.length === 0 ? (
              <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                No active voice or video rooms right now. Create one above to invite friends!
              </p>
            ) : (
              <div className="space-y-2.5">
                {rooms.map((r) => (
                  <div
                    key={r.roomId}
                    className="glass-subtle rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                          {r.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(r.roomCode)
                            info(`Copied room code ${r.roomCode}`)
                          }}
                          className="glass-subtle px-2 py-0.5 rounded-full text-[10px] font-mono font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {r.roomCode} <Copy size={10} />
                        </button>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          {r.privacy === 'public' ? <Globe size={10} /> : <Lock size={10} />}
                          {r.privacy}
                        </span>
                        {r.hasVideo && (
                          <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-600">
                            Video
                          </span>
                        )}
                        {r.hasVoice && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600">
                            Voice
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        <span>Host: {r.hostName}</span>
                        <span>•</span>
                        <span>{r.participants.length} in call</span>
                        {r.participants.length > 0 && (
                          <span className="truncate">
                            ({r.participants.map((p) => p.name).join(', ')})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleJoinExisting(r.roomId, r.name, r.gameType, 'voice')}
                        icon={<Mic size={12} />}
                      >
                        Join Voice
                      </GlassButton>
                      <GlassButton
                        variant="primary"
                        size="xs"
                        disabled={busy}
                        onClick={() => void handleJoinExisting(r.roomId, r.name, r.gameType, 'video')}
                        icon={<Video size={12} />}
                      >
                        Join Video
                      </GlassButton>
                      {(r.canDelete || (myUserId && r.hostId === myUserId)) && (
                        <button
                          type="button"
                          aria-label={`Delete ${r.name}`}
                          title="Delete Room"
                          disabled={busy || deleteBusy}
                          onClick={() => setDeleteTarget(r)}
                          className="p-1.5 rounded-xl text-rose-500 hover:bg-rose-500/10 transition cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>

        {/* Right: Online Friends & Friends in Comms */}
        <GlassCard level="elevated" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              <Users size={15} className="text-blue-600" />
              Online Friends ({onlineFriends.length})
            </h2>
          </div>

          {onlineFriends.length === 0 ? (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
              No friends currently online.
            </p>
          ) : (
            <div className="space-y-2">
              {onlineFriends.map((f) => (
                <div
                  key={f.userId}
                  className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-xs font-bold text-blue-600">
                      {f.name.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {f.name}
                      </p>
                      <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {f.inComm
                          ? `In ${f.inComm.mode === 'video' ? 'Video' : 'Voice'}: ${f.inComm.roomName}`
                          : 'Online'}
                      </p>
                    </div>
                  </div>

                  {f.inComm && (
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={busy}
                      onClick={() =>
                        void handleJoinExisting(
                          f.inComm!.roomId,
                          f.inComm!.roomName,
                          'ludo',
                          f.inComm!.mode,
                        )
                      }
                    >
                      Join
                    </GlassButton>
                  )}
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Delete Room Confirmation Dialog */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <GlassCard level="floating" catchlight className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Delete Room?
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Are you sure you want to permanently delete this communication room?
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton
                variant="secondary"
                size="sm"
                disabled={deleteBusy}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </GlassButton>
              <GlassButton
                variant="danger"
                size="sm"
                loading={deleteBusy}
                disabled={deleteBusy}
                onClick={() => void handleConfirmDeleteRoom()}
              >
                Delete Room
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
