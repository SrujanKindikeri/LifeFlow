'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ArrowLeft,
  ArrowRightLeft,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Crown,
  Dices,
  Gavel,
  Home,
  Landmark,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Timer,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { SpectatorBanner, SpectatorCountBadge } from '@/components/playflow/SpectatorBanner'
import { AutoRestartBanner } from '@/components/playflow/AutoRestartBanner'
import {
  RoomParticipantsPanel,
  type RoomSettingsPayload,
  type RoomSpectatorItem,
} from '@/components/playflow/RoomParticipantsPanel'
import {
  GROUP_COLORS,
  TYCOON_BOARD_SPACES,
  TYCOON_TOKENS,
  type TycoonBoardSpace,
} from '@/lib/playflow/propertyTycoonBoard'
import type { TycoonGameState } from '@/lib/playflow/propertyTycoonEngine'

export interface TycoonRoomPlayer {
  membershipId?: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: string
  isAi: boolean
  aiDifficulty?: 'easy' | 'medium' | 'hard'
  ready: boolean
  connected: boolean
}

export interface TycoonRoomData {
  _id: string
  gameType: 'property_tycoon'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber?: number
  players: TycoonRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: TycoonGameState
  stateVersion: number
  turnDeadlineAt: string | null
  terminationReason?: string | null
  roundId?: string | null
  autoRestartAt?: string | null
  autoRestartCancelled?: boolean
  serverNow?: number | null
}

interface FriendItem {
  userId: string
  name: string
  publicId: string
}

function getSpaceGridPos(index: number): { col: number; row: number } {
  if (index === 0) return { col: 11, row: 11 }
  if (index >= 1 && index <= 9) return { col: 11 - index, row: 11 }
  if (index === 10) return { col: 1, row: 11 }
  if (index >= 11 && index <= 19) return { col: 1, row: 11 - (index - 10) }
  if (index === 20) return { col: 1, row: 1 }
  if (index >= 21 && index <= 29) return { col: 1 + (index - 20), row: 1 }
  if (index === 30) return { col: 11, row: 1 }
  return { col: 11, row: 1 + (index - 30) }
}

export function PropertyTycoonRoomView({
  initialRoom,
  myUserId,
  initialIsHost,
}: {
  initialRoom: TycoonRoomData
  myUserId: string
  initialIsHost: boolean
}) {
  const router = useRouter()
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<TycoonRoomData>(initialRoom)
  const [busy, setBusy] = useState(false)
  const [selectedSpace, setSelectedSpace] = useState<number>(1)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [copiedCode, setCopiedCode] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [bidAmount, setBidAmount] = useState<number>(10)

  // Trade modal state
  const [tradeOpen, setTradeOpen] = useState(false)
  const [tradeTargetId, setTradeTargetId] = useState<string>('')
  const [offerCash, setOfferCash] = useState(0)
  const [requestCash, setRequestCash] = useState(0)
  const [offerProps, setOfferProps] = useState<number[]>([])
  const [requestProps, setRequestProps] = useState<number[]>([])

  // Invite & host dialogs
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<FriendItem[]>([])
  const [loadingFriends, setLoadingFriends] = useState(false)
  const [invitingId, setInvitingId] = useState<string | null>(null)
  const [endDialogOpen, setEndDialogOpen] = useState(false)
  const [closeDialogOpen, setCloseDialogOpen] = useState(false)
  const [leavingOpen, setLeavingOpen] = useState(false)
  const [tradingExpanded, setTradingExpanded] = useState(false)
  const [ledgerExpanded, setLedgerExpanded] = useState(false)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const fsBusyRef = useRef(false)
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)

  const playTone = useCallback(
    (freq: number, dur = 0.08) => {
      if (!soundEnabled) return
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctx) return
        if (!audioCtxRef.current) audioCtxRef.current = new Ctx()
        const ctx = audioCtxRef.current
        if (ctx.state === 'suspended') void ctx.resume()
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.value = freq
        gain.gain.value = 0.04
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start()
        osc.stop(ctx.currentTime + dur)
      } catch {
        // ignore
      }
    },
    [soundEnabled],
  )

  const isSpectator = !room.players.some((p) => p.userId === myUserId)
  const isHost = !isSpectator && (room.hostId === myUserId || initialIsHost)
  const gs = room.gameState
  const currentTurnUserId = gs.playerOrder?.[gs.turnIndex] ?? null
  const isMyTurn =
    !isSpectator &&
    room.status === 'playing' &&
    gs.phase === 'playing' &&
    currentTurnUserId === myUserId
  const myState = gs.players?.[myUserId]

  useEffect(() => {
    if (gs.auction) {
      setBidAmount(gs.auction.highestBid + 10)
    }
  }, [gs.auction])

  useEffect(() => {
    if (!room.turnDeadlineAt || room.status !== 'playing' || !gs.rules?.turnTimerSeconds) {
      setSecondsLeft(null)
      return
    }
    const update = () => {
      setSecondsLeft(
        Math.max(0, Math.ceil((new Date(room.turnDeadlineAt!).getTime() - Date.now()) / 1000)),
      )
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [room.turnDeadlineAt, room.status, gs.rules?.turnTimerSeconds])

  // SSE subscription + heartbeat
  useEffect(() => {
    if (room.status === 'closed' || room.status === 'expired') return
    const es = new EventSource(`/api/playflow/rooms/${room._id}/stream`)

    const onUpdate = (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data)
        if (d?.room) {
          setRoom(d.room)
          playTone(540, 0.05)
        }
      } catch {
        // ignore
      }
    }
    const onClosed = (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data)
        if (d?.room) setRoom(d.room)
      } catch {
        // ignore
      }
      info('This room was closed by the host.')
    }
    const onKicked = (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data)
        if (d?.targetUserId === myUserId) {
          error('You were removed from the lobby.')
          router.push('/playflow/tycoon')
          return
        }
        if (d?.room) setRoom(d.room)
      } catch {
        // ignore
      }
    }

    const onSpectatorUpdate = (ev: MessageEvent) => {
      try {
        const d = JSON.parse(ev.data)
        if (d?.room) setRoom(d.room)
      } catch {
        // ignore
      }
    }

    es.addEventListener('connected', onUpdate)
    es.addEventListener('state', onUpdate)
    es.addEventListener('move', onUpdate)
    es.addEventListener('player-joined', onUpdate)
    es.addEventListener('player-ready', onUpdate)
    es.addEventListener('match-started', onUpdate)
    es.addEventListener('match-finished', onUpdate)
    es.addEventListener('match-ended-by-host', onUpdate)
    es.addEventListener('rematch', onUpdate)
    es.addEventListener('spectator-joined', onSpectatorUpdate)
    es.addEventListener('spectator-left', onSpectatorUpdate)
    es.addEventListener('spectator-requested', onSpectatorUpdate)
    es.addEventListener('spectator-approved', onSpectatorUpdate)
    es.addEventListener('spectator-rejected', onSpectatorUpdate)
    es.addEventListener('spectator-removed', onSpectatorUpdate)
    es.addEventListener('promotion-requested', onSpectatorUpdate)
    es.addEventListener('role-changed', onSpectatorUpdate)
    es.addEventListener('room-settings-updated', onSpectatorUpdate)
    es.addEventListener('room-closed', onClosed)
    es.addEventListener('player-kicked', onKicked)

    const hb = setInterval(() => {
      void fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'heartbeat' }),
      })
    }, 15_000)

    return () => {
      es.close()
      clearInterval(hb)
    }
  }, [room._id, room.status, myUserId, playTone, info, error, router])

  // Solo AI turn & AI auction trigger
  useEffect(() => {
    if (aiTimerRef.current) {
      clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
    }
    if (room.status !== 'playing' || gs.phase !== 'playing') return
    const turnPlayer = room.players.find((p) => p.userId === currentTurnUserId)
    const hasPendingAuctionAi =
      gs.turnPhase === 'awaiting_auction' &&
      gs.auction &&
      room.players.some(
        (p) =>
          p.isAi &&
          !gs.players[p.userId]?.bankrupt &&
          !gs.auction!.passedUserIds.includes(p.userId) &&
          gs.auction!.highestBidderId !== p.userId,
      )
    if (!turnPlayer?.isAi && !hasPendingAuctionAi) return

    aiTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ type: 'tycoon_ai_step', expectedVersion: room.stateVersion }),
        })
        if (res.ok) {
          const d = await res.json()
          if (d.room) {
            setRoom(d.room)
            playTone(460, 0.05)
          }
        }
      } catch {
        // ignore
      }
    }, 650)

    return () => {
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
    }
  }, [
    room._id,
    room.status,
    room.stateVersion,
    room.players,
    gs.phase,
    gs.turnPhase,
    gs.auction,
    gs.players,
    currentTurnUserId,
    playTone,
  ])

  // Fullscreen listeners
  useEffect(() => {
    const syncFs = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null }
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement))
    }
    document.addEventListener('fullscreenchange', syncFs)
    document.addEventListener('webkitfullscreenchange', syncFs)
    return () => {
      document.removeEventListener('fullscreenchange', syncFs)
      document.removeEventListener('webkitfullscreenchange', syncFs)
    }
  }, [])

  async function toggleFullscreen() {
    if (fsBusyRef.current) return
    fsBusyRef.current = true
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null
        webkitExitFullscreen?: () => Promise<void>
      }
      const el = containerRef.current as (HTMLDivElement & {
        webkitRequestFullscreen?: () => Promise<void>
      }) | null
      if (!doc.fullscreenElement && !doc.webkitFullscreenElement) {
        if (el?.requestFullscreen) await el.requestFullscreen()
        else if (el?.webkitRequestFullscreen) await el.webkitRequestFullscreen()
        else error('Fullscreen is not supported in this browser.')
      } else {
        if (doc.exitFullscreen) await doc.exitFullscreen()
        else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen()
      }
    } catch {
      error('Could not toggle fullscreen mode.')
    } finally {
      fsBusyRef.current = false
    }
  }

  async function sendAction(payload: Record<string, unknown>) {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ ...payload, expectedVersion: room.stateVersion }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (d.room) setRoom(d.room)
        error(d.error || 'Action failed.')
        return
      }
      if (d.room) {
        setRoom(d.room)
        playTone(620, 0.06)
      }
    } finally {
      setBusy(false)
    }
  }

  async function sendRoomPatch(payload: Record<string, unknown>, onDone?: () => void) {
    if (busy) return
    setBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Request failed.')
        return
      }
      if (d.room) setRoom(d.room)
      onDone?.()
    } finally {
      setBusy(false)
    }
  }

  async function copyRoomCode() {
    try {
      await navigator.clipboard.writeText(room.roomCode)
      setCopiedCode(true)
      success('Room code copied!')
      setTimeout(() => setCopiedCode(false), 2000)
    } catch {
      error('Could not copy room code.')
    }
  }

  async function openInviteModal() {
    setInviteOpen(true)
    setLoadingFriends(true)
    try {
      const res = await fetch('/api/entertainment/friends', { credentials: 'include' })
      if (res.ok) {
        const d = await res.json()
        setFriends(d.friends ?? [])
      }
    } finally {
      setLoadingFriends(false)
    }
  }

  async function inviteFriend(friendId: string) {
    setInvitingId(friendId)
    try {
      const res = await fetch('/api/playflow/invitations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomId: room._id, inviteeId: friendId }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not invite friend.')
        return
      }
      success('Invitation sent!')
    } finally {
      setInvitingId(null)
    }
  }

  const inspectedSpace: TycoonBoardSpace = TYCOON_BOARD_SPACES[selectedSpace] ?? TYCOON_BOARD_SPACES[0]
  const inspectedProp = gs.properties?.[inspectedSpace.index]
  const inspectedOwner = room.players.find((p) => p.userId === inspectedProp?.ownerId)
  const pendingBuySpaceObj =
    gs.pendingBuySpace !== null ? TYCOON_BOARD_SPACES[gs.pendingBuySpace] : null
  const auctionSpaceObj =
    gs.auction ? TYCOON_BOARD_SPACES[gs.auction.spaceIndex] : null
  const incomingTrades = (gs.trades ?? []).filter(
    (t) => t.status === 'pending' && t.toUserId === myUserId,
  )
  const outgoingTrades = (gs.trades ?? []).filter(
    (t) => t.status === 'pending' && t.fromUserId === myUserId,
  )

  const myOwnedIndices = useMemo(
    () =>
      Object.entries(gs.properties ?? {})
        .filter(([, prop]) => prop.ownerId === myUserId && prop.houses === 0)
        .map(([idx]) => Number(idx)),
    [gs.properties, myUserId],
  )
  const targetOwnedIndices = useMemo(
    () =>
      Object.entries(gs.properties ?? {})
        .filter(([, prop]) => prop.ownerId === tradeTargetId && prop.houses === 0)
        .map(([idx]) => Number(idx)),
    [gs.properties, tradeTargetId],
  )

  const winnerPlayer = room.players.find((p) => p.userId === gs.winnerId)
  const me = room.players.find((p) => p.userId === myUserId)

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'relative flex h-screen w-screen flex-col overflow-hidden bg-slate-50 p-3 sm:p-4 m-0'
          : 'space-y-4'
      }
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/90 px-4 py-2.5 shadow-sm backdrop-blur-xl">
        <div className="flex items-center gap-2.5">
          {!isFullscreen && (
            <button
              type="button"
              onClick={() => router.push('/playflow/tycoon')}
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
              aria-label="Back to Property Tycoon"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <Landmark className="h-4 w-4 text-blue-600" />
          <span className="text-sm font-extrabold text-slate-900">Property Tycoon</span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-bold text-slate-700">
            {room.roomCode}
          </span>
          <button
            type="button"
            onClick={() => void copyRoomCode()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
          >
            {copiedCode ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copiedCode ? 'Copied' : 'Copy'}
          </button>
          {secondsLeft !== null && room.status === 'playing' && (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                secondsLeft <= 10 ? 'bg-rose-100 text-rose-700' : 'bg-blue-50 text-blue-700'
              }`}
            >
              <Timer className="h-3 w-3" />
              {secondsLeft}s
            </span>
          )}
          <SpectatorCountBadge count={room.spectatorCount ?? room.spectators?.length ?? 0} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <BookOpen className="h-3.5 w-3.5 text-blue-600" />
            Rules
          </button>
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
            aria-label={soundEnabled ? 'Mute sound' : 'Enable sound'}
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          {!isSpectator && room.status === 'waiting' && room.mode !== 'solo' && (
            <GlassButton variant="secondary" size="xs" onClick={() => void openInviteModal()}>
              <UserPlus className="mr-1 h-3.5 w-3.5" />
              Invite
            </GlassButton>
          )}
          {isHost && room.status === 'playing' && (
            <GlassButton variant="secondary" size="xs" onClick={() => setEndDialogOpen(true)}>
              End Match
            </GlassButton>
          )}
          {isHost && room.status !== 'closed' && (
            <GlassButton variant="secondary" size="xs" onClick={() => setCloseDialogOpen(true)}>
              Close Room
            </GlassButton>
          )}
          {!isHost && !isSpectator && room.status !== 'closed' && (
            <GlassButton variant="secondary" size="xs" onClick={() => setLeavingOpen(true)}>
              <LogOut className="mr-1 h-3.5 w-3.5" />
              Leave
            </GlassButton>
          )}
        </div>
      </div>

      {isSpectator && room.status !== 'closed' && room.status !== 'expired' && (
        <SpectatorBanner
          spectatorCount={room.spectatorCount ?? room.spectators?.length ?? 0}
          onLeave={() => void sendRoomPatch({ action: 'leave' })}
          leaving={busy}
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
          onRoomUpdated={(nextRoom) => setRoom(nextRoom as TycoonRoomData)}
        />
      )}

      {/* Closed / Expired */}
      {(room.status === 'closed' || room.status === 'expired') && (
        <GlassCard className="p-8 text-center space-y-3">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" />
          <h2 className="text-lg font-bold text-slate-900">
            {room.status === 'closed' ? 'Room Closed by Host' : 'Room Expired'}
          </h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/tycoon')}>
            Back to Property Tycoon
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Waiting Lobby</h2>
              <p className="text-xs text-slate-500">
                {room.players.length} / {room.maxPlayers} players seated. All joined players must mark Ready.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {me && !isHost && (
                <GlassButton
                  variant={me.ready ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={busy}
                  onClick={() => void sendRoomPatch({ action: 'ready', ready: !me.ready })}
                >
                  {me.ready ? 'Unready' : 'Mark Ready'}
                </GlassButton>
              )}
              {isHost && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={busy || room.players.length < 2}
                  onClick={() => void sendRoomPatch({ action: 'start' })}
                >
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  Start Match
                </GlassButton>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {room.players.map((p, idx) => {
              const tok = TYCOON_TOKENS[idx % TYCOON_TOKENS.length]
              return (
                <div
                  key={p.membershipId || p.userId}
                  className="flex items-center justify-between rounded-2xl bg-slate-50/90 p-3 shadow-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                      style={{ backgroundColor: tok.color }}
                    >
                      {tok.symbol}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-900 flex items-center gap-1">
                        {p.name}
                        {p.userId === room.hostId && <Crown className="h-3 w-3 text-amber-500" />}
                      </p>
                      <p className="text-[11px] text-slate-500">{p.ready ? 'Ready' : 'Waiting…'}</p>
                    </div>
                  </div>
                  {isHost && p.userId !== myUserId && (
                    <button
                      type="button"
                      onClick={() => void sendRoomPatch({ action: 'kick_player', targetUserId: p.userId })}
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </GlassCard>
      )}

      {/* Main Board + Side Panels */}
      {(room.status === 'playing' || room.status === 'finished') && (
        <div
          className={`grid gap-3 ${
            isFullscreen
              ? 'flex-1 min-h-0 grid-cols-1 lg:grid-cols-[210px_1fr_240px] items-stretch overflow-hidden'
              : 'grid-cols-1 xl:grid-cols-[1fr_270px]'
          }`}
        >
          {/* Fullscreen Left Player Panel */}
          {isFullscreen && (
            <div className="hidden lg:flex flex-col gap-1.5 overflow-y-auto pr-1">
              {room.players.map((p) => {
                const ps = gs.players?.[p.userId]
                const tok = TYCOON_TOKENS.find((t) => t.id === ps?.token) ?? TYCOON_TOKENS[0]
                const isTurn = currentTurnUserId === p.userId
                return (
                  <div
                    key={p.userId}
                    className={`rounded-xl bg-white/95 px-2.5 py-2 shadow-sm ${
                      isTurn ? 'ring-2 ring-blue-500' : ''
                    } ${ps?.bankrupt ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] text-white"
                          style={{ backgroundColor: tok.color }}
                        >
                          {tok.symbol}
                        </span>
                        <span className="truncate text-xs font-bold text-slate-900">{p.name}</span>
                      </div>
                      <span className="text-xs font-extrabold text-emerald-700">
                        ${ps?.cash ?? 0}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Classic 11x11 Square Property Board */}
          <div className="flex items-center justify-center overflow-hidden">
            <div
              className={`grid grid-cols-[1.45fr_repeat(9,1fr)_1.45fr] grid-rows-[1.45fr_repeat(9,1fr)_1.45fr] gap-0.5 rounded-2xl bg-slate-200/90 p-1.5 shadow-md ${
                isFullscreen
                  ? 'h-[min(89vh,92vw)] w-[min(89vh,92vw)] lg:h-[min(89vh,calc(100vw-490px))] lg:w-[min(89vh,calc(100vw-490px))]'
                  : 'w-[min(100%,calc(100vh-140px))] max-w-[960px] aspect-square'
              }`}
            >
              {TYCOON_BOARD_SPACES.map((sp) => {
                const { col, row } = getSpaceGridPos(sp.index)
                const prop = gs.properties?.[sp.index]
                const ownerIdx = prop?.ownerId ? gs.playerOrder.indexOf(prop.ownerId) : -1
                const ownerColor =
                  ownerIdx >= 0 ? TYCOON_TOKENS[ownerIdx % TYCOON_TOKENS.length].color : null
                const tokensHere = room.players.filter(
                  (p) => !gs.players?.[p.userId]?.bankrupt && gs.players?.[p.userId]?.position === sp.index,
                )
                const groupHex = sp.group ? GROUP_COLORS[sp.group].hex : null
                const isSelected = selectedSpace === sp.index

                return (
                  <button
                    key={sp.index}
                    type="button"
                    onClick={() => setSelectedSpace(sp.index)}
                    style={{ gridColumn: col, gridRow: row }}
                    className={`relative flex flex-col justify-between overflow-hidden rounded-md bg-white p-0.5 sm:p-1 text-left transition hover:z-10 hover:ring-2 hover:ring-blue-400 ${
                      isSelected ? 'ring-2 ring-blue-600 z-10' : ''
                    } ${prop?.mortgaged ? 'opacity-60' : ''}`}
                    title={`${sp.name}${sp.price ? ` ($${sp.price})` : ''}`}
                  >
                    {groupHex && (
                      <div className="h-2.5 sm:h-3 w-full shrink-0 rounded-t-sm" style={{ backgroundColor: groupHex }} />
                    )}
                    <div className="px-0.5 pt-0.5">
                      <p className="line-clamp-2 text-[8px] sm:text-[10px] font-bold leading-tight text-slate-900">
                        {sp.name}
                      </p>
                      {sp.price && (
                        <p className="text-[8px] sm:text-[9px] font-semibold text-slate-500">${sp.price}</p>
                      )}
                    </div>

                    {/* Houses / Hotel */}
                    {prop && prop.houses > 0 && (
                      <div className="flex items-center gap-0.5 px-0.5">
                        {prop.houses === 5 ? (
                          <span className="rounded bg-rose-600 px-1 text-[8px] font-black text-white">H</span>
                        ) : (
                          Array.from({ length: prop.houses }).map((_, hi) => (
                            <span key={hi} className="h-2 w-2 rounded-full bg-emerald-600" />
                          ))
                        )}
                      </div>
                    )}

                    {/* Tokens on space */}
                    {tokensHere.length > 0 && (
                      <div className="flex flex-wrap items-center gap-0.5 px-0.5">
                        {tokensHere.map((tp) => {
                          const ps = gs.players?.[tp.userId]
                          const tok = TYCOON_TOKENS.find((t) => t.id === ps?.token) ?? TYCOON_TOKENS[0]
                          return (
                            <span
                              key={tp.userId}
                              className="inline-flex h-4 w-4 sm:h-5 sm:w-5 items-center justify-center rounded-full text-[9px] sm:text-[10px] text-white shadow-sm ring-1 ring-white"
                              style={{ backgroundColor: tok.color }}
                              title={tp.name}
                            >
                              {tok.symbol}
                            </span>
                          )
                        })}
                      </div>
                    )}

                    {/* Ownership bar */}
                    {ownerColor && (
                      <div className="h-1.5 w-full shrink-0 rounded-b-sm" style={{ backgroundColor: ownerColor }} />
                    )}
                  </button>
                )
              })}

              {/* Center Board Hub (cols 2..10, rows 2..10) */}
              <div
                style={{ gridColumn: '2 / 11', gridRow: '2 / 11' }}
                className="flex flex-col items-center justify-between rounded-xl bg-slate-50/95 p-3 sm:p-5 text-center"
              >
                <div className="space-y-1">
                  <p className="text-[11px] font-extrabold uppercase tracking-widest text-blue-600">
                    PlayFlow Property Tycoon
                  </p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900">
                    {room.status === 'finished'
                      ? `${winnerPlayer?.name || 'Winner'} Wins!`
                      : gs.lastAction}
                  </p>
                  {gs.rules.freeParkingJackpot && (
                    <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                      Free Parking Pool: ${gs.freeParkingPool}
                    </span>
                  )}
                </div>

                {/* Dice + Main Turn Controls */}
                <div className="flex flex-col items-center gap-3">
                  {gs.lastDice && (
                    <div className="flex items-center gap-2.5">
                      {gs.lastDice.map((d, i) => (
                        <div
                          key={i}
                          className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-lg font-black text-slate-900 shadow-sm ring-1 ring-slate-200"
                        >
                          {d}
                        </div>
                      ))}
                    </div>
                  )}

                  {room.status === 'playing' && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {isMyTurn && gs.turnPhase === 'awaiting_roll' && (
                        <>
                          <GlassButton
                            variant="primary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void sendAction({ type: 'tycoon_roll' })}
                          >
                            <Dices className="mr-1.5 h-4 w-4" />
                            Roll Dice
                          </GlassButton>
                          {myState?.inJail && (
                            <>
                              <GlassButton
                                variant="secondary"
                                size="sm"
                                disabled={busy || myState.cash < 50}
                                onClick={() => void sendAction({ type: 'tycoon_jail_pay' })}
                              >
                                Pay $50 Bail
                              </GlassButton>
                              {myState.jailFreeCards > 0 && (
                                <GlassButton
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => void sendAction({ type: 'tycoon_jail_use_card' })}
                                >
                                  Use Jail Free Card
                                </GlassButton>
                              )}
                            </>
                          )}
                        </>
                      )}

                      {isMyTurn && gs.turnPhase === 'awaiting_buy' && pendingBuySpaceObj && (
                        <>
                          <GlassButton
                            variant="primary"
                            size="sm"
                            disabled={busy || (myState?.cash ?? 0) < (pendingBuySpaceObj.price ?? 0)}
                            onClick={() => void sendAction({ type: 'tycoon_buy' })}
                          >
                            Buy {pendingBuySpaceObj.name} (${pendingBuySpaceObj.price})
                          </GlassButton>
                          <GlassButton
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void sendAction({ type: 'tycoon_decline' })}
                          >
                            {gs.rules.auctionsEnabled ? 'Send to Auction' : 'Decline'}
                          </GlassButton>
                        </>
                      )}

                      {isMyTurn && gs.turnPhase === 'awaiting_debt' && gs.pendingDebt && (
                        <>
                          <GlassButton
                            variant="primary"
                            size="sm"
                            disabled={busy || (myState?.cash ?? 0) < gs.pendingDebt.amount}
                            onClick={() => void sendAction({ type: 'tycoon_pay_debt' })}
                          >
                            Pay Debt (${gs.pendingDebt.amount})
                          </GlassButton>
                          <GlassButton
                            variant="secondary"
                            size="sm"
                            disabled={busy}
                            onClick={() => void sendAction({ type: 'tycoon_declare_bankruptcy' })}
                          >
                            Declare Bankruptcy
                          </GlassButton>
                        </>
                      )}

                      {isMyTurn && gs.turnPhase === 'awaiting_end_turn' && (
                        <GlassButton
                          variant="primary"
                          size="sm"
                          disabled={busy}
                          onClick={() => void sendAction({ type: 'tycoon_end_turn' })}
                        >
                          End Turn
                        </GlassButton>
                      )}
                    </div>
                  )}

                  {/* Active Auction Box */}
                  {gs.turnPhase === 'awaiting_auction' && gs.auction && auctionSpaceObj && (
                    <div className="w-full max-w-xs rounded-2xl bg-white p-3 shadow-sm ring-1 ring-blue-200 space-y-2">
                      <p className="text-xs font-extrabold text-slate-900 flex items-center justify-center gap-1.5">
                        <Gavel className="h-3.5 w-3.5 text-blue-600" />
                        Auction: {auctionSpaceObj.name}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Highest Bid: <strong>${gs.auction.highestBid}</strong>
                      </p>
                      {!myState?.bankrupt && !gs.auction.passedUserIds.includes(myUserId) && (
                        <div className="flex items-center justify-center gap-1.5">
                          <input
                            type="number"
                            value={bidAmount}
                            onChange={(e) => setBidAmount(Number(e.target.value))}
                            className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold"
                          />
                          <GlassButton
                            variant="primary"
                            size="xs"
                            disabled={busy || (myState?.cash ?? 0) < bidAmount}
                            onClick={() => void sendAction({ type: 'tycoon_auction_bid', amount: bidAmount })}
                          >
                            Bid
                          </GlassButton>
                          <GlassButton
                            variant="secondary"
                            size="xs"
                            disabled={busy}
                            onClick={() => void sendAction({ type: 'tycoon_auction_pass' })}
                          >
                            Pass
                          </GlassButton>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Last Drawn Card */}
                  {gs.lastCard && (
                    <div className="max-w-xs rounded-xl bg-white px-3 py-2 text-[11px] shadow-xs ring-1 ring-slate-200/80">
                      <p className="font-bold text-slate-900">{gs.lastCard.title}</p>
                      <p className="text-slate-600">{gs.lastCard.description}</p>
                    </div>
                  )}
                </div>

                {/* Winner Rematch CTA */}
                {room.status === 'finished' ? (
                  <div className="space-y-2 w-full max-w-xs mx-auto">
                    <Trophy className="h-5 w-5 text-amber-500 mx-auto" />
                    <AutoRestartBanner
                      autoRestartAt={room.autoRestartAt}
                      serverNow={room.serverNow}
                      autoRestartCancelled={room.autoRestartCancelled}
                      terminationReason={room.terminationReason}
                      isSpectator={isSpectator}
                      busy={busy}
                      startLabel="Start Now"
                      onStartNow={() => void sendRoomPatch({ action: 'rematch' })}
                      onSyncNow={() => {
                        void fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
                          .then((r) => r.json())
                          .then((d) => { if (d?.room) setRoom(d.room) })
                          .catch(() => {})
                      }}
                    />
                  </div>
                ) : (
                  <div className="text-[10px] font-medium text-slate-400">
                    Houses left: {gs.availableHouses} · Hotels left: {gs.availableHotels}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Management & Info Sidebar */}
          <div className={`space-y-2.5 ${isFullscreen ? 'overflow-y-auto pr-1' : ''}`}>
            {/* Compact Players List (Normal Mode) */}
            {!isFullscreen && (
              <GlassCard className="p-3 space-y-2">
                <h2 className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  Players ({room.players.length})
                </h2>
                <div className="space-y-1.5">
                  {room.players.map((p) => {
                    const ps = gs.players?.[p.userId]
                    const tok = TYCOON_TOKENS.find((t) => t.id === ps?.token) ?? TYCOON_TOKENS[0]
                    const isTurn = currentTurnUserId === p.userId
                    return (
                      <div
                        key={p.userId}
                        className={`flex items-center justify-between rounded-xl px-2.5 py-1.5 ${
                          isTurn ? 'bg-blue-50 ring-1 ring-blue-400' : 'bg-slate-50'
                        } ${ps?.bankrupt ? 'opacity-50' : ''}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] text-white"
                            style={{ backgroundColor: tok.color }}
                          >
                            {tok.symbol}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-slate-900">{p.name}</p>
                            <p className="text-[10px] text-slate-500">
                              {ps?.bankrupt
                                ? 'Bankrupt'
                                : ps?.inJail
                                  ? 'In Jail'
                                  : isTurn
                                    ? 'Current turn'
                                    : p.connected
                                      ? 'Online'
                                      : 'Offline'}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-extrabold text-emerald-700">${ps?.cash ?? 0}</span>
                      </div>
                    )
                  })}
                </div>
              </GlassCard>
            )}

            {/* Selected Property / Space Inspector */}
            <GlassCard className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold text-slate-900">{inspectedSpace.name}</h3>
                {inspectedSpace.group && (
                  <span
                    className="h-3 w-6 rounded-full"
                    style={{ backgroundColor: GROUP_COLORS[inspectedSpace.group].hex }}
                  />
                )}
              </div>
              {inspectedSpace.price && (
                <div className="text-[11px] text-slate-600 space-y-1">
                  <p>
                    Price: <strong>${inspectedSpace.price}</strong> · Mortgage:{' '}
                    <strong>${inspectedSpace.mortgageValue}</strong>
                  </p>
                  <p>
                    Owner: <strong>{inspectedOwner?.name ?? 'Unowned'}</strong>
                    {inspectedProp?.mortgaged ? ' (Mortgaged)' : ''}
                  </p>
                  {inspectedSpace.rents && (
                    <p>
                      Rents: ${inspectedSpace.rents[0]} / 1H ${inspectedSpace.rents[1]} / 2H $
                      {inspectedSpace.rents[2]} / 3H ${inspectedSpace.rents[3]} / 4H $
                      {inspectedSpace.rents[4]} / Hotel ${inspectedSpace.rents[5]}
                    </p>
                  )}
                </div>
              )}

              {inspectedProp?.ownerId === myUserId && room.status === 'playing' && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {inspectedSpace.type === 'property' && (
                    <>
                      <GlassButton
                        variant="primary"
                        size="xs"
                        disabled={busy}
                        onClick={() => void sendAction({ type: 'tycoon_build', spaceIndex: inspectedSpace.index })}
                      >
                        <Home className="mr-1 h-3 w-3" />
                        Build
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={busy || inspectedProp.houses <= 0}
                        onClick={() => void sendAction({ type: 'tycoon_sell_building', spaceIndex: inspectedSpace.index })}
                      >
                        Sell Bldg
                      </GlassButton>
                    </>
                  )}
                  {!inspectedProp.mortgaged ? (
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={busy || inspectedProp.houses > 0}
                      onClick={() => void sendAction({ type: 'tycoon_mortgage', spaceIndex: inspectedSpace.index })}
                    >
                      Mortgage
                    </GlassButton>
                  ) : (
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={busy}
                      onClick={() => void sendAction({ type: 'tycoon_unmortgage', spaceIndex: inspectedSpace.index })}
                    >
                      Unmortgage
                    </GlassButton>
                  )}
                </div>
              )}
            </GlassCard>

            {/* Collapsible Trading */}
            <GlassCard className="p-3 space-y-2">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setTradingExpanded((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900"
                >
                  {tradingExpanded || incomingTrades.length > 0 ? (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                  )}
                  <ArrowRightLeft className="h-3.5 w-3.5 text-blue-600" />
                  <span>Trading</span>
                  {incomingTrades.length > 0 && (
                    <span className="rounded-full bg-blue-600 px-1.5 py-0.2 text-[10px] text-white">
                      {incomingTrades.length}
                    </span>
                  )}
                </button>
                {room.status === 'playing' && !isSpectator && !myState?.bankrupt && (
                  <GlassButton
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      const firstOpp = room.players.find(
                        (p) => p.userId !== myUserId && !gs.players?.[p.userId]?.bankrupt,
                      )
                      setTradeTargetId(firstOpp?.userId ?? '')
                      setOfferCash(0)
                      setRequestCash(0)
                      setOfferProps([])
                      setRequestProps([])
                      setTradeOpen(true)
                    }}
                  >
                    New
                  </GlassButton>
                )}
              </div>

              {(tradingExpanded || incomingTrades.length > 0) && (
                <div className="space-y-2 pt-1">
                  {incomingTrades.length === 0 && outgoingTrades.length === 0 && (
                    <p className="text-[11px] text-slate-400">No active trade offers.</p>
                  )}
                  {incomingTrades.map((t) => {
                    const fromName = room.players.find((p) => p.userId === t.fromUserId)?.name || 'Player'
                    return (
                      <div key={t.id} className="rounded-xl bg-blue-50/80 p-2.5 text-[11px] space-y-1.5">
                        <p className="font-bold text-slate-900">Offer from {fromName}</p>
                        <p className="text-slate-600">
                          Offers ${t.offerCash} &amp; {t.offerProperties.length} prop(s) for ${t.requestCash} &amp;{' '}
                          {t.requestProperties.length} prop(s).
                        </p>
                        <div className="flex gap-1.5">
                          <GlassButton
                            variant="primary"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void sendAction({
                                type: 'tycoon_trade_respond',
                                tradeId: t.id,
                                tradeDecision: 'accept',
                              })
                            }
                          >
                            Accept
                          </GlassButton>
                          <GlassButton
                            variant="secondary"
                            size="xs"
                            disabled={busy}
                            onClick={() =>
                              void sendAction({
                                type: 'tycoon_trade_respond',
                                tradeId: t.id,
                                tradeDecision: 'reject',
                              })
                            }
                          >
                            Decline
                          </GlassButton>
                        </div>
                      </div>
                    )
                  })}

                  {outgoingTrades.map((t) => (
                    <div key={t.id} className="flex items-center justify-between rounded-xl bg-slate-50 p-2 text-[11px]">
                      <span>Pending outgoing offer</span>
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={busy}
                        onClick={() =>
                          void sendAction({
                            type: 'tycoon_trade_respond',
                            tradeId: t.id,
                            tradeDecision: 'cancel',
                          })
                        }
                      >
                        Cancel
                      </GlassButton>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            {/* Collapsible Ledger */}
            <GlassCard className="p-3 space-y-2">
              <button
                type="button"
                onClick={() => setLedgerExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-xs font-extrabold text-slate-900"
              >
                <span className="flex items-center gap-1.5">
                  {ledgerExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-slate-500" />
                  )}
                  <Building2 className="h-3.5 w-3.5 text-blue-600" />
                  Ledger ({(gs.transactions ?? []).length})
                </span>
              </button>
              {ledgerExpanded && (
                <div className="max-h-36 space-y-1 overflow-y-auto pt-1 text-[11px] text-slate-600">
                  {(gs.transactions ?? []).length === 0 ? (
                    <p className="text-slate-400">No transactions yet.</p>
                  ) : (
                    gs.transactions.slice(0, 12).map((tx) => (
                      <p key={tx.id} className="truncate">
                        · {tx.text}
                      </p>
                    ))
                  )}
                </div>
              )}
            </GlassCard>
          </div>
        </div>
      )}

      {/* Trade Modal */}
      {tradeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Propose Property Trade</h3>
              <button type="button" onClick={() => setTradeOpen(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Trade Partner</label>
              <select
                value={tradeTargetId}
                onChange={(e) => {
                  setTradeTargetId(e.target.value)
                  setRequestProps([])
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
              >
                {room.players
                  .filter((p) => p.userId !== myUserId && !gs.players?.[p.userId]?.bankrupt)
                  .map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name} (${gs.players?.[p.userId]?.cash ?? 0})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-900">You Offer</p>
                <input
                  type="number"
                  min={0}
                  value={offerCash}
                  onChange={(e) => setOfferCash(Math.max(0, Number(e.target.value)))}
                  placeholder="Cash ($)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                />
                <div className="max-h-32 space-y-1 overflow-y-auto text-[11px]">
                  {myOwnedIndices.map((idx) => (
                    <label key={idx} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={offerProps.includes(idx)}
                        onChange={(e) =>
                          setOfferProps((prev) =>
                            e.target.checked ? [...prev, idx] : prev.filter((i) => i !== idx),
                          )
                        }
                      />
                      <span>{TYCOON_BOARD_SPACES[idx].name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-900">You Request</p>
                <input
                  type="number"
                  min={0}
                  value={requestCash}
                  onChange={(e) => setRequestCash(Math.max(0, Number(e.target.value)))}
                  placeholder="Cash ($)"
                  className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
                />
                <div className="max-h-32 space-y-1 overflow-y-auto text-[11px]">
                  {targetOwnedIndices.map((idx) => (
                    <label key={idx} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={requestProps.includes(idx)}
                        onChange={(e) =>
                          setRequestProps((prev) =>
                            e.target.checked ? [...prev, idx] : prev.filter((i) => i !== idx),
                          )
                        }
                      />
                      <span>{TYCOON_BOARD_SPACES[idx].name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setTradeOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                disabled={busy || !tradeTargetId}
                onClick={async () => {
                  await sendAction({
                    type: 'tycoon_trade_propose',
                    trade: {
                      toUserId: tradeTargetId,
                      offerCash,
                      offerProperties: offerProps,
                      offerJailCards: 0,
                      requestCash,
                      requestProperties: requestProps,
                      requestJailCards: 0,
                    },
                  })
                  setTradeOpen(false)
                }}
              >
                Send Offer
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Rules Modal */}
      {rulesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-md max-h-[85vh] overflow-y-auto p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Property Tycoon Rules</h3>
              <button type="button" onClick={() => setRulesOpen(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
              <li>Roll two dice and advance clockwise around all 40 spaces. Passing GO pays ${gs.rules.goSalary}.</li>
              <li>Doubles grant an extra roll; 3 consecutive doubles send you to Jail.</li>
              <li>Buy unowned properties you land on, or decline to trigger an open Auction.</li>
              <li>Own all properties in a color group to charge double base rent and build Houses (up to 4) and Hotels evenly.</li>
              <li>Mortgage unimproved properties for 50% cash; unmortgage for +10% interest.</li>
              <li>Last solvent tycoon standing wins!</li>
            </ul>
            <div className="flex justify-end">
              <GlassButton variant="primary" size="sm" onClick={() => setRulesOpen(false)}>
                Close
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Invite Friends Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-600" />
                Invite PlayFlow Friends
              </h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1 text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            {loadingFriends ? (
              <div className="py-6 text-center text-xs text-slate-500">
                <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-blue-600" />
                Loading friends…
              </div>
            ) : friends.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No friends found. Share room code <strong>{room.roomCode}</strong>!
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {friends.map((f) => (
                  <div key={f.userId} className="flex items-center justify-between rounded-xl bg-slate-50 p-2.5">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{f.name}</p>
                      <p className="text-[11px] text-slate-500">{f.publicId}</p>
                    </div>
                    <GlassButton
                      variant="primary"
                      size="xs"
                      disabled={invitingId === f.userId}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      {invitingId === f.userId ? 'Sending…' : 'Invite'}
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Host End Match / Close Room / Leave Dialogs */}
      {endDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">End Match for Everyone?</h3>
            <p className="text-xs text-slate-500">Stops gameplay immediately without awarding a win.</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndDialogOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="primary" size="sm" disabled={busy} onClick={() => void sendRoomPatch({ action: 'end_match' }, () => setEndDialogOpen(false))}>End Match</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {closeDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">Close This Room?</h3>
            <p className="text-xs text-slate-500">Ends gameplay and prevents anyone from joining.</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setCloseDialogOpen(false)}>Cancel</GlassButton>
              <GlassButton variant="primary" size="sm" disabled={busy} onClick={() => void sendRoomPatch({ action: 'close_room' }, () => setCloseDialogOpen(false))}>Close Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}

      {leavingOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <GlassCard className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-slate-900">Leave Room?</h3>
            <p className="text-xs text-slate-500">You can rejoin later with the room code.</p>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeavingOpen(false)}>Stay</GlassButton>
              <GlassButton variant="primary" size="sm" disabled={busy} onClick={() => void sendRoomPatch({ action: 'leave' }, () => { setLeavingOpen(false); router.push('/playflow/tycoon') })}>Leave Room</GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
