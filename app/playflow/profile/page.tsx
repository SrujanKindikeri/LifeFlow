'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Bell,
  Calendar,
  Camera,
  Check,
  Copy,
  Crown,
  Dices,
  Edit3,
  Flame,
  Gamepad2,
  Grid3X3,
  KeyRound,
  Landmark,
  Loader2,
  Palette,
  Save,
  Settings,
  Shield,
  Volume2,
  X,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { useTheme } from '@/components/providers/ThemeProvider'
import { invalidateAuthMeCache } from '@/lib/auth/clientMeCache'

interface ProfileData {
  userId: string
  displayName: string
  username: string
  publicId: string
  avatar: string | null
  bio: string
  favoriteGame: 'ludo' | 'chess' | 'none'
  isOnline: boolean
  createdAt: string | null
}

interface ProfileSettingsData {
  theme: 'light' | 'dark' | 'system'
  favoriteGame: 'ludo' | 'chess' | 'none'
  defaultGame: 'ludo' | 'chess' | 'none'
  soundEnabled: boolean
  showOnlineStatus: boolean
  profileVisibility: 'everyone' | 'friends' | 'private'
  allowFriendRequests: boolean
  gameInvitePreference: 'everyone' | 'friends' | 'none'
  friendRequestNotifications: boolean
  gameInviteNotifications: boolean
  matchResultNotifications: boolean
}

interface StatsData {
  totalMatches: number
  wins: number
  losses: number
  draws: number
  winPercentage: number
  ludo: {
    totalMatches: number
    wins: number
    losses: number
    winPercentage: number
    currentStreak: number
    bestStreak: number
  }
  chess: {
    totalMatches: number
    wins: number
    losses: number
    draws: number
    winPercentage: number
    ratings: { bullet: number; blitz: number; rapid: number }
    currentStreak: number
    bestStreak: number
  }
  xo?: {
    totalMatches: number
    wins: number
    losses: number
    draws: number
    winPercentage: number
    currentStreak: number
    bestStreak: number
    breakdown: {
      easy: { games: number; wins: number; losses: number; draws: number }
      medium: { games: number; wins: number; losses: number; draws: number }
      hard: { games: number; wins: number; losses: number; draws: number }
      multiplayer: { games: number; wins: number; losses: number; draws: number }
    }
  }
  tycoon?: {
    totalMatches: number
    wins: number
    losses: number
    winPercentage: number
    currentStreak: number
    bestStreak: number
    breakdown: {
      easy: { games: number; wins: number; losses: number }
      medium: { games: number; wins: number; losses: number }
      hard: { games: number; wins: number; losses: number }
      multiplayer: { games: number; wins: number; losses: number }
    }
  }
}

export default function PlayFlowProfilePage() {
  const { success, error } = useToast()
  const { appearance, applyAppearance } = useTheme()

  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [settings, setSettings] = useState<ProfileSettingsData | null>(null)
  const [stats, setStats] = useState<StatsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [authExpired, setAuthExpired] = useState(false)
  const [copiedId, setCopiedId] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const requestIdRef = useRef(0)

  // Edit Profile Modal State
  const [editOpen, setEditOpen] = useState(false)
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileFormError, setProfileFormError] = useState<string | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [bio, setBio] = useState('')
  const [favoriteGame, setFavoriteGame] = useState<'ludo' | 'chess' | 'none'>('none')
  const [avatar, setAvatar] = useState<string | null>(null)

  // Settings Modal State
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [draftSettings, setDraftSettings] = useState<ProfileSettingsData>({
    theme: 'light',
    favoriteGame: 'none',
    defaultGame: 'none',
    soundEnabled: true,
    showOnlineStatus: true,
    profileVisibility: 'friends',
    allowFriendRequests: true,
    gameInvitePreference: 'friends',
    friendRequestNotifications: true,
    gameInviteNotifications: true,
    matchResultNotifications: true,
  })
  const [draftDisplayName, setDraftDisplayName] = useState('')
  const [draftUsername, setDraftUsername] = useState('')
  const [draftAvatar, setDraftAvatar] = useState<string | null>(null)

  // Password Change State inside Settings Modal
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)

  const syncProfileForm = useCallback((p: ProfileData) => {
    setDisplayName(p.displayName || '')
    setUsername(p.username || '')
    setBio(p.bio || '')
    setFavoriteGame(p.favoriteGame || 'none')
    setAvatar(p.avatar ?? null)
    setProfileFormError(null)
  }, [])

  const syncSettingsForm = useCallback((p: ProfileData, s: ProfileSettingsData) => {
    setDraftDisplayName(p.displayName || '')
    setDraftUsername(p.username || '')
    setDraftAvatar(p.avatar ?? null)
    setDraftSettings({ ...s })
    setCurrentPassword('')
    setNewPassword('')
    setSettingsError(null)
  }, [])

  const loadProfile = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const reqId = ++requestIdRef.current

    setLoading(true)
    setLoadError(null)
    setAuthExpired(false)

    try {
      const res = await fetch('/api/playflow/profile', {
        cache: 'no-store',
        credentials: 'include',
        signal: controller.signal,
      })

      if (reqId !== requestIdRef.current) return

      if (res.status === 401) {
        const d = await res.json().catch(() => ({}))
        setAuthExpired(true)
        setLoadError(d.error || 'Your session has expired. Please sign in again.')
        return
      }

      const d = await res.json().catch(() => null)
      if (reqId !== requestIdRef.current) return

      if (!res.ok || !d?.profile) {
        const msg = d?.error || 'Could not load your PlayFlow profile. Please try again.'
        setLoadError(msg)
        error(msg)
        return
      }

      setProfile(d.profile)
      syncProfileForm(d.profile)

      const safeSettings: ProfileSettingsData = d.settings ?? {
        theme: 'light',
        favoriteGame: d.profile.favoriteGame ?? 'none',
        defaultGame: 'none',
        soundEnabled: true,
        showOnlineStatus: d.profile.isOnline !== false,
        profileVisibility: 'friends',
        allowFriendRequests: true,
        gameInvitePreference: 'friends',
        friendRequestNotifications: true,
        gameInviteNotifications: true,
        matchResultNotifications: true,
      }
      setSettings(safeSettings)
      syncSettingsForm(d.profile, safeSettings)

      const safeStats: StatsData = d.stats ?? {
        totalMatches: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        winPercentage: 0,
        ludo: { totalMatches: 0, wins: 0, losses: 0, winPercentage: 0, currentStreak: 0, bestStreak: 0 },
        chess: {
          totalMatches: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          winPercentage: 0,
          ratings: { bullet: 1200, blitz: 1200, rapid: 1200 },
          currentStreak: 0,
          bestStreak: 0,
        },
      }
      setStats(safeStats)
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (reqId !== requestIdRef.current) return
      const msg = 'Unable to reach PlayFlow right now. Check your connection and retry.'
      setLoadError(msg)
      error(msg)
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [error, syncProfileForm, syncSettingsForm])

  useEffect(() => {
    void loadProfile()
    return () => {
      abortRef.current?.abort()
    }
  }, [loadProfile])

  async function handleCopyId(id: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(id)
      } else {
        const ta = document.createElement('textarea')
        ta.value = id
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      setCopiedId(true)
      success('LifeFlow ID copied!')
      setTimeout(() => setCopiedId(false), 2000)
    } catch {
      error('Could not copy LifeFlow ID.')
    }
  }

  function handleAvatarUpload(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (v: string | null) => void,
    errSetter: (v: string | null) => void,
  ) {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 1_000_000) {
      errSetter('Profile picture must be under 1 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setter(reader.result)
        errSetter(null)
      }
    }
    reader.readAsDataURL(file)
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault()
    setProfileFormError(null)
    if (displayName.trim().length < 2) {
      setProfileFormError('Display name must be at least 2 characters.')
      return
    }
    if (username.trim().length < 2 || !/^[a-zA-Z0-9._-]+$/.test(username.trim())) {
      setProfileFormError('Username must be 2–40 chars (letters, numbers, ., _, -).')
      return
    }

    setSavingProfile(true)
    try {
      const res = await fetch('/api/playflow/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim(),
          username: username.trim(),
          bio: bio.trim(),
          favoriteGame,
          avatar,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setProfileFormError(d.error || 'Could not save profile changes.')
        return
      }
      if (d.profile) {
        setProfile(d.profile)
        syncProfileForm(d.profile)
      }
      if (d.settings) setSettings(d.settings)
      invalidateAuthMeCache()
      setEditOpen(false)
      success('PlayFlow profile updated!')
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault()
    setSettingsError(null)
    if (draftDisplayName.trim().length < 2) {
      setSettingsError('Display name must be at least 2 characters.')
      return
    }
    if (draftUsername.trim().length < 2 || !/^[a-zA-Z0-9._-]+$/.test(draftUsername.trim())) {
      setSettingsError('Username must be 2–40 chars (letters, numbers, ., _, -).')
      return
    }

    setSavingSettings(true)
    try {
      const res = await fetch('/api/playflow/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: draftDisplayName.trim(),
          username: draftUsername.trim(),
          avatar: draftAvatar,
          ...draftSettings,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSettingsError(d.error || 'Could not save settings.')
        return
      }
      if (d.profile) {
        setProfile(d.profile)
        syncProfileForm(d.profile)
      }
      if (d.settings) {
        setSettings(d.settings)
        applyAppearance({ ...appearance, theme: d.settings.theme })
      }
      invalidateAuthMeCache()
      setSettingsOpen(false)
      success('PlayFlow settings saved!')
    } finally {
      setSavingSettings(false)
    }
  }

  async function handleChangePassword() {
    setSettingsError(null)
    if (!currentPassword || newPassword.length < 8) {
      setSettingsError('Enter your current password and a new password of at least 8 characters.')
      return
    }
    setChangingPassword(true)
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'changePassword',
          currentPassword,
          newPassword,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSettingsError(d.error || 'Could not update password.')
        return
      }
      setCurrentPassword('')
      setNewPassword('')
      success('Password updated successfully!')
    } finally {
      setChangingPassword(false)
    }
  }

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading PlayFlow Profile">
        <div className="overflow-hidden rounded-3xl border border-white/70 bg-white/85 shadow-sm backdrop-blur-xl">
          <div className="h-20 w-full animate-pulse bg-blue-500/30" />
          <div className="px-5 pb-6 sm:px-7">
            <div className="-mt-11 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex items-end gap-4">
                <div className="h-22 w-22 shrink-0 animate-pulse rounded-2xl border-4 border-white bg-slate-200" />
                <div className="space-y-2 pb-1">
                  <div className="h-6 w-44 animate-pulse rounded-lg bg-slate-200" />
                  <div className="h-4 w-32 animate-pulse rounded-md bg-slate-100" />
                </div>
              </div>
              <div className="h-9 w-28 animate-pulse rounded-xl bg-slate-200" />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <GlassCard key={i} className="p-4 space-y-2">
              <div className="h-3 w-20 animate-pulse rounded bg-slate-200" />
              <div className="h-7 w-14 animate-pulse rounded bg-slate-200" />
            </GlassCard>
          ))}
        </div>
      </div>
    )
  }

  if (authExpired) {
    return (
      <GlassCard className="p-8 text-center space-y-3">
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          {loadError || 'Your session has expired. Please sign in again.'}
        </p>
        <div className="flex items-center justify-center gap-2">
          <Link
            href="/login"
            className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            Sign In
          </Link>
          <GlassButton variant="secondary" size="sm" onClick={() => void loadProfile()}>
            Retry
          </GlassButton>
        </div>
      </GlassCard>
    )
  }

  if (loadError || !profile || !stats || !settings) {
    return (
      <GlassCard className="p-8 text-center space-y-3">
        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
          Could not load your PlayFlow profile.
        </p>
        {loadError && (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {loadError}
          </p>
        )}
        <GlassButton variant="primary" size="sm" onClick={() => void loadProfile()}>
          Retry
        </GlassButton>
      </GlassCard>
    )
  }

  const favLabel =
    profile.favoriteGame === 'ludo'
      ? 'Ludo Party'
      : profile.favoriteGame === 'chess'
        ? 'Chess Arena'
        : 'Not selected'

  const winPercentage =
    stats.totalMatches > 0 ? Math.round((stats.wins / stats.totalMatches) * 100) : 0

  return (
    <div className="space-y-6">
      {/* 1. Profile Header */}
      <div className="overflow-hidden rounded-3xl border border-white/70 bg-white/85 shadow-sm backdrop-blur-xl">
        <div className="h-20 w-full bg-gradient-to-r from-blue-600/90 via-blue-500/85 to-sky-400/80" />

        <div className="px-5 pb-6 sm:px-7">
          <div className="-mt-11 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end min-w-0">
              {profile.avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.avatar}
                  alt={profile.displayName}
                  className="h-22 w-22 shrink-0 rounded-2xl border-4 border-white object-cover shadow-md bg-white"
                />
              ) : (
                <div className="flex h-22 w-22 shrink-0 items-center justify-center rounded-2xl border-4 border-white bg-blue-50 text-3xl font-extrabold text-blue-600 shadow-md">
                  {(profile.displayName || 'P').charAt(0).toUpperCase()}
                </div>
              )}

              <div className="min-w-0 pt-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 truncate">
                    {profile.displayName}
                  </h1>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      profile.isOnline
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        profile.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    {profile.isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
                  <span className="font-mono font-medium text-slate-700">@{profile.username}</span>

                  <button
                    type="button"
                    onClick={() => void handleCopyId(profile.publicId)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-blue-200/80 bg-blue-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-blue-700 transition hover:bg-blue-100 cursor-pointer"
                  >
                    {profile.publicId}
                    {copiedId ? <Check size={11} /> : <Copy size={11} />}
                  </button>

                  {profile.createdAt && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar size={12} />
                      Joined {new Date(profile.createdAt).toLocaleDateString()}
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
                    <Gamepad2 size={12} className="text-blue-600" />
                    {favLabel}
                  </span>
                </div>

                {profile.bio && (
                  <p className="max-w-2xl text-xs leading-relaxed text-slate-600 pt-0.5">
                    {profile.bio}
                  </p>
                )}
              </div>
            </div>

            <div className="shrink-0">
              <GlassButton
                variant="primary"
                size="md"
                onClick={() => {
                  syncProfileForm(profile)
                  setEditOpen(true)
                }}
                icon={<Edit3 size={15} />}
              >
                Edit Profile
              </GlassButton>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Gaming Statistics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="flex flex-col justify-between rounded-2xl border border-white/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Games Played</p>
          <p className="mt-2 text-3xl font-extrabold text-slate-900">{stats.totalMatches}</p>
        </div>
        <div className="flex flex-col justify-between rounded-2xl border border-white/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Wins</p>
          <p className="mt-2 text-3xl font-extrabold text-emerald-600">{stats.wins}</p>
        </div>
        <div className="flex flex-col justify-between rounded-2xl border border-white/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Losses</p>
          <p className="mt-2 text-3xl font-extrabold text-rose-600">{stats.losses}</p>
        </div>
        <div className="flex flex-col justify-between rounded-2xl border border-white/70 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Win Percentage</p>
          <p className="mt-2 text-3xl font-extrabold text-blue-600">{winPercentage}%</p>
        </div>
      </div>

      {/* 3 & 4. Ludo Party Statistics & Chess Arena Statistics */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <GlassCard level="regular" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Dices size={18} />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Ludo Party Statistics</h2>
                <p className="text-[11px] text-slate-500">Board matches &amp; win streaks</p>
              </div>
            </div>
            <Link href="/playflow/ludo" className="text-xs font-semibold text-blue-600 hover:underline">
              Play →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 text-center">
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Matches</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{stats.ludo.totalMatches}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Wins</p>
              <p className="mt-0.5 text-lg font-bold text-emerald-600">{stats.ludo.wins}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Win %</p>
              <p className="mt-0.5 text-lg font-bold text-blue-600">{stats.ludo.winPercentage}%</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Current</p>
              <p className="mt-0.5 inline-flex items-center justify-center gap-0.5 text-lg font-bold text-amber-600">
                <Flame size={14} />
                {stats.ludo.currentStreak}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Best</p>
              <p className="mt-0.5 text-lg font-bold text-amber-600">{stats.ludo.bestStreak}</p>
            </div>
          </div>
        </GlassCard>

        <GlassCard level="regular" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Crown size={18} />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Chess Arena Statistics</h2>
                <p className="text-[11px] text-slate-500">Elo ratings &amp; classical record</p>
              </div>
            </div>
            <Link href="/playflow/chess" className="text-xs font-semibold text-blue-600 hover:underline">
              Play →
            </Link>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-blue-50/70 p-2.5">
              <p className="text-[11px] font-medium text-slate-500">Bullet Elo</p>
              <p className="mt-0.5 text-lg font-extrabold text-blue-600">{stats.chess.ratings.bullet}</p>
            </div>
            <div className="rounded-xl bg-blue-50/70 p-2.5">
              <p className="text-[11px] font-medium text-slate-500">Blitz Elo</p>
              <p className="mt-0.5 text-lg font-extrabold text-blue-600">{stats.chess.ratings.blitz}</p>
            </div>
            <div className="rounded-xl bg-blue-50/70 p-2.5">
              <p className="text-[11px] font-medium text-slate-500">Rapid Elo</p>
              <p className="mt-0.5 text-lg font-extrabold text-blue-600">{stats.chess.ratings.rapid}</p>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded-xl bg-slate-50/90 p-2">
              <p className="text-[11px] text-slate-500">Matches</p>
              <p className="text-sm font-bold text-slate-900">{stats.chess.totalMatches}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2">
              <p className="text-[11px] text-slate-500">Wins</p>
              <p className="text-sm font-bold text-emerald-600">{stats.chess.wins}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2">
              <p className="text-[11px] text-slate-500">Losses</p>
              <p className="text-sm font-bold text-rose-600">{stats.chess.losses}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2">
              <p className="text-[11px] text-slate-500">Win %</p>
              <p className="text-sm font-bold text-blue-600">{stats.chess.winPercentage}%</p>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* 5. X & O Statistics */}
      {stats.xo && (
        <GlassCard level="regular" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Grid3X3 size={18} />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">X &amp; O Statistics</h2>
                <p className="text-[11px] text-slate-500">Single-player AI &amp; multiplayer record</p>
              </div>
            </div>
            <Link href="/playflow/xo" className="text-xs font-semibold text-blue-600 hover:underline">
              Play →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 text-center">
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Games</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{stats.xo.totalMatches}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Wins</p>
              <p className="mt-0.5 text-lg font-bold text-emerald-600">{stats.xo.wins}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Losses</p>
              <p className="mt-0.5 text-lg font-bold text-rose-600">{stats.xo.losses}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Draws</p>
              <p className="mt-0.5 text-lg font-bold text-amber-600">{stats.xo.draws}</p>
            </div>
            <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Win %</p>
              <p className="mt-0.5 text-lg font-bold text-blue-600">{stats.xo.winPercentage}%</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
            {(
              [
                { key: 'easy', label: 'AI Easy' },
                { key: 'medium', label: 'AI Medium' },
                { key: 'hard', label: 'AI Hard' },
                { key: 'multiplayer', label: 'Multiplayer' },
              ] as const
            ).map((b) => {
              const item = stats.xo!.breakdown[b.key]
              return (
                <div key={b.key} className="rounded-xl bg-slate-50/80 px-3 py-2">
                  <p className="font-semibold text-slate-700">{b.label}</p>
                  <p className="text-[11px] text-slate-500">
                    {item.games}G • {item.wins}W / {item.losses}L / {item.draws}D
                  </p>
                </div>
              )
            })}
          </div>
        </GlassCard>
      )}

      {/* 6. Property Tycoon Statistics */}
      {stats.tycoon && (
        <GlassCard level="regular" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Landmark size={18} />
              </span>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Property Tycoon Statistics</h2>
                <p className="text-[11px] text-slate-500">Real-estate &amp; multiplayer record</p>
              </div>
            </div>
            <Link href="/playflow/tycoon" className="text-xs font-semibold text-blue-600 hover:underline">
              Play →
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-center">
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Games</p>
              <p className="mt-0.5 text-lg font-bold text-slate-900">{stats.tycoon.totalMatches}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Wins</p>
              <p className="mt-0.5 text-lg font-bold text-emerald-600">{stats.tycoon.wins}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Losses</p>
              <p className="mt-0.5 text-lg font-bold text-rose-600">{stats.tycoon.losses}</p>
            </div>
            <div className="rounded-xl bg-slate-50/90 p-2.5">
              <p className="text-[11px] text-slate-500">Win %</p>
              <p className="mt-0.5 text-lg font-bold text-blue-600">{stats.tycoon.winPercentage}%</p>
            </div>
          </div>
        </GlassCard>
      )}

      {/* 6. Profile Settings Card */}
      <GlassCard level="regular" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Settings size={18} />
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">Profile Settings</h2>
              <p className="text-xs text-slate-500">
                Manage account details, appearance theme, game preferences, privacy, and notifications.
              </p>
            </div>
          </div>
          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => {
              syncSettingsForm(profile, settings)
              setSettingsOpen(true)
            }}
            icon={<Settings size={14} />}
          >
            Settings
          </GlassButton>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
          <div className="rounded-xl bg-slate-50/85 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Palette size={12} className="text-blue-600" />
              Appearance
            </p>
            <p className="mt-0.5 font-bold capitalize text-slate-900">{settings.theme}</p>
          </div>
          <div className="rounded-xl bg-slate-50/85 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Volume2 size={12} className="text-blue-600" />
              Sound Effects
            </p>
            <p className="mt-0.5 font-bold text-slate-900">{settings.soundEnabled ? 'On' : 'Off'}</p>
          </div>
          <div className="rounded-xl bg-slate-50/85 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Shield size={12} className="text-blue-600" />
              Profile Privacy
            </p>
            <p className="mt-0.5 font-bold capitalize text-slate-900">{settings.profileVisibility}</p>
          </div>
          <div className="rounded-xl bg-slate-50/85 px-3.5 py-2.5">
            <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Bell size={12} className="text-blue-600" />
              Game Invites
            </p>
            <p className="mt-0.5 font-bold capitalize text-slate-900">
              {settings.gameInvitePreference === 'none' ? 'Disabled' : settings.gameInvitePreference}
            </p>
          </div>
        </div>
      </GlassCard>

      {/* Edit Profile Modal */}
      {editOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Edit PlayFlow Profile"
        >
          <GlassCard level="elevated" className="w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Edit PlayFlow Profile</h2>
              <button
                type="button"
                aria-label="Close edit profile modal"
                onClick={() => setEditOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {profileFormError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {profileFormError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
              <div className="flex items-center gap-4">
                {avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatar}
                    alt={displayName}
                    className="h-16 w-16 rounded-2xl object-cover border border-slate-200"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-50 text-xl font-bold text-blue-600">
                    {(displayName || 'P').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Camera size={14} />
                    Change Avatar
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAvatarUpload(e, setAvatar, setProfileFormError)}
                      className="hidden"
                    />
                  </label>
                  {avatar && (
                    <button
                      type="button"
                      onClick={() => setAvatar(null)}
                      className="text-xs font-medium text-rose-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Display Name</label>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={60}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={40}
                    required
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Favorite Game</label>
                <select
                  value={favoriteGame}
                  onChange={(e) => setFavoriteGame(e.target.value as 'ludo' | 'chess' | 'none')}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                >
                  <option value="none">Not selected</option>
                  <option value="ludo">Ludo Party</option>
                  <option value="chess">Chess Arena</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Short Bio</label>
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  rows={3}
                  maxLength={240}
                  placeholder="Tell PlayFlow players about your playstyle..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <GlassButton type="button" variant="secondary" size="sm" disabled={savingProfile} onClick={() => setEditOpen(false)}>
                  Cancel
                </GlassButton>
                <GlassButton type="submit" variant="primary" size="sm" loading={savingProfile} icon={<Save size={14} />}>
                  Save Changes
                </GlassButton>
              </div>
            </form>
          </GlassCard>
        </div>
      )}

      {/* PlayFlow Settings Modal */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="PlayFlow Settings"
        >
          <GlassCard level="elevated" className="w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Settings size={18} className="text-blue-600" />
                <h2 className="text-lg font-bold text-slate-900">PlayFlow Settings</h2>
              </div>
              <button
                type="button"
                aria-label="Close settings modal"
                onClick={() => setSettingsOpen(false)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {settingsError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {settingsError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5">
              {/* Account Settings */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Account Settings</h3>
                <div className="flex items-center gap-3">
                  {draftAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={draftAvatar} alt={draftDisplayName} className="h-12 w-12 rounded-xl object-cover border border-slate-200" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-base font-bold text-blue-600">
                      {(draftDisplayName || 'P').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                    <Camera size={13} />
                    Update Picture
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleAvatarUpload(e, setDraftAvatar, setSettingsError)}
                      className="hidden"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Display Name</label>
                    <input
                      type="text"
                      value={draftDisplayName}
                      onChange={(e) => setDraftDisplayName(e.target.value)}
                      maxLength={60}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                    <input
                      type="text"
                      value={draftUsername}
                      onChange={(e) => setDraftUsername(e.target.value)}
                      maxLength={40}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Appearance */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Appearance</h3>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { key: 'light', label: 'Light Mode' },
                      { key: 'dark', label: 'Dark Mode' },
                      { key: 'system', label: 'Follow System' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setDraftSettings((s) => ({ ...s, theme: opt.key }))}
                      className={`rounded-xl px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                        draftSettings.theme === opt.key
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Game Preferences */}
              <div className="space-y-3 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Game Preferences</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Favorite Game</label>
                    <select
                      value={draftSettings.favoriteGame}
                      onChange={(e) =>
                        setDraftSettings((s) => ({ ...s, favoriteGame: e.target.value as 'ludo' | 'chess' | 'none' }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                    >
                      <option value="none">Not selected</option>
                      <option value="ludo">Ludo Party</option>
                      <option value="chess">Chess Arena</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Default Game</label>
                    <select
                      value={draftSettings.defaultGame}
                      onChange={(e) =>
                        setDraftSettings((s) => ({ ...s, defaultGame: e.target.value as 'ludo' | 'chess' | 'none' }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                    >
                      <option value="none">PlayFlow Home</option>
                      <option value="ludo">Ludo Party</option>
                      <option value="chess">Chess Arena</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Game Invitations</label>
                    <select
                      value={draftSettings.gameInvitePreference}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          gameInvitePreference: e.target.value as 'everyone' | 'friends' | 'none',
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="friends">Friends Only</option>
                      <option value="none">Disabled</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Sound Effects</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.soundEnabled}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, soundEnabled: e.target.checked }))}
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
              </div>

              {/* Privacy */}
              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Privacy</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Profile Visibility</label>
                    <select
                      value={draftSettings.profileVisibility}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          profileVisibility: e.target.value as 'everyone' | 'friends' | 'private',
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="friends">Friends Only</option>
                      <option value="private">Private</option>
                    </select>
                  </div>
                  <div className="flex items-end">
                    <label className="flex w-full items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                      <span>Show Online Status</span>
                      <input
                        type="checkbox"
                        checked={draftSettings.showOnlineStatus}
                        onChange={(e) => setDraftSettings((s) => ({ ...s, showOnlineStatus: e.target.checked }))}
                        className="h-4 w-4 accent-blue-600"
                      />
                    </label>
                  </div>
                </div>
                <label className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Allow Friend Requests</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.allowFriendRequests}
                    onChange={(e) => setDraftSettings((s) => ({ ...s, allowFriendRequests: e.target.checked }))}
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
              </div>

              {/* Notifications */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Notifications</h3>
                <label className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Friend Request Notifications</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.friendRequestNotifications}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, friendRequestNotifications: e.target.checked }))
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Game Invitation Notifications</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.gameInviteNotifications}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, gameInviteNotifications: e.target.checked }))
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Match Result Notifications</span>
                  <input
                    type="checkbox"
                    checked={draftSettings.matchResultNotifications}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, matchResultNotifications: e.target.checked }))
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <GlassButton type="button" variant="secondary" size="sm" disabled={savingSettings} onClick={() => setSettingsOpen(false)}>
                  Cancel
                </GlassButton>
                <GlassButton type="submit" variant="primary" size="sm" loading={savingSettings} icon={<Save size={14} />}>
                  Save Changes
                </GlassButton>
              </div>
            </form>

            {/* Change Password (Secure Existing Account Flow) */}
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                <KeyRound size={13} className="text-blue-600" />
                Change Password
              </h3>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <GlassButton
                type="button"
                variant="secondary"
                size="xs"
                loading={changingPassword}
                onClick={() => void handleChangePassword()}
              >
                Update Password
              </GlassButton>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
