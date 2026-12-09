'use client'

import { useState } from 'react'
import { Target, Check, Pencil, X, Plus } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { useToast } from '@/components/ui/Toast'

interface Props {
  todayDate: string
  initialFocus: { text: string; date: string } | null
}

export function FocusForToday({ todayDate, initialFocus }: Props) {
  const { success, error: toastError } = useToast()
  const [focus, setFocus] = useState<{ text: string; date: string } | null>(initialFocus)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(initialFocus?.text ?? '')
  const [saving, setSaving] = useState(false)

  async function saveFocus(nextText: string) {
    const trimmed = nextText.trim()
    setSaving(true)
    try {
      const payload = trimmed ? { text: trimmed, date: todayDate } : null
      const res = await fetch('/api/dashboard/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyFocus: payload }),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      setFocus(data.dailyFocus ?? payload)
      setEditing(false)
      success(trimmed ? 'Daily focus updated' : 'Daily focus cleared')
    } catch {
      toastError('Could not save daily focus')
    } finally {
      setSaving(false)
    }
  }

  return (
    <GlassCard padding="md" level="elevated">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-indigo-500/12 border border-indigo-500/20 flex items-center justify-center shrink-0">
            <Target size={13} className="text-indigo-500" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              Focus for Today
            </h2>
          </div>
        </div>

        {!editing && focus && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDraft(focus.text)
                setEditing(true)
              }}
              aria-label="Edit focus for today"
              className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              style={{ color: 'var(--text-muted)' }}
            >
              <Pencil size={13} />
            </button>
            <button
              type="button"
              onClick={() => void saveFocus('')}
              disabled={saving}
              aria-label="Clear focus for today"
              className="p-1.5 rounded-lg hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={13} />
            </button>
          </div>
        )}
      </div>

      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void saveFocus(draft)
          }}
          className="mt-3 flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={160}
            autoFocus
            placeholder="What is your #1 priority today?"
            aria-label="Daily focus input"
            className="flex-1 rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white/70 dark:bg-white/[0.05] px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={saving || !draft.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              <Check size={13} />
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(false)
                setDraft(focus?.text ?? '')
              }}
              className="rounded-xl px-3 py-2 text-xs font-medium hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              style={{ color: 'var(--text-muted)' }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : focus ? (
        <p className="mt-2.5 text-[14.5px] font-medium leading-snug" style={{ color: 'var(--text-primary)' }}>
          {focus.text}
        </p>
      ) : (
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Choose your priority for today.
          </p>
          <button
            type="button"
            onClick={() => {
              setDraft('')
              setEditing(true)
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-indigo-500/12 px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-500/20 transition-colors shrink-0"
          >
            <Plus size={12} />
            Set Focus
          </button>
        </div>
      )}
    </GlassCard>
  )
}
