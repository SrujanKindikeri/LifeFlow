'use client'

import { useCallback, useEffect, useState } from 'react'
import { Laptop, Monitor, Smartphone, Globe, LogOut, Trash2, RefreshCw } from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

export interface ActiveSessionItem {
  id: string
  deviceName: string
  platform: 'web' | 'desktop' | 'android' | string
  browser: string
  os: string
  persistent: boolean
  lastActiveAt: string
  createdAt: string
  expiresAt: string
  isCurrent: boolean
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return 'Unknown'
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return 'Just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay}d ago`
}

function PlatformIcon({ platform }: { platform: string }) {
  if (platform === 'android') return <Smartphone size={16} style={{ color: '#2563EB' }} />
  if (platform === 'desktop') return <Monitor size={16} style={{ color: '#2563EB' }} />
  if (platform === 'web') return <Globe size={16} style={{ color: '#2563EB' }} />
  return <Laptop size={16} style={{ color: '#2563EB' }} />
}

export function ActiveSessionsCard() {
  const { success, error } = useToast()
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [loggingOutAll, setLoggingOutAll] = useState(false)

  const loadSessions = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/auth/sessions', { cache: 'no-store' })
      const json = await res.json()
      if (res.ok && Array.isArray(json.sessions)) {
        setSessions(json.sessions)
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSessions()
  }, [loadSessions])

  async function handleRevoke(id: string, isCurrent: boolean) {
    setBusyId(id)
    try {
      const res = await fetch(`/api/auth/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (!res.ok) {
        error(json.error ?? 'Failed to revoke session')
        return
      }
      if (isCurrent || json.revokedCurrent) {
        window.location.assign('/login?reason=session_revoked')
        return
      }
      setSessions((prev) => prev.filter((s) => s.id !== id))
      success('Session revoked')
    } catch {
      error('Network error while revoking session')
    } finally {
      setBusyId(null)
    }
  }

  async function handleLogoutOthers() {
    setLoggingOutAll(true)
    try {
      const res = await fetch('/api/auth/logout-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepCurrent: true }),
      })
      const json = await res.json()
      if (!res.ok) {
        error(json.error ?? 'Failed to sign out other devices')
        return
      }
      success(json.message ?? 'Signed out of all other devices')
      await loadSessions()
    } catch {
      error('Network error while signing out other devices')
    } finally {
      setLoggingOutAll(false)
    }
  }

  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length

  return (
    <div
      className="rounded-2xl p-5"
      style={{
        background: 'var(--glass-regular-bg)',
        backdropFilter: 'blur(20px)',
        border: '1px solid var(--border-subtle)',
        boxShadow: 'var(--shadow-card)',
      }}
    >
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <p className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            Active Sessions & Devices
          </p>
          <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Manage devices where your LifeFlow account is currently signed in.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton
            variant="ghost"
            size="sm"
            onClick={() => void loadSessions()}
            disabled={loading}
            title="Refresh active sessions"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </GlassButton>
          {otherSessionsCount > 0 && (
            <GlassButton
              variant="danger"
              size="sm"
              loading={loggingOutAll}
              onClick={() => void handleLogoutOthers()}
            >
              <LogOut size={13} className="mr-1.5" />
              Sign out other devices
            </GlassButton>
          )}
        </div>
      </div>

      {loading && sessions.length === 0 ? (
        <p className="text-[13px] py-3" style={{ color: 'var(--text-muted)' }}>
          Loading active sessions...
        </p>
      ) : sessions.length === 0 ? (
        <p className="text-[13px] py-3" style={{ color: 'var(--text-muted)' }}>
          No active refresh sessions recorded for this account yet.
        </p>
      ) : (
        <div className="space-y-2.5">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-3"
              style={{
                background: s.isCurrent ? 'rgba(37,99,235,0.06)' : 'rgba(148,163,184,0.06)',
                border: s.isCurrent
                  ? '1px solid rgba(37,99,235,0.22)'
                  : '1px solid var(--border-subtle)',
              }}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5"
                  style={{ background: 'rgba(37,99,235,0.10)' }}
                >
                  <PlatformIcon platform={s.platform} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                      {s.deviceName}
                    </span>
                    {s.isCurrent && (
                      <span
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                        style={{
                          background: 'rgba(37,99,235,0.12)',
                          color: '#2563EB',
                        }}
                      >
                        This device
                      </span>
                    )}
                    {s.persistent && (
                      <span
                        className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                        style={{
                          background: 'rgba(22,163,74,0.10)',
                          color: '#16a34a',
                        }}
                      >
                        Keep signed in
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    Last active {formatRelativeTime(s.lastActiveAt)} · Signed in {new Date(s.createdAt).toLocaleDateString()}
                  </p>
                </div>
              </div>

              <GlassButton
                variant="ghost"
                size="sm"
                loading={busyId === s.id}
                onClick={() => void handleRevoke(s.id, s.isCurrent)}
                title={s.isCurrent ? 'Sign out this session' : 'Revoke session'}
              >
                <Trash2 size={13} className="mr-1" />
                {s.isCurrent ? 'Sign out' : 'Revoke'}
              </GlassButton>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
