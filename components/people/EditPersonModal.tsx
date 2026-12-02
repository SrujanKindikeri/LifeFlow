'use client'

import { useCallback, useEffect, useState } from 'react'
import { Fingerprint, Loader2, AlertCircle } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { GlassInput, GlassTextarea } from '@/components/ui/GlassInput'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

export interface EditablePersonData {
  _id: string
  name: string
  phone?: string
  email?: string
  linkedLifeFlowId?: string
  source?: 'manual' | 'lifeflow'
  notes?: string
}

interface EditPersonModalProps {
  isOpen: boolean
  personId: string | null
  initialPerson?: EditablePersonData | null
  onClose: () => void
  onSaved: (updated: EditablePersonData) => void
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function EditPersonModal({
  isOpen,
  personId,
  initialPerson = null,
  onClose,
  onSaved,
}: EditPersonModalProps) {
  const { success, error: showError } = useToast()

  const [loadingInitial, setLoadingInitial] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const [source, setSource] = useState<'manual' | 'lifeflow'>(initialPerson?.source ?? 'manual')
  const [linkedLifeFlowId, setLinkedLifeFlowId] = useState<string | undefined>(
    initialPerson?.linkedLifeFlowId
  )
  const [name, setName] = useState(initialPerson?.name ?? '')
  const [phone, setPhone] = useState(initialPerson?.phone ?? '')
  const [email, setEmail] = useState(initialPerson?.email ?? '')
  const [notes, setNotes] = useState(initialPerson?.notes ?? '')

  const [nameError, setNameError] = useState('')
  const [emailError, setEmailError] = useState('')

  const hydrateFields = useCallback((p: EditablePersonData) => {
    setSource(p.source ?? 'manual')
    setLinkedLifeFlowId(p.linkedLifeFlowId)
    setName(p.name ?? '')
    setPhone(p.phone ?? '')
    setEmail(p.email ?? '')
    setNotes(p.notes ?? '')
    setNameError('')
    setEmailError('')
    setSubmitError(null)
  }, [])

  const fetchPerson = useCallback(async (id: string) => {
    setLoadingInitial(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/people/${id}`)
      const data = (await res.json().catch(() => ({}))) as {
        person?: EditablePersonData
        error?: string
      }
      if (!res.ok || !data.person) {
        throw new Error(data.error ?? 'Failed to load person details')
      }
      hydrateFields(data.person)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load person details')
    } finally {
      setLoadingInitial(false)
    }
  }, [hydrateFields])

  useEffect(() => {
    if (!isOpen || !personId) return
    if (initialPerson && initialPerson._id === personId) {
      hydrateFields(initialPerson)
    }
    void fetchPerson(personId)
  }, [isOpen, personId, initialPerson, hydrateFields, fetchPerson])

  const isLifeFlow = source === 'lifeflow'

  function validate(): boolean {
    let valid = true
    if (!name.trim()) {
      setNameError('Name is required')
      valid = false
    } else {
      setNameError('')
    }

    if (!isLifeFlow && email.trim() && !EMAIL_RE.test(email.trim())) {
      setEmailError('Please enter a valid email address')
      valid = false
    } else {
      setEmailError('')
    }
    return valid
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!personId || !validate()) return

    setSaving(true)
    setSubmitError(null)
    try {
      const payload: Record<string, string> = {
        name: name.trim(),
        phone: phone.trim(),
        notes: notes.trim(),
      }
      if (!isLifeFlow) {
        payload.email = email.trim()
      }

      const res = await fetch(`/api/people/${personId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as {
        person?: EditablePersonData
        error?: string
      }
      if (!res.ok || !data.person) {
        throw new Error(data.error ?? 'Failed to update person')
      }

      success(`Updated ${data.person.name}`)
      onSaved(data.person)
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update person'
      setSubmitError(msg)
      showError(msg)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Edit Person" size="md">
      {loadingInitial && !initialPerson ? (
        <div className="flex items-center justify-center py-10 gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
          <Loader2 size={16} className="animate-spin" />
          Loading details…
        </div>
      ) : loadError && !initialPerson ? (
        <div className="flex flex-col gap-4 py-4">
          <div
            className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs"
            style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}
          >
            <AlertCircle size={14} className="shrink-0" />
            <span>{loadError}</span>
          </div>
          <div className="flex gap-2 justify-end">
            <GlassButton variant="ghost" size="sm" onClick={onClose}>
              Cancel
            </GlassButton>
            {personId && (
              <GlassButton variant="secondary" size="sm" onClick={() => void fetchPerson(personId)}>
                Retry
              </GlassButton>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          {isLifeFlow && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
              style={{ background: 'rgba(99,102,241,0.08)', color: 'rgb(79,80,200)' }}
            >
              <span className="flex items-center gap-1.5">
                <Fingerprint size={13} className="shrink-0" />
                Verified LifeFlow contact (email &amp; ID are locked)
              </span>
              {linkedLifeFlowId && (
                <span className="font-mono font-semibold">{linkedLifeFlowId}</span>
              )}
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs"
              style={{ background: 'rgba(220,38,38,0.08)', color: 'var(--danger)' }}
            >
              <AlertCircle size={13} className="shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          <GlassInput
            label="Display Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              if (e.target.value.trim()) setNameError('')
            }}
            placeholder="Full name"
            error={nameError}
            required
            autoFocus
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 …"
            />
            {isLifeFlow ? (
              <GlassInput
                label="Email (Verified Account)"
                type="text"
                value={email}
                disabled
                aria-readonly="true"
              />
            ) : (
              <GlassInput
                label="Email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  setEmailError('')
                }}
                placeholder="…@example.com"
                error={emailError}
              />
            )}
          </div>

          <GlassTextarea
            label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Optional notes…"
          />

          <div className="flex gap-2.5 justify-end pt-1">
            <GlassButton type="button" variant="ghost" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </GlassButton>
            <GlassButton type="submit" variant="primary" size="sm" loading={saving}>
              Save
            </GlassButton>
          </div>
        </form>
      )}
    </Modal>
  )
}
