import type { NoteColor, NoteType } from '@/types'

export const NOTE_COLORS: Array<{
  key: NoteColor
  label: string
  swatch: string
  cardClass: string
}> = [
  {
    key: 'default',
    label: 'Paper',
    swatch: '#94A3B8',
    cardClass: 'bg-white/80 dark:bg-zinc-900/70 border-black/[0.07] dark:border-white/[0.09]',
  },
  {
    key: 'amber',
    label: 'Warm Amber',
    swatch: '#F59E0B',
    cardClass: 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300/60 dark:border-amber-500/25',
  },
  {
    key: 'sky',
    label: 'Sky',
    swatch: '#0EA5E9',
    cardClass: 'bg-sky-50/90 dark:bg-sky-950/35 border-sky-300/60 dark:border-sky-500/25',
  },
  {
    key: 'mint',
    label: 'Mint',
    swatch: '#10B981',
    cardClass: 'bg-emerald-50/90 dark:bg-emerald-950/35 border-emerald-300/60 dark:border-emerald-500/25',
  },
  {
    key: 'rose',
    label: 'Rose',
    swatch: '#F43F5E',
    cardClass: 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-300/60 dark:border-rose-500/25',
  },
  {
    key: 'lavender',
    label: 'Lavender',
    swatch: '#8B5CF6',
    cardClass: 'bg-violet-50/90 dark:bg-violet-950/35 border-violet-300/60 dark:border-violet-500/25',
  },
]

export const NOTE_COLOR_MAP = new Map(NOTE_COLORS.map((c) => [c.key, c]))

export const NOTE_TEMPLATES: Array<{
  type: NoteType
  label: string
  defaultColor: NoteColor
  defaultFolder: string
  defaultPinned: boolean
  defaultTitle: string
  defaultContent: string
  withChecklist?: boolean
}> = [
  {
    type: 'plain',
    label: 'Plain Note',
    defaultColor: 'default',
    defaultFolder: '',
    defaultPinned: false,
    defaultTitle: '',
    defaultContent: '',
  },
  {
    type: 'checklist',
    label: 'Checklist',
    defaultColor: 'sky',
    defaultFolder: 'Personal',
    defaultPinned: false,
    defaultTitle: 'Quick Checklist',
    defaultContent: '',
    withChecklist: true,
  },
  {
    type: 'important',
    label: 'Important Info',
    defaultColor: 'amber',
    defaultFolder: 'Important',
    defaultPinned: true,
    defaultTitle: 'Important Reminder',
    defaultContent: '',
  },
  {
    type: 'study',
    label: 'Study Note',
    defaultColor: 'lavender',
    defaultFolder: 'Study',
    defaultPinned: false,
    defaultTitle: 'Study Key Points',
    defaultContent: 'Key concepts:\n• \n\nQuestions to review:\n• ',
  },
  {
    type: 'work',
    label: 'Work Note',
    defaultColor: 'mint',
    defaultFolder: 'Work',
    defaultPinned: false,
    defaultTitle: 'Work Action Items',
    defaultContent: 'Context:\n\nNext steps:\n• ',
  },
  {
    type: 'ideas',
    label: 'Ideas',
    defaultColor: 'rose',
    defaultFolder: 'Ideas',
    defaultPinned: false,
    defaultTitle: 'New Idea',
    defaultContent: '',
  },
]

export function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatReminderLabel(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}
