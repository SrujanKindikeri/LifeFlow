import type { NoteChecklistItem, NoteColor, NoteType } from '@/types'

export interface SerializableNote {
  _id: { toString(): string }
  userId: { toString(): string }
  title: string
  content: string
  tags: string[]
  color?: string
  folder?: string
  noteType?: string
  checklist?: Array<{ id: string; text: string; checked: boolean }>
  boardOrder?: number
  pinned: boolean
  archived: boolean
  deleted?: boolean
  deletedAt?: Date | string | null
  projectId?: { toString(): string } | null
  reminderAt?: Date | string | null
  reminderSent?: boolean
  serverRevision?: number
  createdAt: Date | string
  updatedAt: Date | string
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString()
  const d = new Date(String(val))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function toIsoRequired(val: Date | string): string {
  return toIsoOrNull(val) ?? new Date().toISOString()
}

/**
 * Serialize a Mongoose Note document (or lean object) into the canonical JSON shape
 * used across REST endpoints and sync pull.
 */
export function serializeNote(n: SerializableNote) {
  return {
    _id: n._id.toString(),
    userId: n.userId.toString(),
    title: n.title,
    content: n.content,
    tags: Array.isArray(n.tags) ? n.tags : [],
    color: (n.color ?? 'default') as NoteColor,
    folder: n.folder ?? '',
    noteType: (n.noteType ?? 'plain') as NoteType,
    checklist: Array.isArray(n.checklist)
      ? n.checklist.map((item) => ({
          id: item.id,
          text: item.text,
          checked: Boolean(item.checked),
        }))
      : [],
    boardOrder: n.boardOrder ?? 0,
    pinned: Boolean(n.pinned),
    archived: Boolean(n.archived),
    deleted: Boolean(n.deleted),
    deletedAt: toIsoOrNull(n.deletedAt),
    projectId: n.projectId ? n.projectId.toString() : null,
    reminderAt: toIsoOrNull(n.reminderAt),
    reminderSent: Boolean(n.reminderSent),
    serverRevision: n.serverRevision ?? 0,
    createdAt: toIsoRequired(n.createdAt),
    updatedAt: toIsoRequired(n.updatedAt),
  }
}

/**
 * Normalize and sanitize tags: trim whitespace, drop empty entries, cap at 30 chars,
 * deduplicate, and limit to 20 tags.
 */
export function sanitizeNoteTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of tags) {
    const clean = String(raw).trim().slice(0, 30)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= 20) break
  }
  return out
}

/**
 * Filter out empty checklist items and trim text to match Mongoose schema constraints.
 */
export function sanitizeNoteChecklist(
  checklist: NoteChecklistItem[] | undefined,
): NoteChecklistItem[] {
  if (!Array.isArray(checklist)) return []
  return checklist
    .map((item) => ({
      id: String(item.id).trim().slice(0, 60),
      text: String(item.text).trim().slice(0, 300),
      checked: Boolean(item.checked),
    }))
    .filter((item) => item.id.length > 0 && item.text.length > 0)
    .slice(0, 100)
}

/**
 * Derive a non-empty title from explicit title, content, or checklist items.
 */
export function deriveNoteTitle(
  title: string | undefined,
  content: string | undefined,
  checklist: NoteChecklistItem[],
): string {
  const rawTitle = (title ?? '').trim().slice(0, 100)
  if (rawTitle) return rawTitle
  const firstLine = (content ?? '').trim().split(/\r?\n/)[0]?.trim().slice(0, 80)
  if (firstLine) return firstLine
  const firstCheck = checklist[0]?.text?.trim().slice(0, 80)
  if (firstCheck) return firstCheck
  return 'Untitled Note'
}

const AUTH_ERROR_MESSAGES = new Set([
  'Unauthorized',
  'SessionExpired',
  'UserNotFound',
  'AccountDeleted',
])

export function isNoteAuthError(error: unknown): boolean {
  return error instanceof Error && AUTH_ERROR_MESSAGES.has(error.message)
}
