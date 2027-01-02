'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  User,
  Film,
  Tv,
  Shield,
  Bell,
  Palette,
  Save,
  KeyRound,
  LogOut,
  LayoutDashboard,
  Laptop,
  Check,
  Copy,
  ExternalLink,
  Flag,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { ALL_ENTERTAINMENT_GENRES } from '@/lib/entertainment/catalog'
import { invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { ReportSupportModal } from '@/components/support/ReportSupportModal'

type ProfileTab =
  | 'account'
  | 'preferences'
  | 'watch_together'
  | 'privacy_security'
  | 'notifications'
  | 'appearance'
  | 'support_report'

interface SupportTicketSummary {
  id: string
  subject: string
  category: string
  priority: string
  status: string
  createdAt: string
}

interface UserAccountInfo {
  id: string
  name: string
  email: string
  publicId: string
  avatar: string | null
  createdAt: string | null
  twoFactorEnabled: boolean
  emailOtpEnabled: boolean
}

interface EntertainmentSettingsState {
  displayName: string
  username: string
  bio: string
  coverImage: string
  favoriteGenres: string[]
  preferredLanguages: string[]
  subtitlesEnabled: boolean
  preferredSubtitleLanguage: string
  defaultQuality: 'auto' | '1080p' | '720p' | '480p'
  autoplayNext: boolean
  contentPreference: 'all' | 'family_friendly' | 'mature'
  defaultRoomPrivacy: 'private' | 'friends' | 'public'
  allowFriendRequests: boolean
  allowRoomInvites: 'everyone' | 'friends' | 'none'
  allowRoomChat: boolean
  preferredMicEnabled: boolean
  preferredCameraEnabled: boolean
  watchTogetherNotifications: boolean
  autoSyncPlayback: boolean
  showOnlineStatus: boolean
  notifications: {
    friendRequests: boolean
    roomInvitations: boolean
    watchPartyActivity: boolean
    friendActivity: boolean
    productUpdates: boolean
  }
  appearance: {
    theme: 'light' | 'dark' | 'system'
    accentColor: string
    compactMode: boolean
    reducedMotion: boolean
  }
}

interface ActiveSessionItem {
  id: string
  deviceName: string
  platform: string
  browser: string
  os: string
  lastActiveAt: string
  isCurrent: boolean
}

interface LoginHistoryItem {
  id: string
  eventType: string
  outcome: string
  deviceCategory: string
  browser: string
  createdAt: string | null
}

interface BlockedUserItem {
  friendshipId: string
  userId: string
  name: string
  publicId: string
}

const LANGUAGES = ['English', 'Hindi', 'Spanish', 'French', 'Japanese', 'Korean', 'German']

const COVER_PRESETS = [
  { label: 'LifeFlow Blue', value: 'linear-gradient(135deg, #2563EB 0%, #4F46E5 55%, #0EA5E9 100%)' },
  { label: 'Ocean Mist', value: 'linear-gradient(135deg, #0284C7 0%, #0D9488 100%)' },
  { label: 'Twilight Indigo', value: 'linear-gradient(135deg, #312E81 0%, #6D28D9 100%)' },
  { label: 'Warm Sunset', value: 'linear-gradient(135deg, #EA580C 0%, #E11D48 100%)' },
]

const ACCENT_COLORS = [
  { label: 'LifeFlow Blue', value: '#2563EB' },
  { label: 'Indigo', value: '#4F46E5' },
  { label: 'Violet', value: '#7C3AED' },
  { label: 'Emerald', value: '#059669' },
  { label: 'Rose', value: '#E11D48' },
]

export default function EntertainmentProfilePage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [activeTab, setActiveTab] = useState<ProfileTab>('account')
  const [supportOpen, setSupportOpen] = useState(false)
  const [supportTickets, setSupportTickets] = useState<SupportTicketSummary[]>([])
  const [supportLoading, setSupportLoading] = useState(false)
  const [loading, setLoading] = useState(true)

  async function loadSupportTickets() {
    setSupportLoading(true)
    try {
      const res = await fetch('/api/support/tickets?module=entertainment', { cache: 'no-store' })
      if (res.ok) {
        const json = await res.json()
        setSupportTickets(json.tickets ?? json.data?.tickets ?? [])
      }
    } finally {
      setSupportLoading(false)
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const tab = new URLSearchParams(window.location.search).get('tab') as ProfileTab | null
    if (
      tab &&
      [
        'account',
        'preferences',
        'watch_together',
        'privacy_security',
        'notifications',
        'appearance',
        'support_report',
      ].includes(tab)
    ) {
      setActiveTab(tab)
    }
  }, [])

  useEffect(() => {
    if (activeTab === 'support_report') {
      void loadSupportTickets()
    }
  }, [activeTab])
  const [saving, setSaving] = useState(false)
  const [copiedId, setCopiedId] = useState(false)

  const [account, setAccount] = useState<UserAccountInfo | null>(null)
  const [fullName, setFullName] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')
  const [settings, setSettings] = useState<EntertainmentSettingsState>({
    displayName: '',
    username: '',
    bio: '',
    coverImage: COVER_PRESETS[0].value,
    favoriteGenres: [],
    preferredLanguages: ['English'],
    subtitlesEnabled: true,
    preferredSubtitleLanguage: 'English',
    defaultQuality: 'auto',
    autoplayNext: true,
    contentPreference: 'all',
    defaultRoomPrivacy: 'friends',
    allowFriendRequests: true,
    allowRoomInvites: 'friends',
    allowRoomChat: true,
    preferredMicEnabled: true,
    preferredCameraEnabled: false,
    watchTogetherNotifications: true,
    autoSyncPlayback: true,
    showOnlineStatus: true,
    notifications: {
      friendRequests: true,
      roomInvitations: true,
      watchPartyActivity: true,
      friendActivity: true,
      productUpdates: false,
    },
    appearance: {
      theme: 'light',
      accentColor: '#2563EB',
      compactMode: false,
      reducedMotion: false,
    },
  })

  const [sessions, setSessions] = useState<ActiveSessionItem[]>([])
  const [loginHistory, setLoginHistory] = useState<LoginHistoryItem[]>([])
  const [blockedUsers, setBlockedUsers] = useState<BlockedUserItem[]>([])

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [changingPassword, setChangingPassword] = useState(false)

  async function handleCopyLifeFlowId(e: React.MouseEvent<HTMLButtonElement>) {
    e.preventDefault()
    e.stopPropagation()
    const value = account?.publicId?.trim()
    if (!value) {
      error('LifeFlow ID is not available yet.')
      return
    }

    let copied = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value)
        copied = true
      } catch {
        copied = false
      }
    }

    if (!copied && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea')
      textarea.value = value
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.top = '-9999px'
      textarea.style.left = '-9999px'
      document.body.appendChild(textarea)
      textarea.focus()
      textarea.select()
      textarea.setSelectionRange(0, value.length)
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      } finally {
        document.body.removeChild(textarea)
      }
    }

    if (copied) {
      setCopiedId(true)
      success('LifeFlow ID copied!')
      setTimeout(() => setCopiedId(false), 2500)
    } else {
      error('Could not copy LifeFlow ID. Please copy it manually.')
    }
  }

  async function loadProfileData() {
    setLoading(true)
    try {
      const [settingsRes, sessionsRes] = await Promise.all([
        fetch('/api/entertainment/settings', { cache: 'no-store' }),
        fetch('/api/auth/sessions', { cache: 'no-store' }),
      ])
      if (settingsRes.ok) {
        const d = await settingsRes.json()
        if (d.user) {
          setAccount(d.user)
          setFullName(d.user.name ?? '')
          setAvatarUrl(d.user.avatar ?? '')
        }
        if (d.settings) setSettings(d.settings)
        setLoginHistory(d.loginHistory ?? [])
        setBlockedUsers(d.blockedUsers ?? [])
      }
      if (sessionsRes.ok) {
        const sd = await sessionsRes.json()
        setSessions(sd.sessions ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadProfileData()
  }, [])

  async function handleSaveSettings(includeAccountFields = false) {
    if (saving) return
    setSaving(true)
    try {
      const payload = {
        ...settings,
        ...(includeAccountFields
          ? {
              fullName: fullName.trim() || undefined,
              avatar: avatarUrl.trim() || null,
            }
          : {}),
      }
      const res = await fetch('/api/entertainment/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json().catch(() => ({}))
      if (res.ok) {
        if (includeAccountFields) {
          invalidateAuthMeCache()
          setAccount((prev) =>
            prev
              ? { ...prev, name: d.name ?? fullName, avatar: d.avatar ?? (avatarUrl || null) }
              : prev,
          )
        }
        success('Profile & settings saved!')
      } else {
        error(d.error || 'Could not save changes.')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault()
    if (changingPassword) return
    if (!currentPassword || !newPassword) {
      error('Enter your current and new password.')
      return
    }
    if (newPassword !== confirmPassword) {
      error('New passwords do not match.')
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
      if (res.ok) {
        success('Password updated successfully!')
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
      } else {
        error(d.error || 'Could not update password.')
      }
    } finally {
      setChangingPassword(false)
    }
  }

  async function handleSignOutAllDevices() {
    const res = await fetch('/api/auth/logout-all', { method: 'POST' })
    if (res.ok) {
      success('Signed out of all devices.')
      window.location.assign('/login?reason=manual')
    } else {
      error('Unable to revoke sessions.')
    }
  }

  async function handleUnblock(friendshipId: string) {
    const res = await fetch('/api/entertainment/friends', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ friendshipId, action: 'remove' }),
    })
    if (res.ok) {
      setBlockedUsers((prev) => prev.filter((b) => b.friendshipId !== friendshipId))
      success('User unblocked.')
    }
  }

  async function handleSwitchPersonal() {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('lifeflow_last_experience', 'personal')
    }
    await fetch('/api/experience', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ experience: 'personal' }),
    }).catch(() => {})
    router.push('/app/dashboard')
  }

  function toggleArrayValue(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
  }

  if (loading) {
    return <div className="h-72 rounded-2xl glass animate-pulse" />
  }

  const initials =
    (account?.name || 'LF')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || 'LF'

  const coverStyle = settings.coverImage.startsWith('http')
    ? { backgroundImage: `url(${settings.coverImage})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { background: settings.coverImage }

  const TABS: Array<{ id: ProfileTab; label: string; icon: typeof User }> = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'preferences', label: 'Preferences', icon: Film },
    { id: 'watch_together', label: 'Watch Together', icon: Tv },
    { id: 'privacy_security', label: 'Privacy & Security', icon: Shield },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'appearance', label: 'Appearance', icon: Palette },
    { id: 'support_report', label: 'Support & Report', icon: Flag },
  ]

  return (
    <div className="space-y-6 pb-10 min-w-0">
      {/* Cover & Profile Header Card */}
      <GlassCard padding="none" level="elevated" className="overflow-hidden">
        <div className="h-32 sm:h-40 w-full relative" style={coverStyle}>
          <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
        </div>

        <div className="px-4 sm:px-6 py-4 sm:py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
            <div className="relative -mt-12 sm:-mt-14 z-10 shrink-0 self-start sm:self-auto">
              {account?.avatar ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={account.avatar}
                  alt={account.name}
                  className="w-20 h-20 sm:w-22 sm:h-22 rounded-2xl object-cover ring-4 ring-white/90 shadow-lg"
                />
              ) : (
                <div
                  className="w-20 h-20 sm:w-22 sm:h-22 rounded-2xl flex items-center justify-center text-xl font-bold ring-4 ring-white/90 shadow-lg"
                  style={{ background: 'var(--accent)', color: '#ffffff' }}
                >
                  {initials}
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 flex flex-col justify-center">
              <h1
                className="text-xl sm:text-2xl font-bold leading-snug break-words"
                style={{ color: 'var(--text-primary)' }}
              >
                {account?.name || settings.displayName}
              </h1>
              <p
                className="text-xs mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span className="truncate max-w-full">@{settings.username}</span>
                <span aria-hidden="true">•</span>
                <code className="font-mono font-semibold" style={{ color: 'var(--accent)' }}>
                  {account?.publicId}
                </code>
              </p>
              <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                Member since{' '}
                {account?.createdAt
                  ? new Date(account.createdAt).toLocaleDateString('en-US', {
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'LifeFlow'}
              </p>
            </div>
          </div>

          <div className="shrink-0 self-start sm:self-center">
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => void handleSwitchPersonal()}
              icon={<LayoutDashboard size={14} style={{ color: 'var(--accent)' }} />}
            >
              Switch to Personal
            </GlassButton>
          </div>
        </div>
      </GlassCard>

      {/* Section Navigation Pills */}
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => {
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
              style={
                active
                  ? { background: 'var(--accent)', color: '#ffffff' }
                  : {
                      background: 'var(--glass-regular-bg)',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }
              }
            >
              <t.icon size={14} />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* 1. Account Information */}
      {activeTab === 'account' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <GlassCard className="lg:col-span-2 space-y-4">
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Account Information
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Full Name
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Entertainment Display Name
                </label>
                <input
                  type="text"
                  value={settings.displayName}
                  onChange={(e) => setSettings({ ...settings, displayName: e.target.value })}
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Username
                </label>
                <input
                  type="text"
                  value={settings.username}
                  onChange={(e) => setSettings({ ...settings, username: e.target.value })}
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Email Address
                </label>
                <input
                  type="email"
                  value={account?.email ?? ''}
                  disabled
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm opacity-75"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Account ID (LifeFlow ID)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={account?.publicId ?? ''}
                    readOnly
                    disabled
                    className="glass-input flex-1 min-w-0 px-3 py-2 rounded-xl text-sm font-mono opacity-85"
                  />
                  <GlassButton
                    type="button"
                    variant={copiedId ? 'success' : 'secondary'}
                    size="sm"
                    onClick={(e) => void handleCopyLifeFlowId(e)}
                    icon={copiedId ? <Check size={14} /> : <Copy size={14} />}
                  >
                    {copiedId ? 'Copied' : 'Copy LifeFlow ID'}
                  </GlassButton>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Profile Picture URL
                </label>
                <input
                  type="url"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="https://..."
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Bio
              </label>
              <textarea
                rows={2}
                value={settings.bio}
                onChange={(e) => setSettings({ ...settings, bio: e.target.value })}
                placeholder="Tell friends what genres and films you enjoy…"
                className="glass-input w-full px-3 py-2 rounded-xl text-sm resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-muted)' }}>
                Cover Style
              </label>
              <div className="flex flex-wrap gap-2">
                {COVER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setSettings({ ...settings, coverImage: preset.value })}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer flex items-center gap-1.5"
                    style={{ background: preset.value }}
                  >
                    {settings.coverImage === preset.value && <Check size={12} />}
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <GlassButton
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => void handleSaveSettings(true)}
              icon={<Save size={14} />}
            >
              Save Profile
            </GlassButton>
          </GlassCard>

          {/* Change Password & Manage Account */}
          <div className="space-y-5">
            <GlassCard className="space-y-3.5">
              <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <KeyRound size={15} style={{ color: 'var(--accent)' }} /> Change Password
              </h2>
              <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-3">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password"
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm new password"
                  className="glass-input w-full px-3 py-2 rounded-xl text-sm"
                />
                <GlassButton
                  type="submit"
                  variant="secondary"
                  size="sm"
                  fullWidth
                  loading={changingPassword}
                >
                  Update Password
                </GlassButton>
              </form>
            </GlassCard>

            <GlassCard className="space-y-3">
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Manage Account
              </h2>
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Configure 2FA, recovery codes, or account lifecycle settings.
              </p>
              <Link href="/app/settings/security" className="block">
                <GlassButton variant="secondary" size="sm" fullWidth icon={<ExternalLink size={13} />}>
                  Security &amp; 2FA Settings
                </GlassButton>
              </Link>
              <GlassButton
                variant="danger"
                size="sm"
                fullWidth
                onClick={() => void handleSignOutAllDevices()}
                icon={<LogOut size={13} />}
              >
                Sign Out All Devices
              </GlassButton>
            </GlassCard>
          </div>
        </div>
      )}

      {/* 2. Entertainment Preferences */}
      {activeTab === 'preferences' && (
        <GlassCard className="space-y-5">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Entertainment Preferences
          </h2>

          <div>
            <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
              Favorite Movie Genres
            </p>
            <div className="flex flex-wrap gap-2">
              {ALL_ENTERTAINMENT_GENRES.map((genre) => {
                const selected = settings.favoriteGenres.includes(genre)
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        favoriteGenres: toggleArrayValue(settings.favoriteGenres, genre),
                      })
                    }
                    className="px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors"
                    style={
                      selected
                        ? { background: 'var(--accent)', color: '#ffffff' }
                        : {
                            background: 'var(--glass-subtle-bg)',
                            color: 'var(--text-secondary)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {genre}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
              Preferred Languages
            </p>
            <div className="flex flex-wrap gap-2">
              {LANGUAGES.map((lang) => {
                const selected = settings.preferredLanguages.includes(lang)
                return (
                  <button
                    key={lang}
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        preferredLanguages: toggleArrayValue(settings.preferredLanguages, lang),
                      })
                    }
                    className="px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors"
                    style={
                      selected
                        ? { background: 'var(--accent)', color: '#ffffff' }
                        : {
                            background: 'var(--glass-subtle-bg)',
                            color: 'var(--text-secondary)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {lang}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Default Playback Quality
              </label>
              <select
                value={settings.defaultQuality}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultQuality: e.target.value as EntertainmentSettingsState['defaultQuality'],
                  })
                }
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="auto">Auto</option>
                <option value="1080p">1080p HD</option>
                <option value="720p">720p</option>
                <option value="480p">480p Data Saver</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Preferred Subtitles
              </label>
              <select
                value={settings.preferredSubtitleLanguage}
                onChange={(e) =>
                  setSettings({ ...settings, preferredSubtitleLanguage: e.target.value })
                }
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Content Preferences
              </label>
              <select
                value={settings.contentPreference}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    contentPreference: e.target.value as EntertainmentSettingsState['contentPreference'],
                  })
                }
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="all">All Content</option>
                <option value="family_friendly">Family Friendly</option>
                <option value="mature">Mature</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Enable Subtitles by Default
              </span>
              <input
                type="checkbox"
                checked={settings.subtitlesEnabled}
                onChange={(e) => setSettings({ ...settings, subtitlesEnabled: e.target.checked })}
                className="accent-blue-600 w-4 h-4"
              />
            </label>
            <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Autoplay Next Title
              </span>
              <input
                type="checkbox"
                checked={settings.autoplayNext}
                onChange={(e) => setSettings({ ...settings, autoplayNext: e.target.checked })}
                className="accent-blue-600 w-4 h-4"
              />
            </label>
          </div>

          <GlassButton
            variant="primary"
            size="sm"
            loading={saving}
            onClick={() => void handleSaveSettings(false)}
            icon={<Save size={14} />}
          >
            Save Preferences
          </GlassButton>
        </GlassCard>
      )}

      {/* 3. Watch Together Settings */}
      {activeTab === 'watch_together' && (
        <GlassCard className="space-y-5">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Watch Together Settings
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Default Room Privacy
              </label>
              <select
                value={settings.defaultRoomPrivacy}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    defaultRoomPrivacy: e.target.value as EntertainmentSettingsState['defaultRoomPrivacy'],
                  })
                }
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="private">Private (Invite Only)</option>
                <option value="friends">Friends</option>
                <option value="public">Public</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Allow Friend Invitations
              </label>
              <select
                value={settings.allowRoomInvites}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    allowRoomInvites: e.target.value as EntertainmentSettingsState['allowRoomInvites'],
                  })
                }
                className="glass-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="friends">Friends Only</option>
                <option value="everyone">Everyone</option>
                <option value="none">Disable Invitations</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'allowRoomChat', label: 'Allow chat messages in rooms' },
              { key: 'preferredMicEnabled', label: 'Allow voice communication (mic on)' },
              { key: 'preferredCameraEnabled', label: 'Allow video communication (cam on)' },
              { key: 'watchTogetherNotifications', label: 'In-room Watch Together notifications' },
              { key: 'autoSyncPlayback', label: 'Auto-synchronize playback with host' },
            ].map((item) => (
              <label
                key={item.key}
                className="glass-subtle flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer"
              >
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {item.label}
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[item.key as keyof EntertainmentSettingsState])}
                  onChange={(e) => setSettings({ ...settings, [item.key]: e.target.checked })}
                  className="accent-blue-600 w-4 h-4"
                />
              </label>
            ))}
          </div>

          <GlassButton
            variant="primary"
            size="sm"
            loading={saving}
            onClick={() => void handleSaveSettings(false)}
            icon={<Save size={14} />}
          >
            Save Watch Together Settings
          </GlassButton>
        </GlassCard>
      )}

      {/* 4. Privacy & Security */}
      {activeTab === 'privacy_security' && (
        <div className="space-y-5">
          <GlassCard className="space-y-4">
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Privacy Controls &amp; Account Security
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Allow incoming friend requests
                </span>
                <input
                  type="checkbox"
                  checked={settings.allowFriendRequests}
                  onChange={(e) => setSettings({ ...settings, allowFriendRequests: e.target.checked })}
                  className="accent-blue-600 w-4 h-4"
                />
              </label>
              <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Show online status to friends
                </span>
                <input
                  type="checkbox"
                  checked={settings.showOnlineStatus}
                  onChange={(e) => setSettings({ ...settings, showOnlineStatus: e.target.checked })}
                  className="accent-blue-600 w-4 h-4"
                />
              </label>
            </div>

            <div className="glass-subtle rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>
                2FA Status:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {account?.twoFactorEnabled
                    ? 'Authenticator App Enabled'
                    : account?.emailOtpEnabled
                      ? 'Email OTP Enabled'
                      : 'Standard Password'}
                </strong>
              </span>
              <Link href="/app/settings/security" style={{ color: 'var(--accent)' }} className="font-semibold">
                Configure Security →
              </Link>
            </div>

            <GlassButton
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => void handleSaveSettings(false)}
              icon={<Save size={14} />}
            >
              Save Privacy Controls
            </GlassButton>
          </GlassCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Active Sessions & Device Management */}
            <GlassCard className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                  <Laptop size={15} style={{ color: 'var(--accent)' }} /> Active Sessions ({sessions.length})
                </h3>
                <GlassButton
                  variant="danger"
                  size="xs"
                  onClick={() => void handleSignOutAllDevices()}
                >
                  Revoke All
                </GlassButton>
              </div>
              {sessions.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Current session active.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {sessions.map((s) => (
                    <div key={s.id} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                          {s.deviceName} ({s.browser} • {s.os})
                        </p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          Last active {new Date(s.lastActiveAt).toLocaleString()}
                        </p>
                      </div>
                      {s.isCurrent && (
                        <span
                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                          style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}
                        >
                          Current
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>

            {/* Login History */}
            <GlassCard className="space-y-3">
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Login History
              </h3>
              {loginHistory.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  No recent login events recorded.
                </p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {loginHistory.map((ev) => (
                    <div key={ev.id} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold capitalize truncate" style={{ color: 'var(--text-primary)' }}>
                          {ev.deviceCategory} • {ev.browser}
                        </p>
                        <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {ev.createdAt ? new Date(ev.createdAt).toLocaleString() : ''}
                        </p>
                      </div>
                      <span
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full capitalize"
                        style={{
                          background: ev.outcome === 'success' ? 'var(--success-dim)' : 'var(--danger-dim)',
                          color: ev.outcome === 'success' ? 'var(--success-text)' : 'var(--danger-text)',
                        }}
                      >
                        {ev.outcome}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </GlassCard>
          </div>

          {/* Blocked Users */}
          <GlassCard className="space-y-3">
            <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Blocked Users ({blockedUsers.length})
            </h3>
            {blockedUsers.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                You have not blocked any users.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {blockedUsers.map((b) => (
                  <div key={b.friendshipId} className="glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {b.name}
                      </p>
                      <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {b.publicId}
                      </p>
                    </div>
                    <GlassButton variant="secondary" size="xs" onClick={() => void handleUnblock(b.friendshipId)}>
                      Unblock
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* 5. Notifications */}
      {activeTab === 'notifications' && (
        <GlassCard className="space-y-5">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Entertainment Notifications
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { key: 'friendRequests', label: 'Friend requests' },
              { key: 'roomInvitations', label: 'Room invitations' },
              { key: 'watchPartyActivity', label: 'Watch-party activity' },
              { key: 'friendActivity', label: 'Friend activity' },
              { key: 'productUpdates', label: 'Product updates' },
            ].map((item) => (
              <label
                key={item.key}
                className="glass-subtle flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl cursor-pointer"
              >
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {item.label}
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(
                    settings.notifications[item.key as keyof EntertainmentSettingsState['notifications']],
                  )}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      notifications: {
                        ...settings.notifications,
                        [item.key]: e.target.checked,
                      },
                    })
                  }
                  className="accent-blue-600 w-4 h-4"
                />
              </label>
            ))}
          </div>

          <GlassButton
            variant="primary"
            size="sm"
            loading={saving}
            onClick={() => void handleSaveSettings(false)}
            icon={<Save size={14} />}
          >
            Save Notification Preferences
          </GlassButton>
        </GlassCard>
      )}

      {/* 6. Appearance */}
      {activeTab === 'appearance' && (
        <GlassCard className="space-y-5">
          <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
            Appearance &amp; Interface
          </h2>

          <div>
            <label className="block text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
              Theme (LifeFlow White Liquid Glass is Default)
            </label>
            <div className="flex flex-wrap gap-2">
              {(['light', 'dark', 'system'] as const).map((t) => {
                const active = settings.appearance.theme === t
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        appearance: { ...settings.appearance, theme: t },
                      })
                    }
                    className="px-4 py-2 rounded-xl text-xs font-semibold capitalize cursor-pointer"
                    style={
                      active
                        ? { background: 'var(--accent)', color: '#ffffff' }
                        : {
                            background: 'var(--glass-subtle-bg)',
                            color: 'var(--text-secondary)',
                            border: '1px solid var(--border)',
                          }
                    }
                  >
                    {t}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
              Accent Color
            </label>
            <div className="flex flex-wrap gap-2.5">
              {ACCENT_COLORS.map((c) => {
                const active = settings.appearance.accentColor === c.value
                return (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() =>
                      setSettings({
                        ...settings,
                        appearance: { ...settings.appearance, accentColor: c.value },
                      })
                    }
                    className="glass-subtle px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2 cursor-pointer"
                    style={active ? { borderColor: c.value, borderWidth: '2px' } : undefined}
                  >
                    <span className="w-3.5 h-3.5 rounded-full" style={{ background: c.value }} />
                    <span style={{ color: 'var(--text-primary)' }}>{c.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Compact Interface Mode
              </span>
              <input
                type="checkbox"
                checked={settings.appearance.compactMode}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    appearance: { ...settings.appearance, compactMode: e.target.checked },
                  })
                }
                className="accent-blue-600 w-4 h-4"
              />
            </label>
            <label className="glass-subtle flex items-center justify-between px-3.5 py-2.5 rounded-xl cursor-pointer">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Reduced Motion
              </span>
              <input
                type="checkbox"
                checked={settings.appearance.reducedMotion}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    appearance: { ...settings.appearance, reducedMotion: e.target.checked },
                  })
                }
                className="accent-blue-600 w-4 h-4"
              />
            </label>
          </div>

          <GlassButton
            variant="primary"
            size="sm"
            loading={saving}
            onClick={() => void handleSaveSettings(false)}
            icon={<Save size={14} />}
          >
            Save Appearance
          </GlassButton>
        </GlassCard>
      )}

      {activeTab === 'support_report' && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                Support &amp; Report
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Submit a support request, report content or room issues, and track your ticket status.
              </p>
            </div>
            <GlassButton
              variant="primary"
              size="sm"
              onClick={() => setSupportOpen(true)}
              icon={<Flag size={14} />}
            >
              New Support Ticket / Report
            </GlassButton>
          </div>

          {supportLoading ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Loading your support tickets...
            </p>
          ) : supportTickets.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No support tickets or reports submitted yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {supportTickets.map((t) => (
                <div
                  key={t.id}
                  className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {t.subject}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {t.category.replace(/_/g, ' ')} · Priority: {t.priority} ·{' '}
                      {new Date(t.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-500/15 text-indigo-400 capitalize">
                    {t.status.replace(/_/g, ' ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>
      )}

      <ReportSupportModal
        open={supportOpen}
        onClose={() => {
          setSupportOpen(false)
          if (activeTab === 'support_report') {
            void loadSupportTickets()
          }
        }}
        module="entertainment"
        contextMetadata={{ pathname: '/entertainment/profile' }}
      />
    </div>
  )
}
