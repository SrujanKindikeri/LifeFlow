export type AuthScreenName = 'Login' | 'Signup' | 'VerifyEmail' | 'ForgotPassword' | 'TwoFactor'
export type TabScreenName = 'Home' | 'Money' | 'Notes' | 'Activity' | 'Profile'

export type AuthStackParamList = {
  Login: undefined
  Signup: undefined
  VerifyEmail: { email?: string } | undefined
  ForgotPassword: undefined
  TwoFactor: { method?: string; maskedEmail?: string } | undefined
}

export type MainTabsParamList = {
  Home: undefined
  Money: undefined
  Notes: undefined
  Activity: undefined
  Profile: undefined
}

export type RootStackParamList = {
  Auth: { screen?: AuthScreenName; params?: Record<string, unknown> } | undefined
  MainTabs: { screen?: TabScreenName } | undefined
  Notifications: undefined
  Calendar: undefined
  Habits: undefined
  Academic: undefined
  Vault: undefined
  Assistant: undefined
  CommandCenter: undefined
  Legal: { docKey?: 'terms' | 'privacy' | 'cookies' | 'retention' } | undefined
}

export type AppRouteInput =
  | string
  | {
      pathname: string
      params?: Record<string, string | undefined>
    }

export interface ParsedRouteTarget {
  rootScreen: keyof RootStackParamList
  nestedScreen?: AuthScreenName | TabScreenName
  params?: Record<string, unknown>
}

export function parseAppRouteTarget(target: AppRouteInput): ParsedRouteTarget {
  const rawPath = typeof target === 'string' ? target : target.pathname
  const params = typeof target === 'string' ? undefined : target.params
  const clean = rawPath.split('?')[0].replace(/\/+$/, '') || '/'

  switch (clean) {
    case '/(auth)/login':
    case '/login':
      return { rootScreen: 'Auth', nestedScreen: 'Login' }
    case '/(auth)/signup':
    case '/signup':
      return { rootScreen: 'Auth', nestedScreen: 'Signup' }
    case '/(auth)/verify-email':
    case '/verify-email':
      return { rootScreen: 'Auth', nestedScreen: 'VerifyEmail', params }
    case '/(auth)/forgot-password':
    case '/forgot-password':
      return { rootScreen: 'Auth', nestedScreen: 'ForgotPassword' }
    case '/(auth)/2fa':
    case '/2fa':
      return { rootScreen: 'Auth', nestedScreen: 'TwoFactor', params }
    case '/(tabs)':
    case '/(tabs)/index':
    case '/':
      return { rootScreen: 'MainTabs', nestedScreen: 'Home' }
    case '/(tabs)/money':
    case '/money':
      return { rootScreen: 'MainTabs', nestedScreen: 'Money' }
    case '/(tabs)/notes':
    case '/notes':
      return { rootScreen: 'MainTabs', nestedScreen: 'Notes' }
    case '/(tabs)/activity':
    case '/activity':
      return { rootScreen: 'MainTabs', nestedScreen: 'Activity' }
    case '/(tabs)/profile':
    case '/profile':
      return { rootScreen: 'MainTabs', nestedScreen: 'Profile' }
    case '/notifications':
      return { rootScreen: 'Notifications' }
    case '/calendar':
      return { rootScreen: 'Calendar' }
    case '/habits':
      return { rootScreen: 'Habits' }
    case '/academic':
      return { rootScreen: 'Academic' }
    case '/vault':
      return { rootScreen: 'Vault' }
    case '/assistant':
      return { rootScreen: 'Assistant' }
    case '/command-center':
      return { rootScreen: 'CommandCenter' }
    case '/legal':
      return { rootScreen: 'Legal', params }
    default:
      return { rootScreen: 'Notifications' }
  }
}
