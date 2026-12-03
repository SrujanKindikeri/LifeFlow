import NetInfo, { type NetInfoState } from '@react-native-community/netinfo'
import { getConfiguredApiBaseUrl } from '../api/client'

export function isNetInfoOnline(state: NetInfoState): boolean {
  if (state.isConnected === false) return false
  if (state.isInternetReachable === false) return false
  return Boolean(state.isConnected)
}

export async function probeServerReachability(timeoutMs = 3500): Promise<boolean> {
  try {
    const baseUrl = await getConfiguredApiBaseUrl()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        headers: { Accept: 'application/json', 'X-LifeFlow-Client': 'mobile' },
        signal: controller.signal,
      })
      return res.ok || res.status < 500
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return false
  }
}

export function subscribeToConnectivity(
  onChange: (online: boolean) => void,
): () => void {
  let active = true
  let lastOnline: boolean | null = null

  const notify = (next: boolean) => {
    if (!active) return
    if (lastOnline === next) return
    lastOnline = next
    onChange(next)
  }

  NetInfo.fetch()
    .then(async (state) => {
      const basic = isNetInfoOnline(state)
      if (!basic) {
        notify(false)
        return
      }
      const reachable = await probeServerReachability()
      notify(reachable || basic)
    })
    .catch(() => {
      notify(false)
    })

  const unsubscribe = NetInfo.addEventListener(async (state) => {
    const basic = isNetInfoOnline(state)
    if (!basic) {
      notify(false)
      return
    }
    const reachable = await probeServerReachability()
    notify(reachable)
  })

  return () => {
    active = false
    unsubscribe()
  }
}
