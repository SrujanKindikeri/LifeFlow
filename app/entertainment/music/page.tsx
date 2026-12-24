'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Disc3,
  Heart,
  Headphones,
  ListPlus,
  Music2,
  Play,
  Plus,
  Radio,
  Search,
  Sparkles,
  Trash2,
  Users,
  AlertTriangle,
  KeyRound,
  Check,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { getElectronDesktopBridge } from '@/lib/desktop/clientBridge'
import {
  deleteLocalMusicAsset,
  parseAudioFileName,
  pickArtworkGradient,
  readAudioDuration,
  saveLocalMusicAsset,
} from '@/lib/entertainment/musicLocalStore'
import { useMusicPlayer, type MusicTrackItem } from '@/components/entertainment/MusicPlayerContext'

interface PlaylistItem {
  _id: string
  name: string
  description: string
  coverGradient: string
  trackIds: string[]
}

interface ListeningRoomSummary {
  _id: string
  roomCode: string
  name: string
  privacy: string
  currentTrack: { title: string; artist: string } | null
  participants: Array<{ userId: string; name: string }>
}

interface ListeningInvite {
  _id: string
  roomId: string
  roomCode: string
  roomName: string
  trackTitle: string
  inviterName: string
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  if (s <= 0) return '0:00'
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

async function computeBlobSha256(file: File): Promise<string> {
  try {
    const slice = file.slice(0, 2 * 1024 * 1024)
    const buf = await slice.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return `${file.name}-${file.size}-${file.lastModified}`
  }
}

export default function EntertainmentMusicPage() {
  const router = useRouter()
  const { success, error, info } = useToast()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const {
    currentTrack,
    isPlaying,
    localUrls,
    missingKeys,
    refreshLocalSources,
    playTrack,
    togglePlay,
    toggleLike,
    addToQueue,
    registerLikeSyncListener,
  } = useMusicPlayer()

  const [tracks, setTracks] = useState<MusicTrackItem[]>([])
  const [recentlyPlayed, setRecentlyPlayed] = useState<MusicTrackItem[]>([])
  const [liked, setLiked] = useState<MusicTrackItem[]>([])
  const [recentlyAdded, setRecentlyAdded] = useState<MusicTrackItem[]>([])
  const [playlists, setPlaylists] = useState<PlaylistItem[]>([])
  const [rooms, setRooms] = useState<ListeningRoomSummary[]>([])
  const [invitations, setInvitations] = useState<ListeningInvite[]>([])

  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [search, setSearch] = useState('')
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [creatingPlaylist, setCreatingPlaylist] = useState(false)
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null)
  const [newRoomName, setNewRoomName] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [creatingRoom, setCreatingRoom] = useState(false)

  async function loadAll() {
    setLoading(true)
    try {
      const [tracksRes, plRes, roomsRes, invRes] = await Promise.all([
        fetch('/api/entertainment/music/tracks', { cache: 'no-store' }),
        fetch('/api/entertainment/music/playlists', { cache: 'no-store' }),
        fetch('/api/entertainment/music/rooms', { cache: 'no-store' }),
        fetch('/api/entertainment/music/invitations', { cache: 'no-store' }),
      ])
      if (tracksRes.ok) {
        const d = await tracksRes.json()
        setTracks(d.tracks ?? [])
        setRecentlyPlayed(d.recentlyPlayed ?? [])
        setLiked(d.liked ?? [])
        setRecentlyAdded(d.recentlyAdded ?? [])
      }
      if (plRes.ok) {
        const d = await plRes.json()
        setPlaylists(d.playlists ?? [])
      }
      if (roomsRes.ok) {
        const d = await roomsRes.json()
        setRooms(d.rooms ?? [])
      }
      if (invRes.ok) {
        const d = await invRes.json()
        setInvitations(d.invitations ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
    registerLikeSyncListener((trackId, nextLiked) => {
      setTracks((prev) => prev.map((t) => (t._id === trackId ? { ...t, isLiked: nextLiked } : t)))
      setLiked((prev) => {
        if (nextLiked) {
          const match = tracks.find((t) => t._id === trackId)
          return match && !prev.some((p) => p._id === trackId)
            ? [{ ...match, isLiked: true }, ...prev]
            : prev.map((p) => (p._id === trackId ? { ...p, isLiked: true } : p))
        }
        return prev.filter((p) => p._id !== trackId)
      })
    })
    return () => registerLikeSyncListener(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return tracks
    return tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q),
    )
  }, [tracks, search])

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p._id === selectedPlaylistId) ?? null,
    [playlists, selectedPlaylistId],
  )

  const selectedPlaylistTracks = useMemo(() => {
    if (!selectedPlaylist) return []
    const byId = new Map(tracks.map((t) => [t._id, t]))
    return selectedPlaylist.trackIds
      .map((id) => byId.get(id))
      .filter((t): t is MusicTrackItem => Boolean(t))
  }, [selectedPlaylist, tracks])

  async function handleImportMusicClick() {
    const desktopBridge = getElectronDesktopBridge()
    if (desktopBridge?.entertainment?.selectLocalMusic) {
      setImporting(true)
      try {
        const res = await desktopBridge.entertainment.selectLocalMusic()
        if (res.canceled || res.tracks.length === 0) return
        const payload = []
        for (const item of res.tracks) {
          const parsed = parseAudioFileName(item.fileName)
          const duration = item.localStreamUrl
            ? await readAudioDuration(item.localStreamUrl)
            : 0
          payload.push({
            trackKey: item.trackKey,
            title: parsed.title,
            artist: parsed.artist,
            album: 'Desktop Library',
            durationSeconds: duration,
            mimeType: item.mimeType,
            fileSize: item.fileSize,
            artworkGradient: pickArtworkGradient(item.trackKey),
          })
        }
        const saveRes = await fetch('/api/entertainment/music/tracks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tracks: payload }),
        })
        if (saveRes.ok) {
          await refreshLocalSources()
          await loadAll()
          success(`Imported ${payload.length} track(s) to your library`)
        } else {
          error('Failed to save track metadata.')
        }
      } finally {
        setImporting(false)
      }
      return
    }
    fileInputRef.current?.click()
  }

  async function handleBrowserFilesSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (fileList.length === 0) return

    setImporting(true)
    try {
      const payload = []
      for (const file of fileList) {
        const sha = await computeBlobSha256(file)
        const trackKey = `music:${sha}:${file.size}`
        const parsed = parseAudioFileName(file.name)
        const tempUrl = URL.createObjectURL(file)
        const durationSeconds = await readAudioDuration(tempUrl)
        URL.revokeObjectURL(tempUrl)
        const artworkGradient = pickArtworkGradient(trackKey)

        await saveLocalMusicAsset({
          trackKey,
          fileName: file.name,
          fileSize: file.size,
          mimeType: file.type || 'audio/mpeg',
          title: parsed.title,
          artist: parsed.artist,
          album: 'Local Library',
          durationSeconds,
          artworkGradient,
          file,
          updatedAt: Date.now(),
        })

        payload.push({
          trackKey,
          title: parsed.title,
          artist: parsed.artist,
          album: 'Local Library',
          durationSeconds,
          mimeType: file.type || 'audio/mpeg',
          fileSize: file.size,
          artworkGradient,
        })
      }

      const res = await fetch('/api/entertainment/music/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tracks: payload }),
      })
      if (res.ok) {
        await refreshLocalSources()
        await loadAll()
        success(`Imported ${payload.length} local audio file(s)`)
      } else {
        error('Could not save music metadata.')
      }
    } finally {
      setImporting(false)
    }
  }

  async function handleRemoveTrack(track: MusicTrackItem) {
    const res = await fetch(`/api/entertainment/music/tracks/${track._id}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      await deleteLocalMusicAsset(track.trackKey)
      const desktopBridge = getElectronDesktopBridge()
      if (desktopBridge?.entertainment?.removeLocalMusicTrack) {
        await desktopBridge.entertainment.removeLocalMusicTrack(track.trackKey).catch(() => {})
      }
      setTracks((prev) => prev.filter((t) => t._id !== track._id))
      setLiked((prev) => prev.filter((t) => t._id !== track._id))
      setRecentlyPlayed((prev) => prev.filter((t) => t._id !== track._id))
      setRecentlyAdded((prev) => prev.filter((t) => t._id !== track._id))
      success(`Removed "${track.title}"`)
    } else {
      error('Could not remove track.')
    }
  }

  async function handleCreatePlaylist(e: React.FormEvent) {
    e.preventDefault()
    if (!newPlaylistName.trim() || creatingPlaylist) return
    setCreatingPlaylist(true)
    try {
      const res = await fetch('/api/entertainment/music/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newPlaylistName.trim() }),
      })
      if (res.ok) {
        const d = await res.json()
        setPlaylists((prev) => [d.playlist, ...prev])
        setNewPlaylistName('')
        setSelectedPlaylistId(d.playlist._id)
        success(`Created playlist "${d.playlist.name}"`)
      } else {
        error('Could not create playlist.')
      }
    } finally {
      setCreatingPlaylist(false)
    }
  }

  async function handleAddToPlaylist(playlistId: string, trackId: string) {
    const res = await fetch(`/api/entertainment/music/playlists/${playlistId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_track', trackId }),
    })
    if (res.ok) {
      const d = await res.json()
      setPlaylists((prev) => prev.map((p) => (p._id === playlistId ? d.playlist : p)))
      success('Added to playlist')
    }
  }

  async function handleRemoveFromPlaylist(playlistId: string, trackId: string) {
    const res = await fetch(`/api/entertainment/music/playlists/${playlistId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove_track', trackId }),
    })
    if (res.ok) {
      const d = await res.json()
      setPlaylists((prev) => prev.map((p) => (p._id === playlistId ? d.playlist : p)))
    }
  }

  async function handleCreateListeningRoom(e: React.FormEvent) {
    e.preventDefault()
    if (creatingRoom) return
    setCreatingRoom(true)
    try {
      const res = await fetch('/api/entertainment/music/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newRoomName.trim() || 'Music Listening Party',
          privacy: 'friends',
          currentTrack: null,
        }),
      })
      const d = await res.json()
      if (res.ok && d.room?._id) {
        router.push(`/entertainment/music/rooms/${d.room._id}`)
      } else {
        error(d.error || 'Could not create listening room.')
      }
    } finally {
      setCreatingRoom(false)
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault()
    if (!joinCode.trim()) return
    const res = await fetch('/api/entertainment/music/rooms/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomCode: joinCode.trim().toUpperCase() }),
    })
    const d = await res.json()
    if (res.ok && d.room?._id) {
      router.push(`/entertainment/music/rooms/${d.room._id}`)
    } else {
      error(d.error || 'Invalid listening room code.')
    }
  }

  async function handleRespondInvite(invitationId: string, action: 'accept' | 'decline') {
    const res = await fetch('/api/entertainment/music/invitations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId, action }),
    })
    const d = await res.json().catch(() => ({}))
    if (!res.ok) {
      error(d.error || 'Could not update invitation.')
      return
    }
    setInvitations((prev) => prev.filter((i) => i._id !== invitationId))
    if (action === 'accept' && d.roomId) {
      const joinRes = await fetch('/api/entertainment/music/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: d.roomId }),
      })
      if (joinRes.ok) {
        router.push(`/entertainment/music/rooms/${d.roomId}`)
      }
    } else {
      info('Invitation declined.')
    }
  }

  return (
    <div className="space-y-6 pb-8">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="audio/mpeg,audio/mp3,audio/wav,audio/flac,audio/mp4,audio/aac,audio/ogg,.mp3,.wav,.flac,.m4a,.aac,.ogg"
        onChange={(e) => void handleBrowserFilesSelected(e)}
        className="hidden"
      />

      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
          Music
        </h1>
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Your local music library, playlists, and synchronized Listen Together rooms.
        </p>
      </div>

      {/* Currently Playing Banner */}
      {currentTrack && (
        <GlassCard level="regular" className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shrink-0 shadow-sm"
              style={{ background: currentTrack.artworkGradient }}
            >
              <Disc3 size={22} className={isPlaying ? 'animate-spin' : ''} />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                Currently Playing
              </p>
              <h2 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                {currentTrack.title}
              </h2>
              <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                {currentTrack.artist} • {currentTrack.album}
              </p>
            </div>
          </div>
          <GlassButton variant="primary" size="xs" onClick={() => void togglePlay()}>
            {isPlaying ? 'Pause' : 'Resume'}
          </GlassButton>
        </GlassCard>
      )}

      {/* Pending Listen Together Invitations */}
      {invitations.length > 0 && (
        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Sparkles size={15} style={{ color: 'var(--accent)' }} />
            <span>Listening Room Invitations</span>
          </h2>
          <div className="space-y-2">
            {invitations.map((inv) => (
              <div
                key={inv._id}
                className="glass-subtle rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div>
                  <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {inv.roomName} ({inv.trackTitle})
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Invited by {inv.inviterName} • Code {inv.roomCode}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <GlassButton
                    variant="primary"
                    size="xs"
                    onClick={() => void handleRespondInvite(inv._id, 'accept')}
                    icon={<Check size={12} />}
                  >
                    Accept &amp; Join
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => void handleRespondInvite(inv._id, 'decline')}
                    icon={<X size={12} />}
                  >
                    Decline
                  </GlassButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Listen Together Section */}
      <GlassCard level="regular" className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Radio size={16} style={{ color: 'var(--accent)' }} />
              <span>Listen Together</span>
            </h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Stream your local music live to friends in synchronized listening rooms.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <form onSubmit={(e) => void handleCreateListeningRoom(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="New listening room name…"
                className="glass-input px-3 py-1.5 rounded-xl text-xs"
              />
              <GlassButton type="submit" variant="primary" size="xs" loading={creatingRoom} icon={<Plus size={12} />}>
                Create Room
              </GlassButton>
            </form>
            <form onSubmit={(e) => void handleJoinByCode(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Room code"
                maxLength={8}
                className="glass-input w-28 px-3 py-1.5 rounded-xl text-xs uppercase font-mono"
              />
              <GlassButton type="submit" variant="secondary" size="xs" icon={<KeyRound size={12} />}>
                Join
              </GlassButton>
            </form>
          </div>
        </div>

        {rooms.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No active listening rooms yet. Create one above to listen with friends.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {rooms.map((r) => (
              <div
                key={r._id}
                className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {r.name}
                  </p>
                  <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {r.currentTrack ? r.currentTrack.title : 'Waiting for track'} •{' '}
                    <Users size={10} className="inline" /> {r.participants.length}
                  </p>
                </div>
                <GlassButton
                  variant="primary"
                  size="xs"
                  onClick={() => router.push(`/entertainment/music/rooms/${r._id}`)}
                >
                  Open
                </GlassButton>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Recently Played & Liked Songs Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Headphones size={15} style={{ color: 'var(--accent)' }} />
            <span>Recently Played</span>
          </h2>
          {recentlyPlayed.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Tracks you play from your local library will appear here.
            </p>
          ) : (
            <div className="space-y-2">
              {recentlyPlayed.slice(0, 5).map((t) => (
                <div key={`rp-${t._id}`} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {t.title}
                    </p>
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                      {t.artist} • {formatDuration(t.durationSeconds)}
                    </p>
                  </div>
                  <GlassButton variant="secondary" size="xs" onClick={() => void playTrack(t, recentlyPlayed)} icon={<Play size={11} fill="currentColor" />}>
                    Play
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard level="regular" className="space-y-3">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Heart size={15} style={{ color: '#ef4444' }} />
            <span>Liked Songs ({liked.length})</span>
          </h2>
          {liked.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Like any imported song to save it to your Liked Songs collection.
            </p>
          ) : (
            <div className="space-y-2">
              {liked.slice(0, 5).map((t) => (
                <div key={`liked-${t._id}`} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {t.title}
                    </p>
                    <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                      {t.artist} • {formatDuration(t.durationSeconds)}
                    </p>
                  </div>
                  <GlassButton variant="secondary" size="xs" onClick={() => void playTrack(t, liked)} icon={<Play size={11} fill="currentColor" />}>
                    Play
                  </GlassButton>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      {/* Playlists */}
      <GlassCard level="regular" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <ListPlus size={16} style={{ color: 'var(--accent)' }} />
            <span>Playlists ({playlists.length})</span>
          </h2>
          <form onSubmit={(e) => void handleCreatePlaylist(e)} className="flex items-center gap-2">
            <input
              type="text"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="New playlist name…"
              className="glass-input px-3 py-1.5 rounded-xl text-xs"
            />
            <GlassButton type="submit" variant="primary" size="xs" loading={creatingPlaylist} icon={<Plus size={12} />}>
              Create Playlist
            </GlassButton>
          </form>
        </div>

        {playlists.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No playlists yet. Create one to organize your imported songs.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {playlists.map((pl) => (
              <div
                key={pl._id}
                className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2"
                style={
                  selectedPlaylistId === pl._id
                    ? { border: '1px solid var(--accent)' }
                    : undefined
                }
              >
                <button
                  type="button"
                  onClick={() => setSelectedPlaylistId(selectedPlaylistId === pl._id ? null : pl._id)}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {pl.name}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {pl.trackIds.length} track(s)
                  </p>
                </button>
                {pl.trackIds.length > 0 && (
                  <GlassButton
                    variant="primary"
                    size="xs"
                    onClick={() => {
                      const byId = new Map(tracks.map((t) => [t._id, t]))
                      const plTracks = pl.trackIds
                        .map((id) => byId.get(id))
                        .filter((t): t is MusicTrackItem => Boolean(t))
                      if (plTracks[0]) void playTrack(plTracks[0], plTracks)
                    }}
                    icon={<Play size={11} fill="currentColor" />}
                  >
                    Play
                  </GlassButton>
                )}
              </div>
            ))}
          </div>
        )}

        {selectedPlaylist && (
          <div className="pt-2 space-y-2" style={{ borderTop: '1px solid var(--border)' }}>
            <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
              {selectedPlaylist.name} — Tracks
            </p>
            {selectedPlaylistTracks.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No tracks in this playlist yet. Use &ldquo;+ Playlist&rdquo; on any track below.
              </p>
            ) : (
              <div className="space-y-1.5">
                {selectedPlaylistTracks.map((t) => (
                  <div key={`pl-${selectedPlaylist._id}-${t._id}`} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-xs truncate" style={{ color: 'var(--text-primary)' }}>
                      {t.title} — {t.artist}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <GlassButton variant="secondary" size="xs" onClick={() => void playTrack(t, selectedPlaylistTracks)}>
                        Play
                      </GlassButton>
                      <GlassButton variant="ghost" size="xs" onClick={() => void handleRemoveFromPlaylist(selectedPlaylist._id, t._id)}>
                        Remove
                      </GlassButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </GlassCard>

      {/* My Music & Recently Added */}
      <GlassCard level="regular" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Music2 size={16} style={{ color: 'var(--accent)' }} />
              <span>My Music ({filteredTracks.length})</span>
            </h2>
            {recentlyAdded.length > 0 && (
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Recently added: {recentlyAdded.slice(0, 3).map((t) => t.title).join(', ')}
              </p>
            )}
          </div>
          <div className="relative w-full sm:w-72">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, artist, album…"
              className="glass-input w-full rounded-xl text-xs pl-9 pr-3 py-2"
            />
          </div>
        </div>

        {loading ? (
          <div className="h-32 rounded-2xl glass animate-pulse" />
        ) : filteredTracks.length === 0 ? (
          <div className="text-center py-8 space-y-2">
            <Music2 size={28} className="mx-auto" style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {tracks.length === 0 ? 'No local music imported yet' : 'No matching tracks found'}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {tracks.length === 0
                ? 'Import MP3, WAV, FLAC, M4A, AAC, or OGG files from your computer. Files stay on your device.'
                : 'Try searching by a different title, artist, or album.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filteredTracks.map((t) => {
              const isYouTube = t.sourceType === 'youtube'
              const hasLocalFile = Boolean(localUrls[t.trackKey])
              const isMissing = !isYouTube && (missingKeys.has(t.trackKey) || !hasLocalFile)
              return (
                <div
                  key={t._id}
                  className="glass-subtle rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isYouTube && t.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={t.thumbnailUrl}
                        alt={t.title}
                        className="w-10 h-10 rounded-xl object-cover shrink-0 bg-black"
                      />
                    ) : (
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
                        style={{ background: t.artworkGradient }}
                      >
                        <Music2 size={16} />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-xs sm:text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                          {t.title}
                        </p>
                        <span
                          className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                          style={{
                            background: isYouTube ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                            color: isYouTube ? 'var(--accent-text)' : 'var(--text-muted)',
                          }}
                        >
                          {isYouTube ? 'YouTube' : 'Local'}
                        </span>
                      </div>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {t.artist} • {t.album}
                        {t.durationSeconds > 0 ? ` • ${formatDuration(t.durationSeconds)}` : ''}
                      </p>
                      {isMissing && (
                        <p className="text-[10px] inline-flex items-center gap-1 mt-0.5" style={{ color: 'var(--warning-text)' }}>
                          <AlertTriangle size={10} /> File not on this device / moved — re-import to play
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={isMissing}
                      onClick={() => void playTrack(t, filteredTracks)}
                      icon={<Play size={11} fill="currentColor" />}
                    >
                      Play
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={isMissing}
                      onClick={() => addToQueue(t)}
                    >
                      Queue
                    </GlassButton>
                    <GlassButton
                      variant="ghost"
                      size="xs"
                      onClick={() => void toggleLike(t)}
                      aria-label={t.isLiked ? 'Unlike' : 'Like'}
                    >
                      <Heart size={13} fill={t.isLiked ? '#ef4444' : 'none'} style={{ color: t.isLiked ? '#ef4444' : 'var(--text-muted)' }} />
                    </GlassButton>
                    {playlists.length > 0 && (
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          if (e.target.value) {
                            void handleAddToPlaylist(e.target.value, t._id)
                            e.target.value = ''
                          }
                        }}
                        aria-label="Add to playlist"
                        className="glass-input px-2 py-1 rounded-lg text-[11px]"
                      >
                        <option value="">+ Playlist</option>
                        {playlists.map((pl) => (
                          <option key={pl._id} value={pl._id}>
                            {pl.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <GlassButton
                      variant="ghost"
                      size="xs"
                      onClick={() => void handleRemoveTrack(t)}
                      icon={<Trash2 size={12} />}
                      aria-label={`Remove ${t.title}`}
                    >
                      Remove
                    </GlassButton>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </GlassCard>
    </div>
  )
}
