'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { motion, useReducedMotion } from 'framer-motion'
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Coins,
  Copy,
  DoorClosed,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  OctagonX,
  Play,
  RotateCcw,
  ShieldCheck,
  Spade,
  Sparkles,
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
import { SpectatorBanner, SpectatorCountBadge } from '@/components/playflow/SpectatorBanner'
import { AutoRestartBanner } from '@/components/playflow/AutoRestartBanner'
import {
  RoomParticipantsPanel,
  type RoomSettingsPayload,
  type RoomSpectatorItem,
} from '@/components/playflow/RoomParticipantsPanel'
import {
  canDoubleHand,
  canSplitHand,
  canTakeInsurance,
  evaluateBlackjackHand,
  needsInsuranceDecision,
  type BlackjackGameState,
  type BlackjackTransaction,
  type PlayingCard,
} from '@/lib/playflow/blackjackEngine'
import { playFlowSounds } from '@/lib/playflow/sounds'

export interface BlackjackRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: 'red' | 'blue' | 'yellow' | 'green'
  isAi: boolean
  ready: boolean
  connected: boolean
}

export interface BlackjackRoomData {
  _id: string
  gameType: 'blackjack'
  roomCode: string
  name: string
  mode: 'solo' | 'friends' | 'quick_match'
  privacy: 'private' | 'friends' | 'public'
  hostId: string
  maxPlayers: number
  status: 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
  matchNumber: number
  players: BlackjackRoomPlayer[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  spectatorCount?: number
  gameState: BlackjackGameState
  stateVersion: number
  startedAt: string | null
  terminationReason?: string | null
  roundId?: string | null
  autoRestartAt?: string | null
  autoRestartCancelled?: boolean
  serverNow?: number | null
}

const SUIT_SYMBOL: Record<PlayingCard['suit'], string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
}

const CHIP_DENOMINATIONS = [
  { value: 10, bg: 'bg-sky-600 border-sky-200 text-white' },
  { value: 25, bg: 'bg-emerald-600 border-emerald-200 text-white' },
  { value: 50, bg: 'bg-rose-600 border-rose-200 text-white' },
  { value: 100, bg: 'bg-slate-900 border-amber-300 text-amber-200' },
  { value: 250, bg: 'bg-purple-700 border-purple-200 text-white' },
  { value: 500, bg: 'bg-amber-400 border-amber-100 text-slate-950' },
] as const

function CardView({
  card,
  index,
  glow = false,
  reducedMotion = false,
}: {
  card: PlayingCard
  index: number
  glow?: boolean
  reducedMotion?: boolean
}) {
  if (card.hidden || card.rank === 'HIDDEN') {
    return (
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, x: 24, y: -16, rotateY: 90, scale: 0.9 }}
        animate={{ opacity: 1, x: 0, y: 0, rotateY: 0, scale: 1 }}
        transition={{ duration: reducedMotion ? 0 : 0.24, delay: reducedMotion ? 0 : index * 0.06 }}
        className="flex h-24 w-16 sm:h-28 sm:w-20 items-center justify-center rounded-xl border-2 border-amber-200/80 bg-gradient-to-br from-blue-800 via-indigo-900 to-slate-950 shadow-lg"
      >
        <div className="h-18 w-11 sm:h-20 sm:w-14 rounded-lg border border-amber-300/35 bg-white/5 flex items-center justify-center">
          <Spade className="h-5 w-5 text-amber-200/80" />
        </div>
      </motion.div>
    )
  }

  const isRed = card.suit === 'hearts' || card.suit === 'diamonds'
  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, x: 24, y: -16, rotateY: 90, scale: 0.92 }}
      animate={{ opacity: 1, x: 0, y: 0, rotateY: 0, scale: 1 }}
      transition={{ duration: reducedMotion ? 0 : 0.24, delay: reducedMotion ? 0 : index * 0.06 }}
      className={`flex h-24 w-16 sm:h-28 sm:w-20 flex-col justify-between rounded-xl border bg-white p-2 shadow-lg select-none transition-shadow ${
        glow
          ? 'border-amber-400 ring-2 ring-amber-400/80 shadow-amber-400/30'
          : 'border-slate-200/90'
      }`}
    >
      <div className={`text-xs sm:text-sm font-extrabold leading-none ${isRed ? 'text-rose-600' : 'text-slate-900'}`}>
        {card.rank}
        <span className="ml-0.5">{SUIT_SYMBOL[card.suit]}</span>
      </div>
      <div className={`text-2xl sm:text-3xl text-center leading-none ${isRed ? 'text-rose-600' : 'text-slate-900'}`}>
        {SUIT_SYMBOL[card.suit]}
      </div>
      <div className={`text-xs sm:text-sm font-extrabold leading-none self-end rotate-180 ${isRed ? 'text-rose-600' : 'text-slate-900'}`}>
        {card.rank}
        <span className="ml-0.5">{SUIT_SYMBOL[card.suit]}</span>
      </div>
    </motion.div>
  )
}

export function BlackjackRoomView({
  initialRoom,
  myUserId,
}: {
  initialRoom: BlackjackRoomData
  myUserId: string
}) {
  const router = useRouter()
  const prefersReducedMotion = Boolean(useReducedMotion())
  const { success, error, info } = useToast()

  const [room, setRoom] = useState<BlackjackRoomData>(initialRoom)
  const [busy, setBusy] = useState(false)
  const [betInput, setBetInput] = useState<number>(initialRoom.gameState?.rules?.minBet ?? 10)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [friends, setFriends] = useState<Array<{ userId: string; name: string; publicId: string }>>([])
  const [loadingFriends, setLoadingFriends] = useState(false)
  const [invitingId, setInvitingId] = useState<string | null>(null)
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
  const [endMatchConfirmOpen, setEndMatchConfirmOpen] = useState(false)
  const [closeRoomConfirmOpen, setCloseRoomConfirmOpen] = useState(false)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const stateVersionRef = useRef<number>(initialRoom.stateVersion ?? 1)
  const prevPhaseRef = useRef<string>(initialRoom.gameState?.phase ?? 'waiting')

  const applyIncoming = useCallback((incoming: BlackjackRoomData) => {
    if (incoming.gameType && incoming.gameType !== 'blackjack') return
    if ((incoming.stateVersion ?? 0) >= stateVersionRef.current || incoming.status !== 'playing') {
      stateVersionRef.current = incoming.stateVersion ?? stateVersionRef.current
      setRoom(incoming)
    }
  }, [])

  useEffect(() => {
    if (!room?._id || room.status === 'closed' || room.status === 'expired') return
    const es = new EventSource(`/api/playflow/rooms/${room._id}/stream`)
    const onEvt = (ev: Event) => {
      try {
        const d = JSON.parse((ev as MessageEvent).data)
        if (d.room) applyIncoming(d.room)
        if (ev.type === 'room-closed') {
          info('This room was closed by the host.')
          setTimeout(() => router.replace('/playflow/blackjack'), 700)
        }
        if (ev.type === 'player-kicked' && d.targetUserId === myUserId) {
          error('You were removed from the lobby.')
          router.replace('/playflow/blackjack')
        }
        if (ev.type === 'spectator-removed' && d.targetUserId === myUserId) {
          error('You were removed from spectating by the host.')
          router.replace('/playflow/rooms')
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

    const hb = setInterval(() => {
      void fetch(`/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'heartbeat' }),
      }).catch(() => {})
    }, 10000)

    const sync = setInterval(async () => {
      const res = await fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json().catch(() => null)
      if (d?.room) applyIncoming(d.room)
    }, 3500)

    return () => {
      es.close()
      clearInterval(hb)
      clearInterval(sync)
    }
  }, [room._id, room.status, myUserId, applyIncoming, router, info, error])

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFs)
    return () => document.removeEventListener('fullscreenchange', onFs)
  }, [])

  const myPlayer = room.players.find((p) => p.userId === myUserId) ?? null
  const isSpectator = !myPlayer
  const isHost = !isSpectator && room.hostId === myUserId
  const gs = room.gameState
  const myState = gs.players?.[myUserId]
  const currentTurnUserId = gs.playerOrder?.[gs.turnIndex] ?? null
  const showInsurancePrompt = !isSpectator && needsInsuranceDecision(gs, myUserId)
  const canInsure = !isSpectator && canTakeInsurance(gs, myUserId)
  const isMyTurn =
    !isSpectator &&
    room.status === 'playing' &&
    gs.phase === 'playing' &&
    !showInsurancePrompt &&
    currentTurnUserId === myUserId
  const activeHand = myState?.hands?.[myState.activeHandIndex] ?? null

  const dealerEval = evaluateBlackjackHand(gs.dealerCards ?? [], false)
  const winnerPlayer = room.players.find((p) => p.userId === gs.winnerId) ?? null

  // Sound feedback when round settles
  useEffect(() => {
    const prev = prevPhaseRef.current
    prevPhaseRef.current = gs.phase
    if (prev !== 'round_finished' && gs.phase === 'round_finished' && myState) {
      const hasBj = myState.hands.some((h) => h.outcome === 'blackjack')
      const hasWin = myState.hands.some((h) => h.outcome === 'win')
      const allLost = myState.hands.every((h) => h.outcome === 'lose')
      if (hasBj) playFlowSounds.blackjack(soundEnabled)
      else if (hasWin) playFlowSounds.win(soundEnabled)
      else if (allLost) playFlowSounds.bust(soundEnabled)
    }
  }, [gs.phase, myState, soundEnabled])

  // Group transactions by roundNumber for clear Virtual Coin Ledger display
  const groupedTransactions = useMemo(() => {
    const groups = new Map<number, BlackjackTransaction[]>()
    for (const tx of gs.transactions ?? []) {
      const r = tx.roundNumber ?? 1
      const list = groups.get(r) ?? []
      list.push(tx)
      groups.set(r, list)
    }
    return Array.from(groups.entries()).sort((a, b) => b[0] - a[0])
  }, [gs.transactions])

  async function handlePatch(
    action: 'ready' | 'start' | 'rematch' | 'leave' | 'end_match' | 'close_room' | 'kick_player',
    ready?: boolean,
    targetUserId?: string,
  ) {
    setBusy(true)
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
        router.push(isSpectator ? '/playflow/rooms' : '/playflow/blackjack')
        return
      }
      if (d.room) applyIncoming(d.room)
      if (action === 'end_match') {
        setEndMatchConfirmOpen(false)
        info('Match Ended by Host')
      }
      if (action === 'close_room') {
        setCloseRoomConfirmOpen(false)
        router.push('/playflow/blackjack')
      }
    } finally {
      setBusy(false)
    }
  }

  async function sendBjAction(
    type:
      | 'bj_bet'
      | 'bj_hit'
      | 'bj_stand'
      | 'bj_double'
      | 'bj_split'
      | 'bj_insurance'
      | 'bj_decline_insurance'
      | 'bj_next_round'
      | 'bj_finish_match',
    betAmount?: number,
  ) {
    setBusy(true)
    try {
      if (type === 'bj_bet' || type === 'bj_hit' || type === 'bj_double' || type === 'bj_split') {
        playFlowSounds.cardDeal(soundEnabled)
      }
      const res = await fetch(`/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          ...(typeof betAmount === 'number' ? { betAmount } : {}),
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Action failed.')
        return
      }
      if (d.room) applyIncoming(d.room)
    } finally {
      setBusy(false)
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

  const maxAllowedBet = myState ? Math.min(gs.rules.maxBet, myState.balance) : gs.rules.maxBet
  const betInvalidReason =
    !myState
      ? null
      : myState.balance < gs.rules.minBet
        ? `Balance (${myState.balance}) is below the ${gs.rules.minBet} coin table minimum.`
        : !Number.isInteger(betInput) || betInput < gs.rules.minBet
          ? `Minimum bet is ${gs.rules.minBet} coins.`
          : betInput > myState.balance
            ? `Cannot bet more than your ${myState.balance} coin balance.`
            : betInput > gs.rules.maxBet
              ? `Maximum bet is ${gs.rules.maxBet} coins.`
              : null

  const canDouble = Boolean(myState && activeHand && canDoubleHand(myState, activeHand))
  const doubleDisabledReason =
    !myState || !activeHand
      ? 'Unavailable'
      : activeHand.cards.length !== 2
        ? 'Only available on initial 2 cards'
        : activeHand.fromSplitAces
          ? 'Not allowed on split Aces'
          : myState.balance < activeHand.bet
            ? 'Insufficient balance to double'
            : ''

  const canSplit = Boolean(myState && activeHand && canSplitHand(myState, activeHand))
  const splitDisabledReason =
    !myState || !activeHand
      ? 'Unavailable'
      : activeHand.cards.length !== 2
        ? 'Only available on initial 2 cards'
        : myState.hands.length >= 4
          ? 'Maximum 4 split hands reached'
          : myState.balance < activeHand.bet
            ? 'Insufficient balance to split'
            : 'Requires two cards of equal value'

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'flex h-screen w-screen flex-col overflow-y-auto bg-slate-950 p-3 sm:p-5 gap-3'
          : 'space-y-4'
      }
    >
      {/* Header */}
      <GlassCard padding="sm" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {!isFullscreen && (
            <button
              type="button"
              onClick={() => router.push('/playflow/blackjack')}
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
              aria-label="Back to Blackjack"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Spade className="h-4 w-4 text-slate-900 shrink-0" />
              <h1 className="text-base sm:text-lg font-bold truncate text-slate-900">{room.name}</h1>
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
            <p className="text-xs text-slate-500">
              Round #{gs.roundNumber} · Payout {gs.rules?.blackjackPayout} · Bet {gs.rules?.minBet}–{gs.rules?.maxBet} coins
              {myState ? ` · Balance: ${myState.balance} coins` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setRulesOpen((v) => !v)}
            icon={<BookOpen size={13} />}
          >
            Rules
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => setSoundEnabled((s) => !s)}
            icon={soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            aria-label={soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
          >
            {soundEnabled ? 'Sound' : 'Muted'}
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="xs"
            onClick={() => {
              if (!document.fullscreenElement) void containerRef.current?.requestFullscreen()
              else void document.exitFullscreen()
            }}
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
              Leave
            </GlassButton>
          )}
        </div>
      </GlassCard>

      {/* Collapsible Rules Panel */}
      {rulesOpen && (
        <GlassCard padding="sm" className="border border-amber-200/70 bg-amber-50/50">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-amber-900">
              Table Rules &amp; Payouts
            </h2>
            <button
              type="button"
              onClick={() => setRulesOpen(false)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Close rules"
            >
              <X size={14} />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-700">
            <div className="rounded-xl bg-white/80 px-3 py-2 border border-amber-200/60">
              <p className="text-[10px] font-bold uppercase text-slate-400">Shoe</p>
              <p className="font-bold">{gs.rules.deckCount}-Deck Standard</p>
            </div>
            <div className="rounded-xl bg-white/80 px-3 py-2 border border-amber-200/60">
              <p className="text-[10px] font-bold uppercase text-slate-400">Blackjack Pays</p>
              <p className="font-bold">{gs.rules.blackjackPayout}</p>
            </div>
            <div className="rounded-xl bg-white/80 px-3 py-2 border border-amber-200/60">
              <p className="text-[10px] font-bold uppercase text-slate-400">Dealer Rule</p>
              <p className="font-bold">
                {gs.rules.dealerHitsSoft17 ? 'Hits Soft 17' : 'Stands on All 17s'}
              </p>
            </div>
            <div className="rounded-xl bg-white/80 px-3 py-2 border border-amber-200/60">
              <p className="text-[10px] font-bold uppercase text-slate-400">Insurance</p>
              <p className="font-bold">Pays 2:1 (vs Ace)</p>
            </div>
          </div>
        </GlassCard>
      )}

      {isSpectator && room.status !== 'closed' && room.status !== 'expired' && (
        <SpectatorBanner
          spectatorCount={room.spectatorCount ?? room.spectators?.length ?? 0}
          onLeave={() => void handlePatch('leave')}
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
          onRoomUpdated={(nextRoom) => applyIncoming(nextRoom as BlackjackRoomData)}
        />
      )}

      {room.status === 'closed' && (
        <GlassCard level="elevated" className="p-8 text-center space-y-3">
          <DoorClosed size={36} className="mx-auto text-slate-400" />
          <h2 className="text-lg font-bold text-slate-900">Room Closed by Host</h2>
          <GlassButton variant="primary" size="sm" onClick={() => router.push('/playflow/blackjack')}>
            Back to Blackjack
          </GlassButton>
        </GlassCard>
      )}

      {/* Waiting Lobby */}
      {room.status === 'waiting' && (
        <GlassCard level="elevated" padding="md" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Waiting Lobby ({room.players.length}/{room.maxPlayers})
              </h2>
              <p className="text-xs text-slate-500">
                Share room code {room.roomCode} with friends or start when ready.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {myPlayer && !isHost && (
                <GlassButton
                  variant={myPlayer.ready ? 'success' : 'primary'}
                  size="sm"
                  disabled={busy}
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
                  disabled={busy || room.players.length < 2}
                  onClick={() => void handlePatch('start')}
                  icon={<Play size={14} />}
                >
                  Start Table
                </GlassButton>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {room.players.map((p) => (
              <div
                key={p.membershipId || p.userId}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3"
              >
                <span className="text-xs font-bold text-slate-900">{p.name}</span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">{p.ready ? 'Ready' : 'Waiting…'}</span>
                  {isHost && p.userId !== myUserId && (
                    <button
                      type="button"
                      onClick={() => void handlePatch('kick_player', undefined, p.userId)}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <UserX size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      {/* Blackjack Green Felt Casino Table */}
      {(room.status === 'playing' || room.status === 'finished') && (
        <div className={isFullscreen ? 'flex-1 flex flex-col gap-4' : 'space-y-4'}>
          <div
            className={`relative overflow-hidden rounded-[28px] border-4 border-amber-500/50 p-4 sm:p-7 shadow-2xl text-white space-y-6 ${
              isFullscreen ? 'flex-1 flex flex-col justify-between' : ''
            }`}
            style={{
              background:
                'radial-gradient(ellipse at 50% 35%, #065f46 0%, #064e3b 52%, #022c22 100%)',
            }}
          >
            {/* Gold inner felt trim & Shoe indicator */}
            <div className="pointer-events-none absolute inset-3 rounded-[20px] border border-amber-300/20" />
            <div className="relative flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-widest text-amber-200/80">
              <span>Round #{gs.roundNumber}</span>
              <span className="hidden sm:inline text-center">
                Blackjack Pays {gs.rules.blackjackPayout} ·{' '}
                {gs.rules.dealerHitsSoft17 ? 'Dealer Hits Soft 17' : 'Dealer Stands on All 17s'}
              </span>
              <span className="rounded-full bg-black/30 px-2.5 py-0.5 border border-amber-300/25">
                {gs.rules.deckCount}-Deck Shoe
              </span>
            </div>

            {/* Dealer Area */}
            <div className="relative flex flex-col items-center space-y-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-amber-200">
                  Dealer
                </span>
                {gs.dealerCards.length > 0 && (
                  <span className="rounded-full bg-black/45 border border-amber-300/35 px-3 py-0.5 text-xs font-extrabold text-white">
                    {gs.dealerHoleHidden
                      ? `Showing ${dealerEval.total}`
                      : dealerEval.isBust
                        ? `Bust (${dealerEval.total})`
                        : dealerEval.isBlackjack
                          ? 'Blackjack! (21)'
                          : `Total: ${dealerEval.total}`}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap justify-center gap-2.5 min-h-[7rem] items-center">
                {gs.dealerCards.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-amber-200/30 bg-black/20 px-6 py-4 text-xs text-emerald-100/80">
                    Place your virtual coin bet below to deal Round #{gs.roundNumber}
                  </div>
                ) : (
                  gs.dealerCards.map((c, idx) => (
                    <CardView
                      key={`${gs.roundNumber}-d-${idx}`}
                      card={c}
                      index={idx}
                      reducedMotion={prefersReducedMotion}
                    />
                  ))
                )}
              </div>
            </div>

            {/* Insurance Prompt Banner (when Dealer shows Ace) */}
            {showInsurancePrompt && myState && (
              <div className="relative mx-auto max-w-lg rounded-2xl border border-amber-400/60 bg-black/55 p-3.5 text-center space-y-2.5 backdrop-blur-sm">
                <div className="flex items-center justify-center gap-2 text-amber-300 text-xs font-extrabold uppercase tracking-wider">
                  <ShieldCheck size={15} />
                  <span>Dealer Shows an Ace — Insurance?</span>
                </div>
                <p className="text-xs text-emerald-100">
                  Protect against Dealer Blackjack for{' '}
                  <span className="font-bold text-amber-300">
                    {Math.floor(myState.currentBet / 2)} coins
                  </span>{' '}
                  (pays 2:1 if Dealer has Blackjack).
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <GlassButton
                    variant="primary"
                    size="sm"
                    disabled={busy || !canInsure}
                    onClick={() => void sendBjAction('bj_insurance')}
                  >
                    Take Insurance ({Math.floor(myState.currentBet / 2)})
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void sendBjAction('bj_decline_insurance')}
                  >
                    No Insurance
                  </GlassButton>
                </div>
              </div>
            )}

            {/* Player Seats */}
            <div
              className={`relative grid gap-4 ${
                room.players.length === 1
                  ? 'grid-cols-1 max-w-2xl mx-auto w-full'
                  : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {room.players.map((p) => {
                const ps = gs.players?.[p.userId]
                if (!ps) return null
                const isTurn = gs.phase === 'playing' && !showInsurancePrompt && currentTurnUserId === p.userId
                return (
                  <div
                    key={p.userId}
                    className={`rounded-2xl border p-4 space-y-3 transition-all ${
                      isTurn
                        ? 'border-amber-400 bg-black/35 ring-2 ring-amber-400/50'
                        : 'border-amber-200/20 bg-black/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-extrabold truncate">{p.name}</span>
                        {isTurn && (
                          <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-slate-950 uppercase">
                            Your Turn
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/20 border border-amber-300/30 px-2.5 py-0.5 text-xs font-bold text-amber-200 shrink-0">
                        <Coins className="h-3.5 w-3.5" />
                        {ps.balance}
                      </span>
                    </div>

                    {ps.hands.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/15 bg-black/20 px-3 py-3 text-center text-xs text-emerald-100/80">
                        {ps.currentBet > 0 ? (
                          <span className="font-bold text-amber-300">
                            Bet Locked: {ps.currentBet} coins — Dealing…
                          </span>
                        ) : (
                          'Select chips below to place your bet'
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {ps.hands.map((hand, hIdx) => {
                          const hEval = evaluateBlackjackHand(hand.cards, ps.hands.length > 1)
                          const isHandActive = isTurn && hIdx === ps.activeHandIndex
                          const isWinner = hand.outcome === 'win' || hand.outcome === 'blackjack'
                          return (
                            <div
                              key={hand.id}
                              className={`rounded-xl p-3 space-y-2 transition-colors ${
                                isHandActive
                                  ? 'bg-white/10 ring-1 ring-amber-300'
                                  : isWinner
                                    ? 'bg-emerald-500/15 ring-1 ring-amber-300/60'
                                    : 'bg-black/25'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-bold text-emerald-100">
                                  Bet: <span className="text-amber-300">{hand.bet}</span> · Total:{' '}
                                  <span className="text-white font-extrabold">{hEval.total}</span>
                                  {hEval.isSoft && !hEval.isBust ? ' (Soft)' : ''}
                                </span>
                                {hand.outcome && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase ${
                                      hand.outcome === 'blackjack'
                                        ? 'bg-amber-400 text-slate-950'
                                        : hand.outcome === 'win'
                                          ? 'bg-emerald-400 text-slate-950'
                                          : hand.outcome === 'push'
                                            ? 'bg-slate-200 text-slate-900'
                                            : 'bg-rose-500 text-white'
                                    }`}
                                  >
                                    {hand.outcome === 'blackjack' && <Sparkles size={11} />}
                                    {hand.outcome === 'blackjack'
                                      ? `Blackjack! +${hand.payout}`
                                      : hand.outcome === 'win'
                                        ? `You Win! +${hand.payout}`
                                        : hand.outcome === 'push'
                                          ? `Push (${hand.payout})`
                                          : hEval.isBust
                                            ? 'Bust!'
                                            : 'Dealer Wins'}
                                  </span>
                                )}
                                {!hand.outcome && hand.status === 'busted' && (
                                  <span className="rounded-full bg-rose-500 px-2.5 py-0.5 text-[11px] font-extrabold uppercase">
                                    Bust!
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap justify-center sm:justify-start gap-2">
                                {hand.cards.map((c, cIdx) => (
                                  <CardView
                                    key={`${gs.roundNumber}-${hand.id}-${cIdx}`}
                                    card={c}
                                    index={cIdx}
                                    glow={isWinner}
                                    reducedMotion={prefersReducedMotion}
                                  />
                                ))}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Action & Betting Bar */}
            {!isSpectator && room.status === 'playing' && (
              <div className="relative flex flex-col items-center gap-3 pt-1">
                {gs.phase === 'betting' && myState && myState.currentBet === 0 && (
                  <div className="w-full max-w-2xl rounded-2xl bg-black/45 p-3.5 sm:p-4 border border-amber-300/25 space-y-3">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {CHIP_DENOMINATIONS.map((chip) => {
                        const disabled = busy || chip.value > maxAllowedBet
                        return (
                          <button
                            key={chip.value}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              playFlowSounds.chip(soundEnabled)
                              setBetInput((prev) => {
                                const base = Number.isFinite(prev) && prev >= gs.rules.minBet ? prev : 0
                                const next = base === chip.value ? base + chip.value : chip.value
                                return Math.min(maxAllowedBet, next)
                              })
                            }}
                            className={`h-11 w-11 rounded-full border-2 border-dashed text-xs font-extrabold shadow-md transition-transform active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${chip.bg}`}
                          >
                            {chip.value}
                          </button>
                        )
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <label className="text-xs font-semibold text-emerald-100" htmlFor="bj-bet-input">
                        Bet:
                      </label>
                      <input
                        id="bj-bet-input"
                        type="number"
                        min={gs.rules.minBet}
                        max={maxAllowedBet}
                        value={betInput}
                        onChange={(e) => setBetInput(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                        className="w-24 rounded-xl bg-white px-3 py-1.5 text-xs font-bold text-slate-900 text-center"
                      />
                      <GlassButton
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => setBetInput(gs.rules.minBet)}
                      >
                        Clear Bet
                      </GlassButton>
                      <GlassButton
                        variant="primary"
                        size="sm"
                        disabled={busy || Boolean(betInvalidReason)}
                        onClick={() => void sendBjAction('bj_bet', betInput)}
                        icon={
                          busy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Coins className="h-3.5 w-3.5" />
                          )
                        }
                      >
                        Place Bet ({betInput}) &amp; Deal
                      </GlassButton>
                    </div>
                    {betInvalidReason && (
                      <p className="text-center text-xs font-semibold text-amber-300">
                        {betInvalidReason}
                      </p>
                    )}
                  </div>
                )}

                {gs.phase === 'playing' && isMyTurn && activeHand && myState && (
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <GlassButton
                      variant="primary"
                      size="md"
                      disabled={busy}
                      onClick={() => void sendBjAction('bj_hit')}
                    >
                      Hit
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="md"
                      disabled={busy}
                      onClick={() => void sendBjAction('bj_stand')}
                    >
                      Stand
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="md"
                      disabled={busy || !canDouble}
                      title={!canDouble ? doubleDisabledReason : 'Double bet and take 1 card'}
                      onClick={() => void sendBjAction('bj_double')}
                    >
                      Double
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="md"
                      disabled={busy || !canSplit}
                      title={!canSplit ? splitDisabledReason : 'Split pair into two hands'}
                      onClick={() => void sendBjAction('bj_split')}
                    >
                      Split
                    </GlassButton>
                  </div>
                )}

                {gs.phase === 'round_finished' && (isHost || room.mode === 'solo') && (
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <GlassButton
                      variant="primary"
                      size="md"
                      disabled={busy}
                      onClick={() => void sendBjAction('bj_next_round')}
                      icon={<Play size={14} />}
                    >
                      New Round
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="md"
                      disabled={busy}
                      onClick={() => void sendBjAction('bj_finish_match')}
                    >
                      Finish &amp; Save Stats
                    </GlassButton>
                  </div>
                )}
              </div>
            )}

            {room.status === 'finished' && (
              <div className="relative rounded-2xl bg-black/40 p-4 text-center space-y-2 border border-amber-300/40">
                <Trophy className="mx-auto h-7 w-7 text-amber-300" />
                <p className="text-base font-extrabold">
                  {winnerPlayer ? `${winnerPlayer.name} Finishes On Top!` : 'Blackjack Session Complete'}
                </p>
                <AutoRestartBanner
                  autoRestartAt={room.autoRestartAt}
                  serverNow={room.serverNow}
                  autoRestartCancelled={room.autoRestartCancelled}
                  terminationReason={room.terminationReason}
                  isSpectator={isSpectator}
                  busy={busy}
                  startLabel="Start Now"
                  onStartNow={() => void handlePatch('rematch')}
                  onSyncNow={() => {
                    void fetch(`/api/playflow/rooms/${room._id}`, { cache: 'no-store' })
                      .then((r) => r.json())
                      .then((d) => { if (d?.room) setRoom(d.room) })
                      .catch(() => {})
                  }}
                />
              </div>
            )}
          </div>

          {/* Table Activity & Round-Grouped Coin Ledger */}
          {!isFullscreen && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <GlassCard padding="sm" className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Table Activity
                </h3>
                <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs text-slate-700 pr-1">
                  {(gs.logs ?? []).map((log, i) => (
                    <div
                      key={i}
                      className="rounded-xl bg-slate-50/90 border border-slate-200/60 px-3 py-1.5"
                    >
                      {log}
                    </div>
                  ))}
                </div>
              </GlassCard>

              <GlassCard padding="sm" className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  Virtual Coin Ledger (By Round)
                </h3>
                <div className="max-h-48 overflow-y-auto space-y-2.5 text-xs text-slate-700 pr-1">
                  {groupedTransactions.length === 0 ? (
                    <p className="text-slate-400">No coin transactions yet.</p>
                  ) : (
                    groupedTransactions.map(([roundNum, txs]) => (
                      <div key={roundNum} className="space-y-1">
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                          Round #{roundNum}
                        </p>
                        {txs.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between rounded-xl bg-slate-50/90 border border-slate-200/60 px-3 py-1.5"
                          >
                            <span className="truncate">{tx.description}</span>
                            <span
                              className={`font-bold shrink-0 ml-2 ${
                                tx.amount >= 0 ? 'text-emerald-600' : 'text-rose-600'
                              }`}
                            >
                              {tx.amount >= 0 ? `+${tx.amount}` : tx.amount}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </GlassCard>
            </div>
          )}
        </div>
      )}

      {/* Invite & Confirm Modals */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Invite PlayFlow Friends</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="cursor-pointer">
                <X size={18} />
              </button>
            </div>
            {loadingFriends ? (
              <p className="text-xs text-slate-500">Loading friends…</p>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-2">
                {friends.map((f) => (
                  <div key={f.userId} className="flex items-center justify-between rounded-xl border p-2.5">
                    <div>
                      <p className="text-xs font-bold">{f.name}</p>
                      <p className="text-[11px] text-slate-500">{f.publicId}</p>
                    </div>
                    <GlassButton
                      size="xs"
                      variant="primary"
                      disabled={invitingId === f.userId}
                      onClick={() => void inviteFriend(f.userId)}
                    >
                      Invite
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}
      {leaveConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold">Leave Blackjack Table?</h3>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setLeaveConfirmOpen(false)}>
                Stay
              </GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('leave')}>
                Leave
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
      {endMatchConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold">End Match for Everyone?</h3>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setEndMatchConfirmOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('end_match')}>
                End Match
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
      {closeRoomConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
          <GlassCard level="elevated" className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-base font-bold">Close Room?</h3>
            <div className="flex justify-end gap-2">
              <GlassButton variant="secondary" size="sm" onClick={() => setCloseRoomConfirmOpen(false)}>
                Cancel
              </GlassButton>
              <GlassButton variant="danger" size="sm" onClick={() => void handlePatch('close_room')}>
                Close Room
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
