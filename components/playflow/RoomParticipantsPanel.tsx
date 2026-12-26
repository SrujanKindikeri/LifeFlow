'use client'

import { useState } from 'react'
import {
  ArrowUpDown,
  Check,
  Crown,
  Eye,
  EyeOff,
  Lock,
  Settings,
  Shield,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { getAvailableSeats, getGameMaxPlayersCap } from '@/lib/playflow/roomSeatRules'

export interface RoomSettingsPayload {
  minPlayers: number
  allowFriendsToJoin: boolean
  allowLateJoin: boolean
  allowSeatChanges: boolean
  lockPlayerJoins: boolean
  spectatorsEnabled: boolean
  maxSpectators: number
  allowFriendsToSpectate: boolean
  allowSpectatorRoomCode: boolean
  allowSpectatorRequests: boolean
  requireSpectatorApproval: boolean
  allowRoleSwitching: boolean
  muteSpectatorChat: boolean
}

export interface RoomParticipantItem {
  membershipId?: string
  userId: string
  name: string
  publicId?: string
  avatar?: string | null
  seatNumber?: number
  connected?: boolean
  ready?: boolean
  isAi?: boolean
}

export interface RoomSpectatorItem {
  membershipId?: string
  userId: string
  name: string
  publicId?: string
  avatar?: string | null
}

export function RoomParticipantsPanel({
  roomId,
  status,
  hostId,
  myUserId,
  maxPlayers,
  gameType,
  players,
  spectators = [],
  pendingSpectators = [],
  promotionRequests = [],
  settings,
  onRoomUpdated,
}: {
  roomId: string
  status: string
  hostId: string
  myUserId: string
  maxPlayers: number
  gameType: string
  players: RoomParticipantItem[]
  spectators?: RoomSpectatorItem[]
  pendingSpectators?: RoomSpectatorItem[]
  promotionRequests?: RoomSpectatorItem[]
  settings?: Partial<RoomSettingsPayload>
  onRoomUpdated?: (room: unknown) => void
}) {
  const { success, error } = useToast()
  const [busy, setBusy] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const resolved: RoomSettingsPayload = {
    minPlayers: settings?.minPlayers ?? 2,
    allowFriendsToJoin: settings?.allowFriendsToJoin ?? true,
    allowLateJoin: settings?.allowLateJoin ?? false,
    allowSeatChanges: settings?.allowSeatChanges ?? true,
    lockPlayerJoins: settings?.lockPlayerJoins ?? false,
    spectatorsEnabled: settings?.spectatorsEnabled ?? true,
    maxSpectators: settings?.maxSpectators ?? 20,
    allowFriendsToSpectate: settings?.allowFriendsToSpectate ?? true,
    allowSpectatorRoomCode: settings?.allowSpectatorRoomCode ?? true,
    allowSpectatorRequests: settings?.allowSpectatorRequests ?? true,
    requireSpectatorApproval: settings?.requireSpectatorApproval ?? false,
    allowRoleSwitching: settings?.allowRoleSwitching ?? true,
    muteSpectatorChat: settings?.muteSpectatorChat ?? false,
  }

  const isHost = hostId === myUserId
  const isPlayer = players.some((p) => p.userId === myUserId)
  const isSpectator = !isPlayer && spectators.some((s) => s.userId === myUserId)
  const hasRequestedPromo = promotionRequests.some((r) => r.userId === myUserId)

  const hasPending = pendingSpectators.length > 0 || promotionRequests.length > 0
  const openSeats = getAvailableSeats(players, maxPlayers)
  const capMaxPlayers = getGameMaxPlayersCap(gameType)

  const sortedPlayers = [...players].sort((a, b) => {
    const sa = typeof a.seatNumber === 'number' ? a.seatNumber : 99
    const sb = typeof b.seatNumber === 'number' ? b.seatNumber : 99
    return sa - sb
  })

  async function callPatch(payload: Record<string, unknown>, okMsg?: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/playflow/rooms/${roomId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not update room.')
        return
      }
      if (d.room && onRoomUpdated) onRoomUpdated(d.room)
      if (okMsg) success(okMsg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <GlassCard padding="sm" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Users className="h-4 w-4 text-blue-600" />
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
            Room Participants
          </h3>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold text-slate-600">
            Players {players.length}/{maxPlayers} · Spectators {spectators.length}/{resolved.maxSpectators}
          </span>
          {resolved.lockPlayerJoins && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">
              <Lock className="h-2.5 w-2.5" /> Joins Locked
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isSpectator &&
            resolved.allowRoleSwitching &&
            status === 'waiting' &&
            players.length < maxPlayers && (
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={busy || hasRequestedPromo}
                onClick={() => void callPatch({ action: 'request_promotion' }, 'Promotion requested!')}
                icon={<ArrowUpDown className="h-3.5 w-3.5" />}
              >
                {hasRequestedPromo ? 'Promotion Pending' : 'Request Player Slot'}
              </GlassButton>
            )}

          {!isHost &&
            isPlayer &&
            resolved.allowRoleSwitching &&
            resolved.spectatorsEnabled &&
            status === 'waiting' && (
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={busy}
                onClick={() => void callPatch({ action: 'switch_to_spectator' }, 'Switched to Spectator Mode')}
                icon={<Eye className="h-3.5 w-3.5" />}
              >
                Switch to Spectator
              </GlassButton>
            )}

          {isHost && (
            <GlassButton
              variant="secondary"
              size="xs"
              onClick={() => setSettingsOpen((o) => !o)}
              icon={<Settings className="h-3.5 w-3.5" />}
            >
              Manage Room
            </GlassButton>
          )}
        </div>
      </div>

      {/* Host Room Settings Drawer */}
      {isHost && settingsOpen && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-900 flex items-center gap-1.5">
              <Shield className="h-3.5 w-3.5 text-blue-600" />
              Host Room Configuration
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Close room settings"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Enable Spectators</span>
              <input
                type="checkbox"
                checked={resolved.spectatorsEnabled}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { spectatorsEnabled: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Require Approval</span>
              <input
                type="checkbox"
                checked={resolved.requireSpectatorApproval}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { requireSpectatorApproval: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Allow Seat Changes</span>
              <input
                type="checkbox"
                checked={resolved.allowSeatChanges}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { allowSeatChanges: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Lock Player Joins</span>
              <input
                type="checkbox"
                checked={resolved.lockPlayerJoins}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { lockPlayerJoins: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Allow Role Switching</span>
              <input
                type="checkbox"
                checked={resolved.allowRoleSwitching}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { allowRoleSwitching: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-2 border border-slate-200/80">
              <span className="font-medium text-slate-700">Room Code Spectating</span>
              <input
                type="checkbox"
                checked={resolved.allowSpectatorRoomCode}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { allowSpectatorRoomCode: e.target.checked },
                  })
                }
              />
            </label>

            <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 border border-slate-200/80">
              <span className="font-medium text-slate-700">Max Spectators</span>
              <select
                value={resolved.maxSpectators}
                disabled={busy}
                onChange={(e) =>
                  void callPatch({
                    action: 'update_settings',
                    settings: { maxSpectators: Number(e.target.value) },
                  })
                }
                className="rounded-lg border border-slate-200 px-1.5 py-0.5 text-xs font-semibold"
              >
                {[5, 10, 20, 50, 100].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>

            {status === 'waiting' && capMaxPlayers > 2 && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5 border border-slate-200/80">
                <span className="font-medium text-slate-700">Max Players</span>
                <select
                  value={maxPlayers}
                  disabled={busy}
                  onChange={(e) =>
                    void callPatch({
                      action: 'update_settings',
                      maxPlayers: Number(e.target.value),
                    })
                  }
                  className="rounded-lg border border-slate-200 px-1.5 py-0.5 text-xs font-semibold"
                >
                  {Array.from({ length: capMaxPlayers - 1 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4 Clear Sections: Host & Players, Available Seats, Spectators, Pending Requests */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
        {/* 1. Host & Players (Visual Seat Table) */}
        <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5 space-y-1.5 lg:col-span-2">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            Host &amp; Players ({players.length}/{maxPlayers})
          </p>
          <div className="space-y-1.5">
            {sortedPlayers.map((p, idx) => {
              const isPlayerHost = p.userId === hostId
              const seat = p.seatNumber ?? idx + 1
              return (
                <div
                  key={p.membershipId || p.userId}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 ${
                    isPlayerHost ? 'bg-amber-50/80 border border-amber-200/60' : 'bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-600 border border-slate-200">
                      S{seat}
                    </span>
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        p.connected === false ? 'bg-slate-300' : 'bg-emerald-500'
                      }`}
                      title={p.connected === false ? 'Offline' : 'Connected'}
                    />
                    <span className="font-semibold text-slate-900 truncate flex items-center gap-1">
                      {isPlayerHost && <Crown className="h-3 w-3 text-amber-500 shrink-0" />}
                      {p.name}
                    </span>
                    <span className="text-[10px] font-bold uppercase text-slate-500">
                      {isPlayerHost ? 'Host' : p.isAi ? 'AI' : 'Player'}
                    </span>
                  </div>

                  {isHost && (
                    <div className="flex items-center gap-1">
                      {resolved.allowSeatChanges && openSeats.length > 0 && (
                        <select
                          aria-label={`Move ${p.name} to seat`}
                          value=""
                          disabled={busy}
                          onChange={(e) => {
                            const targetSeat = Number(e.target.value)
                            if (!targetSeat) return
                            void callPatch(
                              { action: 'move_player_seat', targetUserId: p.userId, targetSeat },
                              `Moved ${p.name} to Seat ${targetSeat}`,
                            )
                          }}
                          className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] font-semibold text-slate-700 cursor-pointer"
                        >
                          <option value="">Move Seat</option>
                          {openSeats.map((s) => (
                            <option key={s} value={s}>
                              Seat {s}
                            </option>
                          ))}
                        </select>
                      )}
                      {!isPlayerHost && !p.isAi && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void callPatch(
                                { action: 'transfer_host', targetUserId: p.userId },
                                `Transferred host to ${p.name}`,
                              )
                            }
                            className="rounded p-1 text-amber-600 hover:bg-amber-100 cursor-pointer"
                            title="Transfer Host"
                          >
                            <Crown className="h-3 w-3" />
                          </button>
                          {resolved.spectatorsEnabled && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void callPatch(
                                  { action: 'move_player_to_spectator', targetUserId: p.userId },
                                  `Moved ${p.name} to Spectators`,
                                )
                              }
                              className="rounded p-1 text-blue-600 hover:bg-blue-100 cursor-pointer"
                              title="Move to Spectator"
                            >
                              <Eye className="h-3 w-3" />
                            </button>
                          )}
                          {status === 'waiting' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void callPatch(
                                  { action: 'kick_player', targetUserId: p.userId },
                                  `Removed ${p.name}`,
                                )
                              }
                              className="rounded p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                              title="Remove player"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* 2. Available Seats & 3. Spectators */}
        <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5 space-y-2.5">
          <div className="space-y-1">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Available Seats ({openSeats.length})
            </p>
            {openSeats.length === 0 ? (
              <p className="text-[11px] text-slate-400">All player seats occupied.</p>
            ) : (
              <div className="flex flex-wrap gap-1">
                {openSeats.map((s) => (
                  <span
                    key={s}
                    className="rounded-lg border border-dashed border-emerald-300 bg-emerald-50/70 px-2 py-0.5 text-[10px] font-bold text-emerald-700"
                  >
                    Seat {s} · Available
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-1 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                Spectators ({spectators.length})
              </p>
              {!resolved.spectatorsEnabled && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-600">
                  <EyeOff className="h-3 w-3" /> Off
                </span>
              )}
            </div>
            {spectators.length === 0 ? (
              <p className="text-[11px] text-slate-400">No spectators watching.</p>
            ) : (
              spectators.map((s) => (
                <div
                  key={s.membershipId || s.userId}
                  className="flex items-center justify-between rounded-lg bg-slate-50 px-2 py-1"
                >
                  <span className="font-medium text-slate-800 truncate flex items-center gap-1">
                    <Eye className="h-3 w-3 text-blue-500 shrink-0" />
                    {s.name}
                  </span>
                  {isHost && (
                    <div className="flex items-center gap-1">
                      {openSeats.length > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void callPatch(
                              { action: 'promote_spectator', targetUserId: s.userId },
                              `Promoted ${s.name} to Seat ${openSeats[0]}`,
                            )
                          }
                          className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100 cursor-pointer"
                          title="Promote to Player"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void callPatch(
                            { action: 'remove_spectator', targetUserId: s.userId },
                            `Removed ${s.name}`,
                          )
                        }
                        className="rounded p-0.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Remove spectator"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* 4. Pending Requests */}
        <div className="rounded-xl border border-slate-200/80 bg-white/80 p-2.5 space-y-1.5">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
            Pending Requests ({pendingSpectators.length + promotionRequests.length})
          </p>
          {!hasPending ? (
            <p className="text-[11px] text-slate-400">No pending requests.</p>
          ) : (
            <>
              {pendingSpectators.map((req) => (
                <div
                  key={`spec-req-${req.userId}`}
                  className="flex items-center justify-between rounded-lg bg-blue-50/70 px-2 py-1"
                >
                  <span className="truncate font-semibold text-slate-800">
                    {req.name} <span className="text-[10px] text-blue-700">(Watch)</span>
                  </span>
                  {isHost && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void callPatch(
                            { action: 'approve_spectator', targetUserId: req.userId },
                            `${req.name} approved to watch`,
                          )
                        }
                        className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100 cursor-pointer"
                        title="Approve"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void callPatch(
                            { action: 'reject_spectator', targetUserId: req.userId },
                            `${req.name} declined`,
                          )
                        }
                        className="rounded p-0.5 text-rose-600 hover:bg-rose-100 cursor-pointer"
                        title="Reject"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {promotionRequests.map((req) => (
                <div
                  key={`promo-req-${req.userId}`}
                  className="flex items-center justify-between rounded-lg bg-indigo-50/70 px-2 py-1"
                >
                  <span className="truncate font-semibold text-slate-800">
                    {req.name} <span className="text-[10px] text-indigo-700">(Play)</span>
                  </span>
                  {isHost && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void callPatch(
                            { action: 'approve_promotion', targetUserId: req.userId },
                            `${req.name} promoted to player`,
                          )
                        }
                        className="rounded p-0.5 text-emerald-600 hover:bg-emerald-100 cursor-pointer"
                        title="Approve Promotion"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void callPatch({ action: 'reject_promotion', targetUserId: req.userId })
                        }
                        className="rounded p-0.5 text-rose-600 hover:bg-rose-100 cursor-pointer"
                        title="Reject Promotion"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </GlassCard>
  )
}
