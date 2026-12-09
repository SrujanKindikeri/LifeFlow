import logger from '@/lib/logger'
import { runNotificationScheduler } from '@/lib/notificationScheduler'
import { runSubscriptionScheduler } from '@/lib/subscriptionScheduler'
import { withSchedulerLock } from '@/lib/schedulerLock'

export interface LocalWorkerStatusSnapshot {
  enabled: boolean
  running: boolean
  status: 'running' | 'stopped' | 'error'
  startedAt: string | null
  lastNotificationTickAt: string | null
  lastSubscriptionTickAt: string | null
  lastError: string | null
}

interface WorkerState {
  started: boolean
  startedAt: string | null
  lastNotificationTickAt: string | null
  lastSubscriptionTickAt: string | null
  lastError: string | null
  notifTimer: ReturnType<typeof setInterval> | null
  subTimer: ReturnType<typeof setInterval> | null
  bootTimeout: ReturnType<typeof setTimeout> | null
}

const globalForWorkers = globalThis as typeof globalThis & {
  __lifeflowLocalWorkers?: WorkerState
}

function getState(): WorkerState {
  if (!globalForWorkers.__lifeflowLocalWorkers) {
    globalForWorkers.__lifeflowLocalWorkers = {
      started: false,
      startedAt: null,
      lastNotificationTickAt: null,
      lastSubscriptionTickAt: null,
      lastError: null,
      notifTimer: null,
      subTimer: null,
      bootTimeout: null,
    }
  }
  return globalForWorkers.__lifeflowLocalWorkers
}

export function startLocalDesktopWorkers(): void {
  const state = getState()
  if (state.started) return

  state.started = true
  state.startedAt = new Date().toISOString()
  state.lastError = null

  const runNotifications = async () => {
    try {
      await withSchedulerLock('notification_scheduler', 45_000, () => runNotificationScheduler(90))
      state.lastNotificationTickAt = new Date().toISOString()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      state.lastError = `Notification worker: ${msg.slice(0, 200)}`
      logger.warn('[local-workers] Notification tick failed', { errorMessage: msg })
    }
  }

  const runSubscriptions = async () => {
    try {
      await withSchedulerLock('subscription_scheduler', 90_000, () => runSubscriptionScheduler())
      state.lastSubscriptionTickAt = new Date().toISOString()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      state.lastError = `Subscription worker: ${msg.slice(0, 200)}`
      logger.warn('[local-workers] Subscription tick failed', { errorMessage: msg })
    }
  }

  state.bootTimeout = setTimeout(() => {
    void runNotifications()
    void runSubscriptions()
  }, 5_000)
  if (typeof state.bootTimeout.unref === 'function') state.bootTimeout.unref()

  state.notifTimer = setInterval(() => {
    void runNotifications()
  }, 60_000)
  if (typeof state.notifTimer.unref === 'function') state.notifTimer.unref()

  state.subTimer = setInterval(() => {
    void runSubscriptions()
  }, 15 * 60_000)
  if (typeof state.subTimer.unref === 'function') state.subTimer.unref()

  logger.info('[local-workers] Single-instance desktop background workers started')
}

export function stopLocalDesktopWorkers(): void {
  const state = getState()
  if (state.bootTimeout) {
    clearTimeout(state.bootTimeout)
    state.bootTimeout = null
  }
  if (state.notifTimer) {
    clearInterval(state.notifTimer)
    state.notifTimer = null
  }
  if (state.subTimer) {
    clearInterval(state.subTimer)
    state.subTimer = null
  }
  state.started = false
}

export function getLocalWorkerStatus(): LocalWorkerStatusSnapshot {
  const state = getState()
  const enabled = process.env.LIFEFLOW_LOCAL_BACKEND === '1'
  return {
    enabled,
    running: state.started,
    status: !state.started ? 'stopped' : state.lastError ? 'error' : 'running',
    startedAt: state.startedAt,
    lastNotificationTickAt: state.lastNotificationTickAt,
    lastSubscriptionTickAt: state.lastSubscriptionTickAt,
    lastError: state.lastError,
  }
}
