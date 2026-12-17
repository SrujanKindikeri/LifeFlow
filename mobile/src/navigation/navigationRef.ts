import {
  createNavigationContainerRef,
  StackActions,
  useNavigation,
  useRoute,
} from '@react-navigation/native'
import { useCallback, useMemo } from 'react'
import {
  parseAppRouteTarget,
  type AppRouteInput,
  type RootStackParamList,
} from './routeMapper'

export const navigationRef = createNavigationContainerRef<RootStackParamList>()

function dispatchNavigate(target: AppRouteInput, replaceMode: boolean): void {
  if (!navigationRef.isReady()) return
  const parsed = parseAppRouteTarget(target)

  if (
    parsed.rootScreen === 'Notifications' ||
    parsed.rootScreen === 'Calendar' ||
    parsed.rootScreen === 'Habits' ||
    parsed.rootScreen === 'Academic' ||
    parsed.rootScreen === 'Vault' ||
    parsed.rootScreen === 'Assistant' ||
    parsed.rootScreen === 'Activity' ||
    parsed.rootScreen === 'Profile' ||
    parsed.rootScreen === 'Projects' ||
    parsed.rootScreen === 'Invitations' ||
    parsed.rootScreen === 'Drafts' ||
    parsed.rootScreen === 'Planning' ||
    parsed.rootScreen === 'FinanceHub' ||
    parsed.rootScreen === 'Security' ||
    parsed.rootScreen === 'FloatingLauncher' ||
    parsed.rootScreen === 'Legal' ||
    parsed.rootScreen === 'CommandCenter'
  ) {
    if (replaceMode) {
      navigationRef.dispatch(StackActions.replace(parsed.rootScreen, parsed.params))
    } else {
      ;(navigationRef.navigate as (name: string, params?: unknown) => void)(
        parsed.rootScreen,
        parsed.params,
      )
    }
    return
  }

  if (parsed.rootScreen === 'Auth') {
    const authPayload = parsed.nestedScreen
      ? ({ screen: parsed.nestedScreen, params: parsed.params } as never)
      : undefined
    if (replaceMode && navigationRef.getCurrentRoute()?.name !== 'Auth') {
      navigationRef.dispatch(StackActions.replace('Auth', authPayload))
    } else {
      navigationRef.navigate('Auth', authPayload as never)
    }
    return
  }

  const tabPayload = parsed.nestedScreen
    ? ({ screen: parsed.nestedScreen, params: parsed.params } as never)
    : undefined
  if (replaceMode && navigationRef.getCurrentRoute()?.name !== 'MainTabs') {
    navigationRef.dispatch(StackActions.replace('MainTabs', tabPayload))
  } else {
    navigationRef.navigate('MainTabs', tabPayload as never)
  }
}

export function navigateToRoute(target: AppRouteInput): void {
  dispatchNavigate(target, false)
}

export function replaceWithRoute(target: AppRouteInput): void {
  dispatchNavigate(target, true)
}

export const router = {
  push: navigateToRoute,
  replace: replaceWithRoute,
  back: () => {
    if (navigationRef.isReady() && navigationRef.canGoBack()) {
      navigationRef.goBack()
    }
  },
}

export function useAppRouter() {
  const navigation = useNavigation()

  const push = useCallback((target: AppRouteInput) => {
    dispatchNavigate(target, false)
  }, [])

  const replace = useCallback((target: AppRouteInput) => {
    dispatchNavigate(target, true)
  }, [])

  const back = useCallback(() => {
    if (navigation.canGoBack()) {
      navigation.goBack()
    } else if (navigationRef.isReady() && navigationRef.canGoBack()) {
      navigationRef.goBack()
    }
  }, [navigation])

  return useMemo(() => ({ push, replace, back }), [push, replace, back])
}

export function useRouteParams<T extends Record<string, string | undefined>>(): Partial<T> {
  const route = useRoute()
  return ((route.params as Partial<T> | undefined) ?? {})
}
