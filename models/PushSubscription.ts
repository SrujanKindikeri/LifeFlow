/**
 * models/PushSubscription.ts — Web Push subscription storage.
 *
 * One document per browser/device per user.  A single user can have many
 * active subscriptions (phone, laptop, work desktop, etc.).
 *
 * SECURITY RULES
 * ──────────────
 * - userId is always set server-side from the authenticated session.
 * - Never trust a userId supplied by the client.
 * - Queries always include userId so one user can never read or delete
 *   another user's subscriptions.
 *
 * CLEANUP
 * ───────
 * When the push provider returns a 410 Gone or 404 error for an endpoint,
 * the subscription is stale and should be removed.  The push sender utility
 * (lib/pushSender.ts) handles this automatically.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IPushSubscriptionKeys {
  p256dh: string
  auth: string
}

export interface IPushSubscription extends Document {
  _id: mongoose.Types.ObjectId
  /** Server-derived from authenticated session — never from client input. */
  userId: mongoose.Types.ObjectId
  /** LF-XXXXXXXX identifier, server-derived. */
  lifeFlowId: string
  /** Delivery channel: browser Web Push, Expo mobile push, FCM, or native local relay. */
  provider?: 'web' | 'expo' | 'fcm' | 'electron-native' | 'android-local'
  /** Platform identifier for device routing. */
  platform?: 'web' | 'windows' | 'android'
  /** Stable per-device identifier (non-PII). */
  deviceId?: string
  /** Optional human-friendly device label. */
  deviceName?: string
  /** App or browser version. */
  appVersion?: string
  /** OS/Browser permission state reported by the client. */
  permissionStatus?: 'granted' | 'denied' | 'default' | 'unsupported'
  /** Subscription/device health status. */
  status?: 'active' | 'invalid' | 'revoked'
  /** Consecutive delivery failure count. */
  failureCount?: number
  /** Last time this device registered or checked in. */
  lastSeenAt?: Date
  /** Last time the push token or subscription was updated. */
  tokenUpdatedAt?: Date
  /** Timestamp of last provider-accepted or confirmed delivery. */
  lastSuccessfulDeliveryAt?: Date
  /** Last delivery failure reason (never sensitive). */
  lastFailureReason?: string
  /** Expo push token when provider === 'expo'. */
  expoPushToken?: string
  /** Firebase Cloud Messaging token when provider === 'fcm'. */
  fcmToken?: string
  /** The push endpoint URL returned by the browser's PushManager (or expo://token). */
  endpoint: string
  /** Optional expiry time returned by the browser (null = no explicit expiry). */
  expirationTime: number | null
  /** ECDH public key and auth secret for Web Push message encryption. */
  keys: IPushSubscriptionKeys
  /** Browser / UA string (first 200 chars only — not sensitive, useful for debugging). */
  userAgent: string
  createdAt: Date
  updatedAt: Date
}

const PushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    lifeFlowId: { type: String, required: true, index: true },
    provider: {
      type: String,
      enum: ['web', 'expo', 'fcm', 'electron-native', 'android-local'],
      default: 'web',
    },
    platform: {
      type: String,
      enum: ['web', 'windows', 'android'],
      default: 'web',
      index: true,
    },
    deviceId: { type: String, maxlength: 128 },
    deviceName: { type: String, maxlength: 120 },
    appVersion: { type: String, maxlength: 40 },
    permissionStatus: {
      type: String,
      enum: ['granted', 'denied', 'default', 'unsupported'],
      default: 'granted',
    },
    status: {
      type: String,
      enum: ['active', 'invalid', 'revoked'],
      default: 'active',
      index: true,
    },
    failureCount: { type: Number, default: 0 },
    lastSeenAt: { type: Date, default: Date.now },
    tokenUpdatedAt: { type: Date, default: Date.now },
    lastSuccessfulDeliveryAt: { type: Date },
    lastFailureReason: { type: String, maxlength: 240 },
    expoPushToken: { type: String, maxlength: 255 },
    fcmToken: { type: String, maxlength: 512 },
    endpoint: { type: String, required: true, maxlength: 2048 },
    expirationTime: { type: Number, default: null },
    keys: {
      p256dh: { type: String, required: true },
      auth:   { type: String, required: true },
    },
    userAgent: { type: String, default: '', maxlength: 200 },
  },
  { timestamps: true }
)

// One endpoint can only be registered once per user.
// Two different users on the same shared browser are an edge-case we guard
// against — the endpoint is still globally unique, but we scope the unique
// index to (userId, endpoint) to allow the same browser to re-subscribe
// after account switch without hitting a global duplicate-key error.
PushSubscriptionSchema.index({ userId: 1, endpoint: 1 }, { unique: true })

const PushSubscription: Model<IPushSubscription> =
  mongoose.models.PushSubscription ||
  mongoose.model<IPushSubscription>('PushSubscription', PushSubscriptionSchema)

export default PushSubscription
