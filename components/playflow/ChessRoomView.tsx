'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  DoorClosed,
  Flag,
  Handshake,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  OctagonX,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Trophy,
  UserPlus,
  UserX,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { ChessBoard } from '@/components/playflow/ChessBoard'
import { SpectatorBanner, SpectatorCountBadge } from '@/components/playflow/SpectatorBanner'
import { AutoRestartBanner } from '@/components/playflow/AutoRestartBanner'
import {
  RoomParticipantsPanel,
  type RoomSettingsPayload,
  type RoomSpectatorItem,
} from '@/components/playflow/RoomParticipantsPanel'
import {
  CHESS_TIME_CONTROLS,
  computeChessClockSnapshot,
  type ChessGameState,
  type ChessSide,
} from '@/lib/playflow/chessEngine'
import { playFlowSounds } from '@/lib/playflow/sounds'

export interface ChessRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: string
  chessSide?: ChessSide
  isAi: boolean
  ready: boolean
  connected: boolean
}

export interface ChessRoomData {
  _id: string
  gameType: 'chess'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber: number
  timeControl?: string
  players: ChessRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: ChessGameState
  stateVersion: number
  startedAt: string | null
  endedBy?: string | null
  terminationReason?: string | null
  pausedByHostDisconnect?: boolean
  roundId?: string | null
  autoRestartAt?: string | null
  autoRestartCancelled?: boolean
  serverNow?: number | null
}

interface FriendOption {
  userId: string
  name: string
  publicId: string
}

const CAPTURED_SYMBOL: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
}

function formatClock(ms: number | null): string {
  if (ms === null) return '∞'
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function formatReasonLabel(reason: string | null): string {
  switch (reason) {
    case 'checkmate':
      return 'by Checkmate'
    case 'resignation':
      return 'by Resignation'
    case 'draw_agreement':
      return 'by Mutual Agreement'
    case 'stalemate':
      return 'by Stalemate'
    case 'repetition':
      return 'by Threefold Repetition'
    case 'fifty_move':
      return 'by 50-Move Rule'
    case 'insufficient_material':
      return 'by Insufficient Material'
    case 'timeout':
      return 'on Time'
    case 'ended_by_host':
      return 'Ended by Host'
    default:
      return ''
  }
}

export function ChessRoomView({
  initialRoom,
  myUserId,
}: {
  initialRoom: ChessRoomData
  myUserId: string
}) {
  const router = useRouter()
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<ChessRoomData>(initialRoom)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [aiThinking, setAiThinking] = useState(false)
  const [clockTick, setClockTick] = useState(() => Date.now())

  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [endMatchConfirmOpen, setEndMatchConfirmOpen] = useState(false)
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false)
  const [closeBusy, setCloseBusy] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendOption[]>([])
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set())

  const containerRef = useRef<HTMLDivElement | null>(null)
  const lastVersionRef = useRef(initialRoom.stateVersion ?? 1)

  const applyIncoming = useCallback((incoming: ChessRoomData) => {
    if (!incoming) return
    setRoom((prev) => {
      if (incoming.stateVersion < lastVersionRef.current && incoming.matchNumber === prev.matchNumber) {
        return prev
      }
      lastVersionRef.current = incoming.stateVersion
      return incoming
    })
  }, [])

  // Real-time SSE + polling fallback
  useEffect(() => {
    if (!room?._id || room.status === 'closed' || room.status === 'expired') return

    const es = new EventSource(`/api/playflow/rooms/${room._id}/stream`)
    const onEvt = (ev: Event) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.room) applyIncoming(d.room)
        if (ev.type === 'move') playFlowSounds.move(soundEnabled)
        if (ev.type === 'match-finished') playFlowSounds.win(soundEnabled)
        if (ev.type === 'match-started') playFlowSounds.notify(soundEnabled)
        if (ev.type === 'match-ended-by-host') info('Match Ended by Host')
        if (ev.type === 'room-closed') {
          info('This room has been closed by the host.')
          setCloseRoomConfirmOpen(false)
          setEndMatchConfirmOpen(false)
          setTimeout(() => router.replace('/playflow/chess'), 700)
        }
        if (ev.type === 'player-kicked' && d.targetUserId === myUserId) {
          error('You were removed from the lobby by the host.')
          router.replace('/playflow/chess')
        }
      } catch {
        // ignore
      }
    }

    for (const evtName of [
      'connected',
      'state',
      'move',
      'player-joined',
      'player-ready',
      'player-kicked',
      'match-started',
      'match-finished',
      'match-ended-by-host',
      'room-closed',
      'rematch',
      'spectator-joined',
      'spectator-left',
      'spectator-requested',
      'spectator-approved',
      'spectator-rejected',
      'spectator-removed',
      'promotion-requested',
      'role-changed',
      'room-settings-updated',
    ]) {
      es.addEventListener(evtName, onEvt)
    }

    const heartbeat = setInterval(() => {
      void fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'heartbeat' }),
      }).catch(() => {})
    }, 10000)

    const syncTimer = setInterval(async () => {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      if (d.room) applyIncoming(d.room)
    }, 3500)

    return () => {
      es.close()
      clearInterval(heartbeat)
      clearInterval(syncTimer)
    }
  }, [room?._id, room.status, soundEnabled, myUserId, applyIncoming, router, error, info])

  // 250ms UI clock tick
  useEffect(() => {
    if (room.status !== 'playing' || room.pausedByHostDisconnect) return
    const t = setInterval(() => setClockTick(Date.now()), 250)
    return () => clearInterval(t)
  }, [room.status, room.pausedByHostDisconnect])

  // AI turn trigger
  useEffect(() => {
    if (room.status !== 'playing' || room.gameState.phase !== 'playing' || room.pausedByHostDisconnect) return
    if (room.hostId !== myUserId) return

    const aiPlayer = room.players.find((p) => p.isAi)
    if (!aiPlayer) return
    const aiSide: ChessSide = aiPlayer.chessSide ?? 'b'
    if (room.gameState.turn !== aiSide) return

    setAiThinking(true)
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'chess_ai_step', expectedVersion: room.stateVersion }),
        })
        if (res.ok) {
          const d = await res.json()
          if (d.room) applyIncoming(d.room)
          playFlowSounds.move(soundEnabled)
        }
      } finally {
        setAiThinking(false)
      }
    }, 450)

    return () => {
      clearTimeout(timer)
      setAiThinking(false)
    }
  }, [room, myUserId, soundEnabled, applyIncoming])

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  async function toggleFullscreen() {
    if (!containerRef.current) return
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {})
    else await containerRef.current.requestFullscreen?.().catch(() => {})
  }

  async function sendChessAction(payload: Record<string, unknown>) {
    if (actionBusy) return
    setActionBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, expectedVersion: room.stateVersion }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Action failed.')
        if (d.room) applyIncoming(d.room)
        return
      }
      if (d.room) applyIncoming(d.room)
      if (payload.type === 'chess_move') playFlowSounds.move(soundEnabled)
    } finally {
      setActionBusy(false)
    }
  }

  async function handlePatch(
    action: 'ready' | 'start' | 'rematch' | 'leave' | 'end_match' | 'close_room' | 'kick_player',
    ready?: boolean,
    targetUserId?: string,
  ) {
    if (action === 'close_room') setCloseBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(typeof ready === 'boolean' ? { ready } : {}),
          ...(targetUserId ? { targetUserId } : {}),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Action failed.')
        return
      }
      if (action === 'leave') {
        router.push('/playflow/chess')
        return
      }
      if (action === 'end_match') {
        setEndMatchConfirmOpen(false)
        info('Match Ended by Host')
      }
      if (action === 'close_room') {
        setCloseRoomConfirmOpen(false)
        success(d.message || 'Room closed successfully.')
        if (d.room) applyIncoming(d.room)
        setTimeout(() => router.replace('/playflow/chess'), 600)
        return
      }
      if (d.room) applyIncoming(d.room)
    } finally {
      if (action === 'close_room') setCloseBusy(false)
    }
  }

  async function openInviteModal() {
    setInviteOpen(true)
    const res = await fetch('/api/entertainment/friends', { cache: 'no-store' })
    if (res.ok) {
      const d = await res.json()
      setFriends(d.friends ?? [])
    }
  }

  async function inviteFriend(inviteeId: string) {
    const res = await fetch('/api/playflow/invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId: room._id, inviteeId }),
    })
    const d = await res.json().catch(() => ({}))
    if (res.ok) {
      setInvitedIds((prev) => new Set(prev).add(inviteeId))
      success('Chess invitation sent!')
    } else {
      error(d.error || 'Could not invite friend.')
    }
  }

  const myPlayer = room.players.find((p) => p.userId === myUserId) ?? null
  const isSpectator = !myPlayer
  const isHost = !isSpectator && room.hostId === myUserId
  const mySide: ChessSide | null = myPlayer ? (myPlayer.chessSide ?? (myPlayer.color === 'red' ? 'w' : 'b')) : null
  const whitePlayer = room.players.find((p) => (p.chessSide ?? (p.color === 'red' ? 'w' : 'b')) === 'w') ?? null
  const blackPlayer = room.players.find((p) => (p.chessSide ?? (p.color === 'red' ? 'w' : 'b')) === 'b') ?? null

  const baseOrientation: ChessSide = mySide ?? 'w'
  const orientation: ChessSide = flipped ? (baseOrientation === 'w' ? 'b' : 'w') : baseOrientation
  const topPlayer = orientation === 'w' ? blackPlayer : whitePlayer
  const bottomPlayer = orientation === 'w' ? whitePlayer : blackPlayer
  const topSide: ChessSide = orientation === 'w' ? 'b' : 'w'
  const bottomSide: ChessSide = orientation === 'w' ? 'w' : 'b'

  const clockSnap = computeChessClockSnapshot(room.gameState, clockTick)
  const isPausedByHost = Boolean(room.pausedByHostDisconnect) && room.status === 'playing'
  const endedByHost = room.status === 'finished' && room.terminationReason === 'ended_by_host'
  const tcLabel = CHESS_TIME_CONTROLS[room.gameState.timeControl]?.label ?? 'Blitz'

  const movePairs: Array<{ num: number; white?: string; black?: string }> = []
  const moves = room.gameState.moves ?? []
  for (let i = 0; i < moves.length; i += 2) {
    movePairs.push({
      num: Math.floor(i / 2) + 1,
      white: moves[i]?.san,
      black: moves[i + 1]?.san,
    })
  }

  return (
    <div
      ref={containerRef}
      className={`space-y-4 ${isFullscreen ? 'bg-slate-50 p-4 sm:p-6 overflow-y-auto h-screen' : ''}`}
    >
      {/* Header Bar */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Crown size={18} className="text-indigo-600 shrink-0" />
            <h1 className="text-lg font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {room.name}
            </h1>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(room.roomCode)
                info('Room code copied!')
              }}
              className="glass-subtle px-2.5 py-0.5 rounded-full text-xs font-mono font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              {room.roomCode} <Copy size={11} />
            </button>
            <SpectatorCountBadge count={room.spectatorCount ?? room.spectators?.length ?? 0} />
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Chess Arena • {tcLabel} • Match #{room.matchNumber}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setFlipped((f) => !f)}
            icon={<RefreshCw size={13} />}
          >
            Flip
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setSoundEnabled((s) => !s)}
            icon={soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          >
            {soundEnabled ? 'Sound' : 'Muted'}
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => void toggleFullscreen()}
            icon={isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          >
            {isFullscreen ? 'Exit' : 'Fullscreen'}
          </GlassButton>
          {!isSpectator && room.status === 'waiting' && room.mode === 'friends' && (
            <GlassButton variant="secondary" size="xs" onClick={() => void openInviteModal()} icon={<UserPlus size={14} />}>
              Invite
            </GlassButton>
          )}
          {isHost && room.status === 'playing' && (
            <GlassButton variant="danger" size="xs" onClick={() => setEndMatchConfirmOpen(true)} icon={<OctagonX size={14} />}>
              End Game
            </GlassButton>
          )}
          {isHost && room.status !== 'closed' && room.status !== 'expired' && (
            <GlassButton variant="secondary" size="xs" onClick={() => setCloseRoomConfirmOpen(true)} icon={<DoorClosed size={14} />}>
              Close Room
            </GlassButton>
          )}
          {!isHost && !isSpectator && room.status !== 'closed' && (
            <GlassButton variant="danger" size="xs" onClick={() => setLeaveConfirmOpen(true)} icon={<LogOut size={14} />}>
              Leave Game
            </GlassButton>
          )}
        </div>
      </GlassCard>

      {isSpectator && room.status !== 'closed' && room.status !== 'expired' && (
        <SpectatorBanner
          spectatorCount={room.spectatorCount ?? room.spectators?.length ?? 0}
          onLeave={() => void handlePatch('leave')}
          leaving={actionBusy}
        />
      )}

      {!isFullscreen && room.status !== 'closed' && room.status !== 'expired' && (
        <RoomParticipantsPanel
          roomId={room._id}
          status={room.status}
          hostId={room.hostId}
          myUserId={myUserId}
          maxPlayers={room.maxPlayers}
          gameType={room.gameType}
          players={room.players}
          spectators={room.spectators}
          pendingSpectators={room.pendingSpectators}
          promotionRequests={room.promotionRequests}
          settings={room.settings}
          onRoomUpdated={(nextRoom) => applyIncoming(nextRoom as ChessRoomData)}
        />
      )}

      {isPausedByHost && (
        <GlassCard level="elevated" padding="sm" className="border-amber-300 bg-amber-50/80 flex items-center gap-2 text-xs font-medium text-amber-900">
          <PauseCircle size={16} className="shrink-0 text-amber-600" />
          <span>Host disconnected — match is paused until the host reconnects.</span>
        </GlassCard>
      )}

      {room.status === 'closed' && (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <DoorClosed size={36} className="mx-auto text-slate-400" />
          <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
            Room Closed by Host
          </h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            This chess room has been closed.
          </p>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/chess')}>
            Back to Chess Arena
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard level="elevated" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Waiting for Opponent ({room.players.length}/2)
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Share code <strong className="font-mono">{room.roomCode}</strong>. Both players must be ready to start.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {myPlayer && !isHost && (
                <GlassButton
                  variant={myPlayer.ready ? 'success' : 'primary'}
                  size="sm"
                  onClick={() => void handlePatch('ready', !myPlayer.ready)}
                  icon={<CheckCircle2 size={14} />}
                >
                  {myPlayer.ready ? 'Ready!' : 'Mark Ready'}
                </GlassButton>
              )}
              {isHost && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={room.players.length < 2}
                  onClick={() => void handlePatch('start')}
                  icon={<Play size={14} fill="currentColor" />}
                >
                  Start Match
                </GlassButton>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {room.players.map((p) => {
              const side = p.chessSide ?? (p.color === 'red' ? 'w' : 'b')
              return (
                <div key={p.membershipId || p.userId} className="glass-subtle rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`h-4 w-4 rounded-full border shrink-0 ${
                        side === 'w' ? 'bg-white border-slate-400' : 'bg-slate-900 border-slate-700'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {p.name}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {side === 'w' ? 'White' : 'Black'} {p.userId === room.hostId ? '• Host' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      {p.ready ? 'Ready' : 'Waiting'}
                    </span>
                    {isHost && p.userId !== myUserId && (
                      <button
                        type="button"
                        aria-label={`Remove ${p.name}`}
                        onClick={() => void handlePatch('kick_player', undefined, p.userId)}
                        className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                      >
                        <UserX size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </GlassCard>
      )}

      {/* Main Board & Controls */}
      {room.status !== 'closed' && room.status !== 'expired' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
          <div className="xl:col-span-2 space-y-2.5">
            {/* Top Player Bar */}
            <div className="glass-subtle rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className={`h-3.5 w-3.5 rounded-full border shrink-0 ${topSide === 'w' ? 'bg-white border-slate-400' : 'bg-slate-900 border-slate-700'}`} />
                <span className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  {topPlayer?.name || (topSide === 'w' ? 'White' : 'Black')}
                </span>
                {aiThinking && topPlayer?.isAi && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-indigo-600 font-medium">
                    <Loader2 size={12} className="animate-spin" /> Thinking…
                  </span>
                )}
                <span className="text-xs text-slate-500">
                  {(room.gameState.captured?.[topSide] ?? []).map((p, idx) => (
                    <span key={`${p}-${idx}`}>{CAPTURED_SYMBOL[p] ?? p}</span>
                  ))}
                </span>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-sm font-bold ${
                  room.status === 'playing' && room.gameState.turn === topSide
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white/80 text-slate-700'
                }`}
              >
                <Clock size={13} />
                {formatClock(clockSnap[topSide])}
              </div>
            </div>

            {/* Chessboard */}
            <ChessBoard
              fen={room.gameState.fen}
              mySide={mySide}
              orientation={orientation}
              disabled={room.status !== 'playing' || isPausedByHost || actionBusy || aiThinking}
              lastMove={room.gameState.lastMove}
              onMove={(move) => void sendChessAction({ type: 'chess_move', ...move })}
            />

            {/* Bottom Player Bar */}
            <div className="glass-subtle rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className={`h-3.5 w-3.5 rounded-full border shrink-0 ${bottomSide === 'w' ? 'bg-white border-slate-400' : 'bg-slate-900 border-slate-700'}`} />
                <span className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  {bottomPlayer?.name || (bottomSide === 'w' ? 'White' : 'Black')}
                </span>
                <span className="text-xs text-slate-500">
                  {(room.gameState.captured?.[bottomSide] ?? []).map((p, idx) => (
                    <span key={`${p}-${idx}`}>{CAPTURED_SYMBOL[p] ?? p}</span>
                  ))}
                </span>
              </div>
              <div
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1 font-mono text-sm font-bold ${
                  room.status === 'playing' && room.gameState.turn === bottomSide
                    ? 'bg-indigo-600 text-white'
                    : 'bg-white/80 text-slate-700'
                }`}
              >
                <Clock size={13} />
                {formatClock(clockSnap[bottomSide])}
              </div>
            </div>
          </div>

          {/* Right Sidebar: Status, Controls, Move History */}
          <div className="space-y-4">
            <GlassCard level="elevated" className="space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Match Status
              </p>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                {room.gameState.lastEvent}
              </p>

              {/* Incoming Draw Offer */}
              {room.status === 'playing' &&
                room.gameState.drawOfferBy &&
                mySide &&
                room.gameState.drawOfferBy !== mySide && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                    <p className="text-xs font-semibold text-amber-900">Opponent offered a draw.</p>
                    <div className="flex gap-2">
                      <GlassButton variant="success" size="xs" onClick={() => void sendChessAction({ type: 'chess_accept_draw' })}>
                        Accept Draw
                      </GlassButton>
                      <GlassButton variant="secondary" size="xs" onClick={() => void sendChessAction({ type: 'chess_decline_draw' })}>
                        Decline
                      </GlassButton>
                    </div>
                  </div>
                )}

              {room.status === 'playing' && myPlayer && (
                <div className="grid grid-cols-2 gap-2">
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    disabled={Boolean(room.gameState.drawOfferBy)}
                    onClick={() => void sendChessAction({ type: 'chess_offer_draw' })}
                    icon={<Handshake size={14} />}
                  >
                    {room.gameState.drawOfferBy === mySide ? 'Draw Offered' : 'Offer Draw'}
                  </GlassButton>
                  <GlassButton
                    variant="danger"
                    size="xs"
                    onClick={() => void sendChessAction({ type: 'chess_resign' })}
                    icon={<Flag size={14} />}
                  >
                    Resign
                  </GlassButton>
                  {clockSnap.expiredSide && clockSnap.expiredSide !== mySide && (
                    <GlassButton
                      variant="primary"
                      size="xs"
                      className="col-span-2"
                      onClick={() => void sendChessAction({ type: 'chess_claim_timeout' })}
                    >
                      Claim Timeout Victory
                    </GlassButton>
                  )}
                </div>
              )}
            </GlassCard>

            {/* Results Card */}
            {room.status === 'finished' && (
              <GlassCard level="elevated" className="space-y-3 text-center">
                {endedByHost ? (
                  <>
                    <OctagonX size={32} className="mx-auto text-rose-500" />
                    <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                      Match Ended by Host
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      No rating points or wins/losses were awarded.
                    </p>
                  </>
                ) : (
                  <>
                    <Trophy size={32} className="mx-auto text-amber-500" />
                    <h3 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                      {room.gameState.isDraw
                        ? 'Match Drawn'
                        : `${room.gameState.winnerSide === 'w' ? whitePlayer?.name || 'White' : blackPlayer?.name || 'Black'} Wins!`}
                    </h3>
                    <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {formatReasonLabel(room.gameState.resultReason)} • {moves.length} half-moves
                    </p>
                  </>
                )}
                <div className="flex flex-col gap-2">
                  <AutoRestartBanner
                    autoRestartAt={room.autoRestartAt}
                    serverNow={room.serverNow}
                    autoRestartCancelled={room.autoRestartCancelled}
                    pausedByHostDisconnect={room.pausedByHostDisconnect}
                    terminationReason={room.terminationReason}
                    isSpectator={isSpectator}
                    startLabel="Start Now (Swap Sides)"
                    onStartNow={() => void handlePatch('rematch')}
                    onSyncNow={() => {
                      void fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
                        .then((r) => r.json())
                        .then((d) => { if (d?.room) setRoom(d.room) })
                        .catch(() => {})
                    }}
                  />
                  <GlassButton variant="secondary" fullWidth onClick={() => router.push('/playflow/chess')}>
                    Return to Chess Arena
                  </GlassButton>
                </div>
              </GlassCard>
            )}

            {/* Move History */}
            <GlassCard level="regular" padding="sm" className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Move History ({moves.length})
              </h3>
              <div className="max-h-60 overflow-y-auto space-y-1 text-xs font-mono">
                {movePairs.length === 0 ? (
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    No moves yet.
                  </p>
                ) : (
                  movePairs.map((pair) => (
                    <div key={pair.num} className="grid grid-cols-5 gap-1 rounded-lg px-2 py-1 glass-subtle">
                      <span className="text-slate-400">{pair.num}.</span>
                      <span className="col-span-2 font-semibold text-slate-900">{pair.white || ''}</span>
                      <span className="col-span-2 font-semibold text-slate-700">{pair.black || ''}</span>
                    </div>
                  ))
                )}
              </div>
            </GlassCard>
          </div>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-md space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>Invite Friends to Chess Arena</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1 cursor-pointer">
                <X size={16} />
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto space-y-2">
              {friends.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No accepted friends found yet.</p>
              ) : (
                friends.map((f) => (
                  <div key={f.userId} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{f.name}</span>
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={invitedIds.has(f.userId)}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      {invitedIds.has(f.userId) ? 'Invited' : 'Invite'}
                    </GlassButton>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
        </div>
      )}

      {/* Leave Confirmation */}
      {leaveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Leave Chess Arena?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              {room.status === 'playing' ? 'You can rejoin while the match is active.' : 'You will exit the waiting lobby.'}
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeaveConfirmOpen(false)}>Stay</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('leave')}>Leave Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Host End Match Modal */}
      {endMatchConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>End Active Match?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>Are you sure you want to end this match for everyone?</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndMatchConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('end_match')}>End Match</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Host Close Room Modal */}
      {closeRoomConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true">
          <GlassCard level="elevated" className="w-full max-w-sm space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Close Room?</h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Closing this room will notify all participants, stop any active match, and prevent new players from joining.
            </p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" disabled={closeBusy} onClick={() => setCloseRoomConfirmOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="danger" size="sm" loading={closeBusy} disabled={closeBusy} onClick={() => void handlePatch('close_room')}>Close Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
