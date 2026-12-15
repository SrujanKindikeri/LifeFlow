import {
  upsertDeliveryRecord,
  type AdapterDispatchSummary,
  type PlatformDeliveryAdapter,
  type PlatformSubscriptionRecord,
  type PushPayload,
} from './types'

/**
 * ElectronNotificationAdapter queues canonical notifications for active
 * Windows Desktop (`electron-native`) installations, which pull & display them
 * via Electron's native `Notification` API while the app is running and ack
 * back `device_received`, `displayed`, and `clicked`.
 */
export class ElectronNotificationAdapter implements PlatformDeliveryAdapter {
  readonly platform = 'windows' as const

  isConfigured(): boolean {
    return true
  }

  async dispatch(
    userId: string,
    subscriptions: PlatformSubscriptionRecord[],
    payload: PushPayload,
  ): Promise<AdapterDispatchSummary> {
    const summary: AdapterDispatchSummary = {
      platform: 'windows',
      attempted: subscriptions.length,
      sent: 0,
      queued: 0,
      failed: 0,
      removed: 0,
      configured: true,
    }

    for (const sub of subscriptions) {
      const deviceKey = sub.deviceId || `windows:${sub._id.toString()}`
      await upsertDeliveryRecord({
        notificationId: payload.notificationId,
        userId,
        subscriptionId: sub._id,
        deviceKey,
        platform: 'windows',
        provider: 'electron-native',
        status: 'queued',
        attemptCount: 1,
      })
      summary.queued += 1
    }

    return summary
  }
}

export const electronNotificationAdapter = new ElectronNotificationAdapter()
