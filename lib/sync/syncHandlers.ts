import mongoose from 'mongoose'
import Person from '@/models/Person'
import User from '@/models/User'
import MoneyRecord, { type IMoneyAdditionalAmount } from '@/models/MoneyRecord'
import MoneyPayment from '@/models/MoneyPayment'
import GroupBill from '@/models/GroupBill'
import Project from '@/models/Project'
import ProjectMembership from '@/models/ProjectMembership'
import ProjectMessage from '@/models/ProjectMessage'
import CalendarEvent from '@/models/CalendarEvent'
import Routine from '@/models/Routine'
import RoutineLog from '@/models/RoutineLog'
import AttendanceSession from '@/models/AttendanceSession'
import AcademicAssignment from '@/models/AcademicAssignment'
import StudySession from '@/models/StudySession'
import FlashcardDeck from '@/models/FlashcardDeck'
import {
  attendanceRecordSchema,
  academicAssignmentSchema,
  studySessionSchema,
  flashcardDeckSchema,
} from '@/lib/academic/validations'
import { serializeDoc } from '@/lib/academic/server'
import {
  groupBillSchema,
  moneyRecordSchema,
  moneyPaymentSchema,
  calendarEventSchema,
  calendarEventPatchSchema,
  routineSchema,
  routinePatchSchema,
  routineLogSchema,
} from '@/lib/validations'
import {
  buildValidatedEventFields,
  serializeCalendarEvent,
  applyScopedEventDelete,
} from '@/lib/calendar/server'
import { serializeRoutine } from '@/lib/habits/server'
import { formatYmdInTimezone } from '@/lib/habits/engine'
import { calcBalance, deriveStatus, rupeesToPaise } from '@/lib/moneyCalculator'
import { calculateBill } from '@/lib/billCalculator'
import { maskEmail } from '@/lib/auth/email-templates'
import { propagatePersonRename, resolveOwnedPerson } from '@/lib/peopleResolver'
import { recordTombstone } from '@/lib/sync/tombstones'
import type { SyncMutationResult } from '@/types/sync'

function isValidObjectId(id: string): boolean {
  return mongoose.Types.ObjectId.isValid(id)
}

function serializePerson(p: {
  _id: mongoose.Types.ObjectId | string
  userId: mongoose.Types.ObjectId | string
  name: string
  phone?: string
  email?: string
  linkedLifeFlowId?: string
  linkedUserId?: mongoose.Types.ObjectId | string
  source?: 'manual' | 'lifeflow'
  notes?: string
  serverRevision?: number
  createdAt?: Date | string
  updatedAt?: Date | string
}) {
  const src = p.source ?? 'manual'
  return {
    _id: p._id.toString(),
    userId: p.userId.toString(),
    name: p.name,
    phone: p.phone,
    email: src === 'lifeflow' && p.email ? maskEmail(p.email) : p.email,
    linkedLifeFlowId: p.linkedLifeFlowId,
    source: src,
    notes: p.notes,
    serverRevision: p.serverRevision ?? 0,
    createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
    updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : p.updatedAt,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeMoneyRecordForSync(r: any) {
  return {
    _id: r._id.toString(),
    userId: r.userId.toString(),
    personId: r.personId ? r.personId.toString() : undefined,
    person: {
      name: r.person?.name ?? '',
      phone: r.person?.phone,
      linkedLifeFlowId: r.person?.linkedLifeFlowId,
    },
    direction: r.direction,
    originalAmountMinor: r.originalAmountMinor,
    currency: r.currency ?? 'INR',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    additionalAmounts: (r.additionalAmounts ?? []).map((a: any) => ({
      _id: a._id ? a._id.toString() : undefined,
      amountMinor: a.amountMinor,
      reason: a.reason,
      date: a.date,
      note: a.note,
      createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : a.createdAt,
    })),
    reason: r.reason,
    category: r.category,
    givenDate: r.givenDate,
    dueDate: r.dueDate,
    note: r.note,
    status: r.status,
    serverRevision: r.serverRevision ?? 0,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt.toISOString() : r.updatedAt,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeMoneyPaymentForSync(p: any) {
  return {
    _id: p._id.toString(),
    userId: p.userId.toString(),
    moneyRecordId: p.moneyRecordId.toString(),
    amountMinor: p.amountMinor,
    paymentDate: p.paymentDate,
    note: p.note,
    idempotencyKey: p.idempotencyKey,
    serverRevision: p.serverRevision ?? 0,
    createdAt: p.createdAt instanceof Date ? p.createdAt.toISOString() : p.createdAt,
    updatedAt: p.updatedAt instanceof Date ? p.updatedAt.toISOString() : p.updatedAt,
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeGroupBillForSync(b: any) {
  return {
    _id: b._id.toString(),
    userId: b.userId.toString(),
    name: b.name,
    date: b.date,
    currency: b.currency ?? 'INR',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    people: (b.people ?? []).map((p: any) => ({
      id: p.id,
      name: p.name,
      paidAmount: p.paidAmount,
      ...(p.personId ? { personId: p.personId.toString() } : {}),
      ...(p.linkedLifeFlowId ? { linkedLifeFlowId: p.linkedLifeFlowId } : {}),
    })),
    items: b.items ?? [],
    splitMode: b.splitMode ?? 'equal',
    customSplits: b.customSplits ?? [],
    discountType: b.discountType ?? 'amount',
    discountValue: b.discountValue ?? 0,
    taxType: b.taxType ?? 'percent',
    taxValue: b.taxValue ?? 0,
    serviceChargeType: b.serviceChargeType ?? 'percent',
    serviceChargeValue: b.serviceChargeValue ?? 0,
    tipType: b.tipType ?? 'amount',
    tipValue: b.tipValue ?? 0,
    subtotal: b.subtotal ?? 0,
    discountAmount: b.discountAmount ?? 0,
    taxAmount: b.taxAmount ?? 0,
    serviceChargeAmount: b.serviceChargeAmount ?? 0,
    tipAmount: b.tipAmount ?? 0,
    total: b.total ?? 0,
    settlements: b.settlements ?? [],
    savedAsExpense: Boolean(b.savedAsExpense),
    expenseId: b.expenseId ? b.expenseId.toString() : undefined,
    serverRevision: b.serverRevision ?? 0,
    createdAt: b.createdAt instanceof Date ? b.createdAt.toISOString() : b.createdAt,
    updatedAt: b.updatedAt instanceof Date ? b.updatedAt.toISOString() : b.updatedAt,
  }
}

async function recomputeMoneyRecordStatus(recordId: string, userId: string) {
  const record = await MoneyRecord.findOne({ _id: recordId, userId })
  if (!record) return null
  const payments = await MoneyPayment.find({ moneyRecordId: recordId, userId }).lean()
  const balance = calcBalance(
    record.originalAmountMinor,
    record.additionalAmounts ?? [],
    payments.map((p) => p.amountMinor),
  )
  const newStatus = deriveStatus(balance, record.dueDate)
  record.status = newStatus
  record.serverRevision = (record.serverRevision ?? 0) + 1
  await record.save()
  return record
}

// ─── Person ───────────────────────────────────────────────────────────────────

export async function applyPersonMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const existing = await Person.findOne({ userId, lastMutationId: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
        serverUpdatedAt: existing.updatedAt.toISOString(),
      }
    }

    const name = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!name || name.length > 100) {
      return { mutationId, entityId, status: 'rejected', reason: 'Valid person name is required' }
    }

    const linkedLifeFlowIdRaw =
      typeof payload.linkedLifeFlowId === 'string' ? payload.linkedLifeFlowId.trim().toUpperCase() : ''

    let source: 'manual' | 'lifeflow' = 'manual'
    let linkedUserId: mongoose.Types.ObjectId | undefined
    let linkedLifeFlowId: string | undefined
    let email = typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim().toLowerCase() : undefined

    if (linkedLifeFlowIdRaw) {
      const targetUser = await User.findOne({ publicId: linkedLifeFlowIdRaw })
        .select('_id publicId email accountStatus')
        .lean()
      if (!targetUser || targetUser.accountStatus === 'deleted') {
        return { mutationId, entityId, status: 'rejected', reason: 'Linked LifeFlow user not found' }
      }
      source = 'lifeflow'
      linkedUserId = targetUser._id as mongoose.Types.ObjectId
      linkedLifeFlowId = targetUser.publicId
      email = targetUser.email
    }

    const person = await Person.create({
      userId,
      lifeFlowId,
      name,
      phone: typeof payload.phone === 'string' ? payload.phone.trim() || undefined : undefined,
      email,
      linkedLifeFlowId,
      linkedUserId,
      source,
      notes: typeof payload.notes === 'string' ? payload.notes.trim() || undefined : undefined,
      serverRevision: 1,
      lastMutationId: mutationId,
    })

    return {
      mutationId,
      entityId,
      serverId: person._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: person.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid person ID' }
    }

    const current = await Person.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'Person not found' }
    }

    if (current.lastMutationId === mutationId) {
      return {
        mutationId,
        entityId,
        status: 'accepted',
        newRevision: current.serverRevision ?? 1,
        serverUpdatedAt: current.updatedAt.toISOString(),
      }
    }

    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification on contact',
        serverRecord: serializePerson(current),
        newRevision: currentRev,
      }
    }

    if (current.source === 'lifeflow') {
      if ('email' in payload && payload.email !== undefined && String(payload.email).trim() !== '' && !String(payload.email).includes('*')) {
        return {
          mutationId,
          entityId,
          status: 'rejected',
          reason: 'Cannot modify verified email on a LifeFlow-linked contact',
        }
      }
    }

    const updateSet: Record<string, unknown> = {
      serverRevision: currentRev + 1,
      lastMutationId: mutationId,
    }
    const oldName = current.name
    if (typeof payload.name === 'string' && payload.name.trim()) {
      updateSet.name = payload.name.trim().slice(0, 100)
    }
    if ('phone' in payload) {
      updateSet.phone = typeof payload.phone === 'string' && payload.phone.trim() ? payload.phone.trim().slice(0, 20) : undefined
    }
    if ('notes' in payload) {
      updateSet.notes = typeof payload.notes === 'string' && payload.notes.trim() ? payload.notes.trim().slice(0, 500) : undefined
    }
    if (current.source === 'manual' && 'email' in payload) {
      updateSet.email = typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim().toLowerCase().slice(0, 200) : undefined
    }

    const updated = await Person.findOneAndUpdate(
      { _id: entityId, userId },
      { $set: updateSet },
      { returnDocument: 'after' },
    )
    if (!updated) {
      return { mutationId, entityId, status: 'rejected', reason: 'Person not found' }
    }

    if (updated.name !== oldName) {
      await propagatePersonRename({
        userId,
        personId: updated._id.toString(),
        oldName,
        newName: updated.name,
      })
    }

    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: updated.serverRevision ?? currentRev + 1,
      serverUpdatedAt: updated.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid person ID' }
    }
    await Person.findOneAndDelete({ _id: entityId, userId })
    await recordTombstone({ userId, entityType: 'person', entityId, mutationId })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// ─── MoneyRecord ──────────────────────────────────────────────────────────────

export async function applyMoneyRecordMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const existing = await MoneyRecord.findOne({ userId, lastMutationId: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
        serverUpdatedAt: existing.updatedAt.toISOString(),
      }
    }

    const originalAmountMinor =
      typeof payload.originalAmountMinor === 'number' && Number.isInteger(payload.originalAmountMinor)
        ? payload.originalAmountMinor
        : typeof payload.amount === 'number'
          ? rupeesToPaise(payload.amount)
          : 0

    const personName = typeof payload.person?.name === 'string' ? payload.person.name.trim() : ''
    const check = moneyRecordSchema.safeParse({
      person: {
        name: personName || 'Contact',
        phone: payload.person?.phone,
        email: payload.person?.email,
      },
      direction: payload.direction,
      amount: originalAmountMinor / 100,
      currency: payload.currency ?? 'INR',
      reason: payload.reason,
      category: payload.category,
      givenDate: payload.givenDate,
      dueDate: payload.dueDate,
      note: payload.note,
    })

    if (!check.success) {
      return { mutationId, entityId, status: 'rejected', reason: check.error.issues[0]?.message }
    }

    let resolvedPersonId: mongoose.Types.ObjectId | undefined
    let canonicalName = check.data.person.name
    let linkedLifeFlowId: string | undefined
    let linkedUserId: mongoose.Types.ObjectId | undefined

    if (typeof payload.personId === 'string' && payload.personId.trim()) {
      const { resolved, errorResponse } = await resolveOwnedPerson(payload.personId.trim(), userId)
      if (errorResponse) {
        return { mutationId, entityId, status: 'rejected', reason: 'Invalid or unauthorized personId' }
      }
      if (resolved) {
        resolvedPersonId = resolved.person._id
        canonicalName = resolved.canonicalName
        linkedLifeFlowId = resolved.linkedLifeFlowId
        linkedUserId = resolved.linkedUserId
      }
    }

    const additionalAmounts: Partial<IMoneyAdditionalAmount>[] = Array.isArray(payload.additionalAmounts)
      ? payload.additionalAmounts
          .filter((a: unknown) => Boolean(a && typeof a === 'object'))
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((a: any) => ({
            _id: a._id && isValidObjectId(String(a._id)) ? new mongoose.Types.ObjectId(String(a._id)) : new mongoose.Types.ObjectId(),
            amountMinor: Number(a.amountMinor),
            reason: String(a.reason ?? 'Additional amount').trim(),
            date: String(a.date ?? check.data.givenDate),
            note: typeof a.note === 'string' ? a.note : undefined,
            createdAt: a.createdAt ? new Date(a.createdAt) : new Date(),
          }))
          .filter((a) => Number.isInteger(a.amountMinor) && a.amountMinor > 0)
      : []

    const balance = calcBalance(originalAmountMinor, additionalAmounts as IMoneyAdditionalAmount[], [])
    const status = deriveStatus(balance, check.data.dueDate)

    const created = await MoneyRecord.create({
      userId,
      lifeFlowId,
      ...(resolvedPersonId ? { personId: resolvedPersonId } : {}),
      person: {
        name: canonicalName,
        phone: check.data.person.phone || undefined,
        ...(linkedLifeFlowId ? { linkedLifeFlowId } : {}),
        ...(linkedUserId ? { linkedUserId } : {}),
      },
      direction: check.data.direction,
      originalAmountMinor,
      currency: check.data.currency ?? 'INR',
      additionalAmounts,
      reason: check.data.reason,
      category: check.data.category,
      givenDate: check.data.givenDate,
      dueDate: check.data.dueDate,
      note: check.data.note,
      status,
      serverRevision: 1,
      lastMutationId: mutationId,
    })

    return {
      mutationId,
      entityId,
      serverId: created._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: created.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid moneyRecord ID' }
    }

    const current = await MoneyRecord.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'MoneyRecord not found' }
    }

    if (current.lastMutationId === mutationId) {
      return {
        mutationId,
        entityId,
        status: 'accepted',
        newRevision: current.serverRevision ?? 1,
        serverUpdatedAt: current.updatedAt.toISOString(),
      }
    }

    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification on money record',
        serverRecord: serializeMoneyRecordForSync(current),
        newRevision: currentRev,
      }
    }

    if (typeof payload.reason === 'string' && payload.reason.trim()) {
      current.reason = payload.reason.trim().slice(0, 500)
    }
    if (
      typeof payload.originalAmountMinor === 'number' &&
      Number.isInteger(payload.originalAmountMinor) &&
      payload.originalAmountMinor > 0
    ) {
      current.originalAmountMinor = payload.originalAmountMinor
    } else if (
      typeof payload.amount === 'number' &&
      Number.isFinite(payload.amount) &&
      payload.amount > 0
    ) {
      current.originalAmountMinor = rupeesToPaise(payload.amount)
    }
    if ('dueDate' in payload) {
      current.dueDate = typeof payload.dueDate === 'string' && payload.dueDate.trim() ? payload.dueDate.trim() : undefined
    }
    if ('note' in payload) {
      current.note = typeof payload.note === 'string' && payload.note.trim() ? payload.note.trim().slice(0, 1000) : undefined
    }
    if ('category' in payload) {
      current.category = typeof payload.category === 'string' && payload.category.trim() ? payload.category.trim().slice(0, 100) : undefined
    }

    if (typeof payload.personId === 'string' && payload.personId.trim()) {
      const { resolved, errorResponse } = await resolveOwnedPerson(payload.personId.trim(), userId)
      if (errorResponse) {
        return { mutationId, entityId, status: 'rejected', reason: 'Invalid personId' }
      }
      if (resolved) {
        current.personId = resolved.person._id
        current.person = {
          name: resolved.canonicalName,
          phone: resolved.person.phone,
          linkedLifeFlowId: resolved.linkedLifeFlowId,
          linkedUserId: resolved.linkedUserId,
        }
      }
    } else if (payload.person?.name && typeof payload.person.name === 'string') {
      current.person.name = payload.person.name.trim().slice(0, 100)
    }

    if (Array.isArray(payload.additionalAmounts)) {
      const existingReasons = new Set(
        (current.additionalAmounts ?? []).map((a) => `${a.amountMinor}:${a.date}:${a.reason}`),
      )
      for (const item of payload.additionalAmounts) {
        if (!item || typeof item !== 'object') continue
        const amt = Number(item.amountMinor)
        const rsn = String(item.reason ?? '').trim()
        const dt = String(item.date ?? current.givenDate)
        if (!Number.isInteger(amt) || amt <= 0 || !rsn) continue
        const fp = `${amt}:${dt}:${rsn}`
        if (!existingReasons.has(fp)) {
          existingReasons.add(fp)
          current.additionalAmounts.push({
            _id: new mongoose.Types.ObjectId(),
            amountMinor: amt,
            reason: rsn,
            date: dt,
            note: typeof item.note === 'string' ? item.note : undefined,
            createdAt: item.createdAt ? new Date(item.createdAt) : new Date(),
          })
        }
      }
    }

    const payments = await MoneyPayment.find({ moneyRecordId: current._id, userId }).lean()
    const balance = calcBalance(
      current.originalAmountMinor,
      current.additionalAmounts ?? [],
      payments.map((p) => p.amountMinor),
    )
    current.status = deriveStatus(balance, current.dueDate)
    current.serverRevision = currentRev + 1
    current.lastMutationId = mutationId
    await current.save()

    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: current.serverRevision,
      serverUpdatedAt: current.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid moneyRecord ID' }
    }
    const payments = await MoneyPayment.find({ moneyRecordId: entityId, userId }).select('_id').lean()
    await MoneyPayment.deleteMany({ moneyRecordId: entityId, userId })
    await MoneyRecord.findOneAndDelete({ _id: entityId, userId })
    await recordTombstone({ userId, entityType: 'moneyRecord', entityId, mutationId })
    for (const p of payments) {
      await recordTombstone({
        userId,
        entityType: 'moneyPayment',
        entityId: p._id.toString(),
        mutationId,
      })
    }
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// ─── MoneyPayment ─────────────────────────────────────────────────────────────

export async function applyMoneyPaymentMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const existing = await MoneyPayment.findOne({ userId, idempotencyKey: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
        serverUpdatedAt: existing.updatedAt.toISOString(),
      }
    }

    const moneyRecordId = typeof payload.moneyRecordId === 'string' ? payload.moneyRecordId.trim() : ''
    if (!isValidObjectId(moneyRecordId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Valid moneyRecordId required' }
    }

    const parent = await MoneyRecord.findOne({ _id: moneyRecordId, userId })
    if (!parent) {
      return { mutationId, entityId, status: 'rejected', reason: 'Money record not found' }
    }

    const amountMinor =
      typeof payload.amountMinor === 'number' && Number.isInteger(payload.amountMinor)
        ? payload.amountMinor
        : typeof payload.amount === 'number'
          ? rupeesToPaise(payload.amount)
          : 0

    const parsed = moneyPaymentSchema.safeParse({
      amount: amountMinor / 100,
      paymentDate: payload.paymentDate,
      note: payload.note,
      idempotencyKey: mutationId,
    })
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }

    const created = await MoneyPayment.create({
      userId,
      lifeFlowId,
      moneyRecordId: parent._id,
      amountMinor,
      paymentDate: parsed.data.paymentDate,
      ...(parsed.data.note ? { note: parsed.data.note } : {}),
      idempotencyKey: mutationId,
      serverRevision: 1,
      lastMutationId: mutationId,
    })

    await recomputeMoneyRecordStatus(parent._id.toString(), userId)

    return {
      mutationId,
      entityId,
      serverId: created._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: created.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid payment ID' }
    }
    const current = await MoneyPayment.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'Payment not found' }
    }
    if (current.lastMutationId === mutationId) {
      return {
        mutationId,
        entityId,
        status: 'accepted',
        newRevision: current.serverRevision ?? 1,
        serverUpdatedAt: current.updatedAt.toISOString(),
      }
    }

    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification on payment',
        serverRecord: serializeMoneyPaymentForSync(current),
        newRevision: currentRev,
      }
    }

    if (typeof payload.amountMinor === 'number' && Number.isInteger(payload.amountMinor) && payload.amountMinor > 0) {
      current.amountMinor = payload.amountMinor
    }
    if (typeof payload.paymentDate === 'string' && payload.paymentDate.trim()) {
      current.paymentDate = payload.paymentDate.trim()
    }
    if ('note' in payload) {
      current.note = typeof payload.note === 'string' && payload.note.trim() ? payload.note.trim().slice(0, 500) : undefined
    }
    current.serverRevision = currentRev + 1
    current.lastMutationId = mutationId
    await current.save()
    await recomputeMoneyRecordStatus(current.moneyRecordId.toString(), userId)

    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: current.serverRevision,
      serverUpdatedAt: current.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid payment ID' }
    }
    const deleted = await MoneyPayment.findOneAndDelete({ _id: entityId, userId })
    if (deleted) {
      await recomputeMoneyRecordStatus(deleted.moneyRecordId.toString(), userId)
    }
    await recordTombstone({ userId, entityType: 'moneyPayment', entityId, mutationId })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// ─── GroupBill ────────────────────────────────────────────────────────────────

export async function applyGroupBillMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create' || op === 'update') {
    if (op === 'create') {
      const existing = await GroupBill.findOne({ userId, lastMutationId: mutationId })
      if (existing) {
        return {
          mutationId,
          entityId: existing._id.toString(),
          serverId: existing._id.toString(),
          status: 'accepted',
          newRevision: existing.serverRevision ?? 1,
          serverUpdatedAt: existing.updatedAt.toISOString(),
        }
      }
    }

    const parsed = groupBillSchema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }

    const resolvedPeople = []
    for (const person of parsed.data.people) {
      if (person.personId) {
        const { resolved, errorResponse } = await resolveOwnedPerson(person.personId, userId)
        if (errorResponse) {
          return { mutationId, entityId, status: 'rejected', reason: 'Invalid participant personId' }
        }
        resolvedPeople.push({
          id: person.id,
          name: resolved?.canonicalName ?? person.name,
          paidAmount: person.paidAmount,
          personId: resolved?.person._id,
          linkedUserId: resolved?.linkedUserId,
          linkedLifeFlowId: resolved?.linkedLifeFlowId,
        })
      } else {
        resolvedPeople.push({
          id: person.id,
          name: person.name,
          paidAmount: person.paidAmount,
        })
      }
    }

    const calc = calculateBill(
      resolvedPeople.map((p) => ({ id: p.id, name: p.name, paidAmount: p.paidAmount })),
      parsed.data.items,
      {
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue,
        taxType: parsed.data.taxType,
        taxValue: parsed.data.taxValue,
        serviceChargeType: parsed.data.serviceChargeType,
        serviceChargeValue: parsed.data.serviceChargeValue,
        tipType: parsed.data.tipType,
        tipValue: parsed.data.tipValue,
      },
      parsed.data.splitMode,
      parsed.data.customSplits,
    )

    const existingSettled = new Map<string, boolean>(
      (parsed.data.settlements ?? []).map((s) => [`${s.fromPerson}->${s.toPerson}`, Boolean(s.settled)]),
    )
    const settlements = calc.settlements.map((s) => ({
      ...s,
      settled: existingSettled.get(`${s.fromPerson}->${s.toPerson}`) ?? false,
    }))

    if (op === 'create') {
      const bill = await GroupBill.create({
        userId,
        lifeFlowId,
        name: parsed.data.name,
        date: parsed.data.date,
        currency: parsed.data.currency,
        people: resolvedPeople,
        items: parsed.data.items,
        splitMode: parsed.data.splitMode,
        customSplits: parsed.data.customSplits,
        discountType: parsed.data.discountType,
        discountValue: parsed.data.discountValue,
        taxType: parsed.data.taxType,
        taxValue: parsed.data.taxValue,
        serviceChargeType: parsed.data.serviceChargeType,
        serviceChargeValue: parsed.data.serviceChargeValue,
        tipType: parsed.data.tipType,
        tipValue: parsed.data.tipValue,
        subtotal: calc.totals.subtotal,
        discountAmount: calc.totals.discountAmount,
        taxAmount: calc.totals.taxAmount,
        serviceChargeAmount: calc.totals.serviceChargeAmount,
        tipAmount: calc.totals.tipAmount,
        total: calc.totals.grandTotal,
        settlements,
        savedAsExpense: Boolean(payload.savedAsExpense),
        serverRevision: 1,
        lastMutationId: mutationId,
      })

      return {
        mutationId,
        entityId,
        serverId: bill._id.toString(),
        status: 'accepted',
        newRevision: 1,
        serverUpdatedAt: bill.updatedAt.toISOString(),
      }
    }

    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid groupBill ID' }
    }

    const current = await GroupBill.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'GroupBill not found' }
    }
    if (current.lastMutationId === mutationId) {
      return {
        mutationId,
        entityId,
        status: 'accepted',
        newRevision: current.serverRevision ?? 1,
        serverUpdatedAt: current.updatedAt.toISOString(),
      }
    }

    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification on group bill',
        serverRecord: serializeGroupBillForSync(current),
        newRevision: currentRev,
      }
    }

    const updated = await GroupBill.findOneAndUpdate(
      { _id: entityId, userId },
      {
        $set: {
          name: parsed.data.name,
          date: parsed.data.date,
          currency: parsed.data.currency,
          people: resolvedPeople,
          items: parsed.data.items,
          splitMode: parsed.data.splitMode,
          customSplits: parsed.data.customSplits,
          discountType: parsed.data.discountType,
          discountValue: parsed.data.discountValue,
          taxType: parsed.data.taxType,
          taxValue: parsed.data.taxValue,
          serviceChargeType: parsed.data.serviceChargeType,
          serviceChargeValue: parsed.data.serviceChargeValue,
          tipType: parsed.data.tipType,
          tipValue: parsed.data.tipValue,
          subtotal: calc.totals.subtotal,
          discountAmount: calc.totals.discountAmount,
          taxAmount: calc.totals.taxAmount,
          serviceChargeAmount: calc.totals.serviceChargeAmount,
          tipAmount: calc.totals.tipAmount,
          total: calc.totals.grandTotal,
          settlements,
          serverRevision: currentRev + 1,
          lastMutationId: mutationId,
        },
      },
      { returnDocument: 'after' },
    )

    if (!updated) {
      return { mutationId, entityId, status: 'rejected', reason: 'GroupBill not found' }
    }

    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: updated.serverRevision ?? currentRev + 1,
      serverUpdatedAt: updated.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid groupBill ID' }
    }
    await GroupBill.findOneAndDelete({ _id: entityId, userId })
    await recordTombstone({ userId, entityType: 'groupBill', entityId, mutationId })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// ─── ProjectMessage ───────────────────────────────────────────────────────────

export async function applyProjectMessageMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  userId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : ''
    const text = typeof payload.text === 'string' ? payload.text.trim() : ''
    const idempotencyKey =
      typeof payload.idempotencyKey === 'string' && payload.idempotencyKey.trim()
        ? payload.idempotencyKey.trim()
        : mutationId

    if (!isValidObjectId(projectId) || !text || text.length > 4000) {
      return { mutationId, entityId, status: 'rejected', reason: 'Valid projectId and text required' }
    }

    const project = await Project.findById(projectId).select('_id userId').lean()
    if (!project) {
      return { mutationId, entityId, status: 'rejected', reason: 'Project not found' }
    }

    const isOwner = project.userId.toString() === userId
    if (!isOwner) {
      const membership = await ProjectMembership.findOne({ projectId, userId }).select('_id').lean()
      if (!membership) {
        return { mutationId, entityId, status: 'rejected', reason: 'Not authorized for project chat' }
      }
    }

    const existing = await ProjectMessage.findOne({ projectId, idempotencyKey })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: 1,
        serverUpdatedAt: existing.updatedAt.toISOString(),
      }
    }

    const sender = await User.findById(userId).select('name publicId').lean()
    if (!sender) {
      return { mutationId, entityId, status: 'rejected', reason: 'Sender user not found' }
    }

    const message = await ProjectMessage.create({
      projectId,
      senderId: userId,
      senderName: sender.name.slice(0, 50),
      senderLifeFlowId: sender.publicId,
      text,
      idempotencyKey,
      deleted: false,
    })

    return {
      mutationId,
      entityId,
      serverId: message._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: message.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid message ID' }
    }
    await ProjectMessage.findOneAndUpdate(
      { _id: entityId, senderId: userId },
      { $set: { deleted: true } },
    )
    await recordTombstone({ userId, entityType: 'projectMessage', entityId, mutationId })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unsupported chat op' }
}

// ─── Profile & Safe Settings ──────────────────────────────────────────────────

export async function applyProfileSettingsMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  userId: string,
): Promise<SyncMutationResult> {
  if (op !== 'update') {
    return { mutationId, entityId, status: 'rejected', reason: 'Only update is supported for profileSettings' }
  }

  const updateSet: Record<string, unknown> = {}
  if (typeof payload.name === 'string' && payload.name.trim()) {
    updateSet.name = payload.name.trim().slice(0, 100)
  }
  if (typeof payload.currency === 'string' && /^[A-Z]{3,5}$/.test(payload.currency.trim())) {
    updateSet.currency = payload.currency.trim()
  }
  if (typeof payload.timezone === 'string' && payload.timezone.trim()) {
    updateSet.timezone = payload.timezone.trim().slice(0, 64)
  }
  if (payload.appearancePreferences && typeof payload.appearancePreferences === 'object') {
    const a = payload.appearancePreferences
    if (a.theme === 'light' || a.theme === 'dark' || a.theme === 'system') {
      updateSet['appearancePreferences.theme'] = a.theme
    }
    if (typeof a.nightShiftEnabled === 'boolean') {
      updateSet['appearancePreferences.nightShiftEnabled'] = a.nightShiftEnabled
    }
    if (typeof a.nightShiftStart === 'string') {
      updateSet['appearancePreferences.nightShiftStart'] = a.nightShiftStart.slice(0, 5)
    }
    if (typeof a.nightShiftEnd === 'string') {
      updateSet['appearancePreferences.nightShiftEnd'] = a.nightShiftEnd.slice(0, 5)
    }
    if (typeof a.turnToneEnabled === 'boolean') {
      updateSet['appearancePreferences.turnToneEnabled'] = a.turnToneEnabled
    }
    if (typeof a.turnToneVolume === 'number' && a.turnToneVolume >= 0 && a.turnToneVolume <= 1) {
      updateSet['appearancePreferences.turnToneVolume'] = a.turnToneVolume
    }
  }
  if (payload.notificationPreferences && typeof payload.notificationPreferences === 'object') {
    const np = payload.notificationPreferences
    for (const k of ['habitReminders', 'taskReminders', 'spendingAlerts', 'dailySummary'] as const) {
      if (typeof np[k] === 'boolean') {
        updateSet[`notificationPreferences.${k}`] = np[k]
      }
    }
  }

  if (Object.keys(updateSet).length === 0) {
    return { mutationId, entityId, status: 'accepted', newRevision: 1 }
  }

  const updated = await User.findByIdAndUpdate(userId, { $set: updateSet }, { returnDocument: 'after' })
  if (!updated) {
    return { mutationId, entityId, status: 'rejected', reason: 'User not found' }
  }

  return {
    mutationId,
    entityId: updated._id.toString(),
    status: 'accepted',
    newRevision: 1,
    serverUpdatedAt: updated.updatedAt.toISOString(),
  }
}

// ─── Calendar Events ──────────────────────────────────────────────────────────

export async function applyCalendarEventMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const parsed = calendarEventSchema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }

    const existing = await CalendarEvent.findOne({ userId, lastMutationId: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
      }
    }

    const validated = await buildValidatedEventFields(parsed.data, {}, userId)
    if (!validated.ok) {
      return { mutationId, entityId, status: 'rejected', reason: validated.error }
    }

    const created = await CalendarEvent.create({
      ...validated.fields,
      userId,
      lifeFlowId,
      serverRevision: 1,
      lastMutationId: mutationId,
    })

    return {
      mutationId,
      entityId,
      serverId: created._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: created.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid event ID' }
    }
    const parsed = calendarEventPatchSchema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }

    const current = await CalendarEvent.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'Calendar event not found' }
    }
    if (current.lastMutationId === mutationId) {
      return { mutationId, entityId, status: 'accepted', newRevision: current.serverRevision ?? 1 }
    }

    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification',
        serverRecord: serializeCalendarEvent(current),
        newRevision: currentRev,
      }
    }

    const validated = await buildValidatedEventFields(
      parsed.data,
      {
        startDate: current.startDate,
        endDate: current.endDate,
        startTime: current.startTime,
        endTime: current.endTime,
        allDay: current.allDay,
        timezone: current.timezone,
        category: current.category,
      },
      userId,
    )
    if (!validated.ok) {
      return { mutationId, entityId, status: 'rejected', reason: validated.error }
    }

    const newRev = currentRev + 1
    const updated = await CalendarEvent.findOneAndUpdate(
      { _id: entityId, userId },
      { $set: { ...validated.fields, serverRevision: newRev, lastMutationId: mutationId } },
      { returnDocument: 'after' },
    )
    if (!updated) {
      return { mutationId, entityId, status: 'rejected', reason: 'Calendar event not found' }
    }

    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: newRev,
      serverUpdatedAt: updated.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid event ID' }
    }
    await applyScopedEventDelete({ id: entityId, userId, scope: 'series' })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// ─── Routine & RoutineLog Sync Handlers ───────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyRoutineMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  if (op === 'create') {
    const parsed = routineSchema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }
    const existing = await Routine.findOne({ userId, lastMutationId: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
      }
    }
    const routine = await Routine.create({
      ...parsed.data,
      userId,
      lifeFlowId,
      serverRevision: 1,
      lastMutationId: mutationId,
    })
    return {
      mutationId,
      entityId,
      serverId: routine._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: routine.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid routine ID' }
    }
    const parsed = routinePatchSchema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }
    const current = await Routine.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'Routine not found' }
    }
    if (current.lastMutationId === mutationId) {
      return { mutationId, entityId, status: 'accepted', newRevision: current.serverRevision ?? 1 }
    }
    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification',
        serverRecord: serializeRoutine(current),
        newRevision: currentRev,
      }
    }
    const newRev = currentRev + 1
    const updated = await Routine.findOneAndUpdate(
      { _id: entityId, userId },
      { $set: { ...parsed.data, serverRevision: newRev, lastMutationId: mutationId } },
      { returnDocument: 'after' },
    )
    if (!updated) {
      return { mutationId, entityId, status: 'rejected', reason: 'Routine not found' }
    }
    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: newRev,
      serverUpdatedAt: updated.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid routine ID' }
    }
    await Routine.findOneAndDelete({ _id: entityId, userId })
    const logs = await RoutineLog.find({ routineId: entityId, userId }).select('_id').lean()
    await RoutineLog.deleteMany({ routineId: entityId, userId })
    await recordTombstone({ userId, entityType: 'routine', entityId, mutationId })
    for (const l of logs) {
      await recordTombstone({ userId, entityType: 'routineLog', entityId: l._id.toString(), mutationId })
    }
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyRoutineLogMutation(
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  const parsed = routineLogSchema.safeParse(payload)
  if (!parsed.success) {
    return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
  }
  const { routineId, date, activityId, status, note, entries, timezone } = parsed.data
  if (!isValidObjectId(routineId)) {
    return { mutationId, entityId, status: 'rejected', reason: 'Valid routineId required' }
  }

  const routine = await Routine.findOne({ _id: routineId, userId })
  if (!routine) {
    return { mutationId, entityId, status: 'rejected', reason: 'Routine not found' }
  }

  const userDoc = await User.findById(userId).select('timezone').lean()
  const todayYmd = formatYmdInTimezone(new Date(), timezone || userDoc?.timezone || 'Asia/Kolkata')
  const logDate = date || todayYmd
  if (logDate > todayYmd) {
    return { mutationId, entityId, status: 'rejected', reason: 'Future routine dates cannot be logged' }
  }

  if (op === 'delete') {
    const removed = await RoutineLog.findOneAndDelete({ userId, routineId, date: logDate })
    if (removed) {
      await recordTombstone({ userId, entityType: 'routineLog', entityId: removed._id.toString(), mutationId })
    }
    return { mutationId, entityId, status: 'accepted' }
  }

  if (op === 'create' || op === 'update') {
    const existing = await RoutineLog.findOne({ userId, routineId, date: logDate })
    let nextEntries = existing ? existing.entries.map((e) => ({
      activityId: e.activityId,
      status: e.status,
      completedAt: e.completedAt,
      note: e.note,
    })) : []

    if (Array.isArray(entries)) {
      nextEntries = entries.map((e) => ({
        activityId: e.activityId,
        status: e.status,
        completedAt: e.completedAt ?? (e.status === 'completed' ? new Date().toISOString() : undefined),
        note: e.note,
      }))
    } else if (activityId) {
      nextEntries = nextEntries.filter((e) => e.activityId !== activityId)
      if (status && status !== 'pending') {
        nextEntries.push({
          activityId,
          status,
          completedAt: status === 'completed' ? new Date().toISOString() : undefined,
          note,
        })
      }
    }

    const saved = await RoutineLog.findOneAndUpdate(
      { userId, routineId, date: logDate },
      {
        $set: { entries: nextEntries, lastMutationId: mutationId },
        $inc: { serverRevision: 1 },
        $setOnInsert: { lifeFlowId },
      },
      { upsert: true, returnDocument: 'after' },
    )
    return {
      mutationId,
      entityId,
      serverId: saved._id.toString(),
      status: 'accepted',
      newRevision: saved.serverRevision ?? 1,
      serverUpdatedAt: saved.updatedAt.toISOString(),
    }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}

// ─── Academic Sync Handler ────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyAcademicSyncMutation(
  entityType: 'attendanceRecord' | 'academicAssignment' | 'studySession' | 'flashcardDeck',
  mutationId: string,
  entityId: string,
  op: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>,
  serverRevision: number | undefined,
  userId: string,
  lifeFlowId: string,
): Promise<SyncMutationResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const modelMap: Record<typeof entityType, { model: any; schema: any }> = {
    attendanceRecord: { model: AttendanceSession, schema: attendanceRecordSchema },
    academicAssignment: { model: AcademicAssignment, schema: academicAssignmentSchema },
    studySession: { model: StudySession, schema: studySessionSchema },
    flashcardDeck: { model: FlashcardDeck, schema: flashcardDeckSchema },
  }
  const { model, schema } = modelMap[entityType]

  if (op === 'create') {
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }
    const existing = await model.findOne({ userId, lastMutationId: mutationId })
    if (existing) {
      return {
        mutationId,
        entityId: existing._id.toString(),
        serverId: existing._id.toString(),
        status: 'accepted',
        newRevision: existing.serverRevision ?? 1,
      }
    }
    const created = await model.create({
      ...parsed.data,
      userId,
      lifeFlowId,
      serverRevision: 1,
      lastMutationId: mutationId,
    })
    return {
      mutationId,
      entityId,
      serverId: created._id.toString(),
      status: 'accepted',
      newRevision: 1,
      serverUpdatedAt: created.updatedAt.toISOString(),
    }
  }

  if (op === 'update') {
    if (!isValidObjectId(entityId)) {
      return { mutationId, entityId, status: 'rejected', reason: 'Invalid ID' }
    }
    const parsed = schema.partial().safeParse(payload)
    if (!parsed.success) {
      return { mutationId, entityId, status: 'rejected', reason: parsed.error.issues[0]?.message }
    }
    const current = await model.findOne({ _id: entityId, userId })
    if (!current) {
      return { mutationId, entityId, status: 'rejected', reason: 'Record not found' }
    }
    if (current.lastMutationId === mutationId) {
      return { mutationId, entityId, status: 'accepted', newRevision: current.serverRevision ?? 1 }
    }
    const currentRev = current.serverRevision ?? 0
    if (serverRevision !== undefined && currentRev > serverRevision) {
      return {
        mutationId,
        entityId,
        status: 'conflict',
        reason: 'Concurrent modification',
        serverRecord: serializeDoc(current),
        newRevision: currentRev,
      }
    }
    const newRev = currentRev + 1
    const updated = await model.findOneAndUpdate(
      { _id: entityId, userId },
      { $set: { ...parsed.data, serverRevision: newRev, lastMutationId: mutationId } },
      { returnDocument: 'after' },
    )
    if (!updated) return { mutationId, entityId, status: 'rejected', reason: 'Record not found' }
    return {
      mutationId,
      entityId,
      status: 'accepted',
      newRevision: newRev,
      serverUpdatedAt: updated.updatedAt.toISOString(),
    }
  }

  if (op === 'delete') {
    if (!isValidObjectId(entityId)) {
      return entityId.startsWith('local_')
        ? { mutationId, entityId, status: 'accepted' }
        : { mutationId, entityId, status: 'rejected', reason: 'Invalid ID' }
    }
    await model.findOneAndDelete({ _id: entityId, userId })
    await recordTombstone({ userId, entityType, entityId, mutationId })
    return { mutationId, entityId, status: 'accepted' }
  }

  return { mutationId, entityId, status: 'rejected', reason: 'Unknown op' }
}

