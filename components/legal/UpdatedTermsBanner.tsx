'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GlassButton } from '@/components/ui/GlassButton'

export interface ConsentModalState {
  currentTermsVersion: string
  currentPrivacyVersion: string
  needsReacceptance: boolean
}

interface LegalDocSection {
  id: string
  heading: string
  paragraphs: string[]
  bullets?: string[]
}

interface LegalDocPayload {
  key: 'terms' | 'privacy'
  title: string
  version: string
  effectiveDate: string
  draftNotice: string
  summary: string
  sections: LegalDocSection[]
}

interface UpdatedTermsBannerProps {
  initialConsentState?: ConsentModalState | null
  apiEndpoint?: string
  logoutEndpoint?: string
  loginRedirect?: string
}

export function UpdatedTermsBanner({
  initialConsentState = null,
  apiEndpoint = '/api/legal/consent',
  logoutEndpoint = '/api/auth/logout',
  loginRedirect = '/login',
}: UpdatedTermsBannerProps) {
  const router = useRouter()
  const [state, setState] = useState<ConsentModalState | null>(initialConsentState)
  const [checked, setChecked] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [viewingDocKey, setViewingDocKey] = useState<'terms' | 'privacy' | null>(null)
  const [viewingDoc, setViewingDoc] = useState<LegalDocPayload | null>(null)
  const [docLoading, setDocLoading] = useState(false)
  const [docError, setDocError] = useState<string | null>(null)

  useEffect(() => {
    if (initialConsentState) {
      setState(initialConsentState)
      return
    }
    let cancelled = false
    fetch(apiEndpoint, { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && typeof data.needsReacceptance === 'boolean') {
          setState(data)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [apiEndpoint, initialConsentState])

  useEffect(() => {
    if (!state?.needsReacceptance) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [state?.needsReacceptance])

  if (!state?.needsReacceptance) return null

  async function openDocument(key: 'terms' | 'privacy') {
    setViewingDocKey(key)
    setViewingDoc(null)
    setDocError(null)
    setDocLoading(true)
    try {
      const res = await fetch(`/api/legal/documents?key=${key}`, { credentials: 'include' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json?.document) {
        setDocError('Unable to load legal document. Please try again.')
        return
      }
      setViewingDoc(json.document as LegalDocPayload)
    } catch {
      setDocError('Network error while loading legal document.')
    } finally {
      setDocLoading(false)
    }
  }

  async function handleAccept() {
    if (!checked) {
      setErrorMsg('Please check the box to confirm you agree to the Terms & Conditions and Privacy Policy.')
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(apiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ acceptLegal: true }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrorMsg(json?.error?.message || json?.error || 'Unable to record consent.')
        return
      }
      setState((prev) => (prev ? { ...prev, needsReacceptance: false } : null))
      router.refresh()
      if (typeof window !== 'undefined') {
        window.location.reload()
      }
    } catch {
      setErrorMsg('Network error while recording consent. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSignOut() {
    setSigningOut(true)
    try {
      await fetch(logoutEndpoint, {
        method: 'POST',
        credentials: 'include',
      }).catch(() => undefined)
    } finally {
      if (typeof window !== 'undefined') {
        window.location.href = loginRedirect
      } else {
        router.replace(loginRedirect)
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="updated-terms-title"
    >
      <div
        className="glass-floating rounded-3xl max-w-lg w-full p-6 sm:p-7 space-y-5 border shadow-2xl"
        style={{ borderColor: 'var(--border)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {viewingDocKey ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--accent)' }}>
                  {viewingDoc ? `Version ${viewingDoc.version} • Effective ${viewingDoc.effectiveDate}` : 'Legal Document'}
                </p>
                <h2 className="text-lg font-bold" style={{ color: 'var(--text-primary)' }}>
                  {viewingDoc?.title ?? (viewingDocKey === 'terms' ? 'Terms & Conditions' : 'Privacy Policy')}
                </h2>
              </div>
              <GlassButton
                type="button"
                variant="secondary"
                onClick={() => {
                  setViewingDocKey(null)
                  setViewingDoc(null)
                  setDocError(null)
                }}
              >
                Back to Agreement
              </GlassButton>
            </div>

            <div
              className="rounded-2xl border p-4 max-h-[55vh] overflow-y-auto space-y-4 text-xs leading-relaxed"
              style={{ borderColor: 'var(--border)', background: 'var(--bg-subtle, rgba(255,255,255,0.03))' }}
            >
              {docLoading ? (
                <p style={{ color: 'var(--text-muted)' }}>Loading document…</p>
              ) : docError ? (
                <p className="text-rose-500 font-medium">{docError}</p>
              ) : viewingDoc ? (
                <>
                  <p className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {viewingDoc.summary}
                  </p>
                  {viewingDoc.sections.map((sec) => (
                    <div key={sec.id} className="space-y-1.5">
                      <h3 className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                        {sec.heading}
                      </h3>
                      {sec.paragraphs.map((p, idx) => (
                        <p key={idx} style={{ color: 'var(--text-muted)' }}>
                          {p}
                        </p>
                      ))}
                      {sec.bullets && sec.bullets.length > 0 && (
                        <ul className="list-disc pl-4 space-y-1" style={{ color: 'var(--text-muted)' }}>
                          {sec.bullets.map((b, idx) => (
                            <li key={idx}>{b}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </>
              ) : null}
            </div>

            <div className="flex justify-end">
              <GlassButton
                type="button"
                variant="primary"
                onClick={() => {
                  setViewingDocKey(null)
                  setViewingDoc(null)
                  setDocError(null)
                }}
              >
                Back to Agreement
              </GlassButton>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider"
                style={{ background: 'rgba(var(--accent-rgb, 99, 102, 241), 0.12)', color: 'var(--accent)' }}>
                LifeFlow Legal Agreement
              </div>
              <h2 id="updated-terms-title" className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
                Important – Updated Terms &amp; Conditions
              </h2>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                We&apos;ve updated our Terms &amp; Conditions and Privacy Policy. Please review and accept these documents to continue using LifeFlow.
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Terms &amp; Conditions v{state.currentTermsVersion} • Privacy Policy v{state.currentPrivacyVersion}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => void openDocument('terms')}
                className="underline font-semibold hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                Read Terms &amp; Conditions
              </button>
              <span style={{ color: 'var(--text-muted)' }}>•</span>
              <button
                type="button"
                onClick={() => void openDocument('privacy')}
                className="underline font-semibold hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                Read Privacy Policy
              </button>
            </div>

            <label
              className="flex items-start gap-3 p-3.5 rounded-2xl border text-xs cursor-pointer select-none"
              style={{ borderColor: 'var(--border)' }}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => {
                  setChecked(e.target.checked)
                  if (e.target.checked) setErrorMsg(null)
                }}
                className="mt-0.5 h-4 w-4 rounded accent-indigo-500"
              />
              <span className="leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                I have read and agree to the Terms &amp; Conditions and Privacy Policy.
              </span>
            </label>

            {errorMsg && (
              <p className="text-xs font-medium text-rose-500">{errorMsg}</p>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <GlassButton
                type="button"
                variant="secondary"
                fullWidth
                disabled={submitting || signingOut}
                loading={signingOut}
                onClick={() => void handleSignOut()}
              >
                Sign Out
              </GlassButton>
              <GlassButton
                type="button"
                variant="primary"
                fullWidth
                disabled={!checked || submitting || signingOut}
                loading={submitting}
                onClick={() => void handleAccept()}
              >
                Accept &amp; Continue
              </GlassButton>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
