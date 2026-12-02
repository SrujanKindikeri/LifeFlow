/**
 * lib/peopleResolver.ts
 *
 * Canonical ID-based People identity & live display-name resolution for
 * Money Tracking and Shared Expenses (Group Bills).
 *
 * Design principles:
 *  - A Person's identity is their MongoDB ObjectId (`personId`) within the
 *    authenticated owner's People directory (and `linkedUserId` when linked to
 *    a registered LifeFlow account).
 *  - Frontend-supplied display names or email addresses are NEVER used for
 *    identity or notification routing when a `personId` / `linkedUserId` exists.
 *  - On read paths, live display names are resolved from the People (and
 *    linked User) collections so renaming a Person immediately reflects across
 *    lists, details, splits, payment histories, summaries, and notifications.
 */

import mongoose from 'mongoose'
import { NextResponse } from 'next/server'
import Person from '@/models/Person'
import User from '@/models/User'
import MoneyRecord from '@/models/MoneyRecord'
import GroupBill from '@/models/GroupBill'
import Notification from '@/models/Notification'
import type { IPerson } from '@/models/Person'

export interface ResolvedCanonicalPerson {
  person: IPerson & { _id: mongoose.Types.ObjectId }
  canonicalName: string
  linkedUserId?: mongoose.Types.ObjectId
  linkedLifeFlowId?: string
  linkedUserEmail?: string
  linkedUserVerified: boolean
}

export interface LivePersonInfo {
  name: string
  phone?: string
  linkedLifeFlowId?: string
  linkedUserId?: string
  source: 'manual' | 'lifeflow'
}

/**
 * Resolve and authorize a `personId` owned by `userId`.
 * Returns `errorResponse` (`400` invalid ObjectId, `404` missing or foreign)
 * when `personId` is provided but invalid/unauthorized.
 */
export async function resolveOwnedPerson(
  personId: string | null | undefined,
  userId: string,
): Promise<{ resolved: ResolvedCanonicalPerson | null; errorResponse: NextResponse | null }> {
  if (!personId) {
    return { resolved: null, errorResponse: null }
  }

  if (!mongoose.Types.ObjectId.isValid(personId)) {
    return {
      resolved: null,
      errorResponse: NextResponse.json({ error: 'Invalid personId' }, { status: 400 }),
    }
  }

  const personDoc = await Person.findOne({ _id: personId, userId })
    .select('_id userId name phone email linkedLifeFlowId linkedUserId source')
    .lean<IPerson & { _id: mongoose.Types.ObjectId }>()

  if (!personDoc) {
    return {
      resolved: null,
      errorResponse: NextResponse.json(
        { error: 'Person not found or does not belong to you.' },
        { status: 404 },
      ),
    }
  }

  let linkedUserId = personDoc.linkedUserId
  let linkedLifeFlowId = personDoc.linkedLifeFlowId
  let linkedUserEmail: string | undefined
  let linkedUserVerified = false
  let fallbackUserName: string | undefined

  if (linkedUserId || linkedLifeFlowId) {
    const userQuery = linkedUserId
      ? { _id: linkedUserId }
      : { publicId: linkedLifeFlowId }

    const targetUser = await User.findOne(userQuery)
      .select('_id publicId name email emailVerified accountStatus')
      .lean<{
        _id: mongoose.Types.ObjectId
        publicId: string
        name: string
        email: string
        emailVerified: boolean
        accountStatus?: string
      }>()

    if (targetUser && (targetUser.accountStatus ?? 'active') === 'active') {
      linkedUserId = targetUser._id
      linkedLifeFlowId = targetUser.publicId
      linkedUserEmail = targetUser.email
      linkedUserVerified = targetUser.emailVerified === true
      fallbackUserName = targetUser.name
    }
  }

  const canonicalName = personDoc.name?.trim() || fallbackUserName || 'Unknown'

  return {
    resolved: {
      person: personDoc,
      canonicalName,
      linkedUserId,
      linkedLifeFlowId,
      linkedUserEmail,
      linkedUserVerified,
    },
    errorResponse: null,
  }
}

/**
 * Batch-resolve current display names for a set of Person ObjectIds owned by `userId`.
 * Returns a map keyed by `personId` string.
 */
export async function resolveLivePersonMap(
  userId: string,
  rawPersonIds: Array<string | mongoose.Types.ObjectId | null | undefined>,
): Promise<Map<string, LivePersonInfo>> {
  const uniqueIds = Array.from(
    new Set(
      rawPersonIds
        .map((id) => (id ? id.toString() : ''))
        .filter((id) => mongoose.Types.ObjectId.isValid(id)),
    ),
  )

  const map = new Map<string, LivePersonInfo>()
  if (uniqueIds.length === 0) return map

  const people = await Person.find({
    userId,
    _id: { $in: uniqueIds.map((id) => new mongoose.Types.ObjectId(id)) },
  })
    .select('_id name phone linkedLifeFlowId linkedUserId source')
    .lean<Array<{
      _id: mongoose.Types.ObjectId
      name: string
      phone?: string
      linkedLifeFlowId?: string
      linkedUserId?: mongoose.Types.ObjectId
      source?: 'manual' | 'lifeflow'
    }>>()

  for (const p of people) {
    map.set(p._id.toString(), {
      name: p.name,
      phone: p.phone,
      linkedLifeFlowId: p.linkedLifeFlowId,
      linkedUserId: p.linkedUserId ? p.linkedUserId.toString() : undefined,
      source: p.source ?? 'manual',
    })
  }

  return map
}

/**
 * Execute `work(session)` inside a MongoDB transaction when supported (replica sets),
 * safely falling back to a non-transactional execution on standalone instances
 * (e.g. local single-node dev DBs or `mongodb-memory-server` in tests).
 */
export async function runWithOptionalTransaction<T>(
  work: (session: mongoose.ClientSession | null) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession()
  try {
    let result!: T
    await session.withTransaction(async () => {
      result = await work(session)
    })
    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const errAny = err as { code?: number; originalError?: { message?: string; code?: number } }
    const combinedMsg = `${msg} ${errAny?.originalError?.message ?? ''}`
    const isStandaloneUnsupported =
      errAny?.code === 20 ||
      errAny?.originalError?.code === 20 ||
      combinedMsg.includes('Transaction numbers are only allowed on a replica set member') ||
      combinedMsg.includes('Transaction is not supported') ||
      combinedMsg.includes('sessions are not supported') ||
      combinedMsg.includes('does not support retryable writes')
    if (isStandaloneUnsupported) {
      return await work(null)
    }
    throw err
  } finally {
    await session.endSession()
  }
}

/**
 * Propagate a Person's updated display name across linked MoneyRecords, GroupBills,
 * and Notifications atomically (using transactions where supported), without modifying
 * ownership, payment relationships, or participant IDs.
 */
export async function propagatePersonRename(params: {
  userId: string
  personId: string
  oldName?: string
  newName: string
}): Promise<{ moneyRecordsUpdated: number; groupBillsUpdated: number; notificationsUpdated: number }> {
  const { userId, personId, oldName, newName } = params
  const personObjId = new mongoose.Types.ObjectId(personId)
  const userObjId = new mongoose.Types.ObjectId(userId)

  return runWithOptionalTransaction(async (session) => {
    const opt = session ? { session } : {}

    const mrRes = await MoneyRecord.updateMany(
      { userId: userObjId, personId: personObjId },
      { $set: { 'person.name': newName } },
      opt,
    )

    const bills = await GroupBill.find({
      userId: userObjId,
      'people.personId': personObjId,
    })
      .select('_id people')
      .session(session)

    let groupBillsUpdated = 0
    for (const bill of bills) {
      let dirty = false
      for (const participant of bill.people) {
        if (participant.personId && participant.personId.toString() === personId && participant.name !== newName) {
          participant.name = newName
          dirty = true
        }
      }
      if (dirty) {
        await bill.save(opt)
        groupBillsUpdated++
      }
    }

    let notificationsUpdated = 0
    if (oldName && oldName.trim() && oldName.trim() !== newName) {
      const escapedOld = oldName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const oldRe = new RegExp(escapedOld, 'g')
      const linkedNotifs = await Notification.find({
        relatedPersonId: personObjId,
      })
        .select('_id title message')
        .session(session)

      for (const n of linkedNotifs) {
        const nextTitle = n.title.replace(oldRe, newName)
        const nextMessage = n.message.replace(oldRe, newName)
        if (nextTitle !== n.title || nextMessage !== n.message) {
          n.title = nextTitle.slice(0, 100)
          n.message = nextMessage.slice(0, 500)
          await n.save(opt)
          notificationsUpdated++
        }
      }
    }

    return {
      moneyRecordsUpdated: mrRes.modifiedCount ?? 0,
      groupBillsUpdated,
      notificationsUpdated,
    }
  })
}
