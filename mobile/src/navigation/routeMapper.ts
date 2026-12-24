export type AuthScreenName = 'Login' | 'Signup' | 'VerifyEmail' | 'ForgotPassword' | 'TwoFactor'
export type TabScreenName = 'Home' | 'Tasks' | 'Money' | 'Notes' | 'More'

export type AuthStackParamList = {
  Login: undefined
  Signup: undefined
  VerifyEmail: { email?: string } | undefined
  ForgotPassword: undefined
  TwoFactor: { method?: string; maskedEmail?: string } | undefined
}

export type MainTabsParamList = {
  Home: undefined
  Tasks: undefined
  Money: undefined
  Notes: undefined
  More: undefined
}

export type RootStackParamList = {
  Auth: { screen?: AuthScreenName; params?: Record<string, unknown> } | undefined
  MainTabs: { screen?: TabScreenName } | undefined
  Notifications: undefined
  Calendar: undefined
  Habits: undefined
  Academic: { initialTab?: string } | undefined
  Vault: undefined
  Assistant: undefined
  Activity: undefined
  Profile: undefined
  Projects: { projectId?: string } | undefined
  Invitations: undefined
  Drafts: undefined
  Planning: { section?: 'weekly' | 'goals' | 'intelligence' } | undefined
  FinanceHub: { section?: 'subscriptions' | 'savings' | 'budgets' | 'people' | 'review' | 'analytics' } | undefined
  WorkEarnings: undefined
  Security: undefined
  FloatingLauncher: undefined
  CommandCenter: undefined
  Legal: { docKey?: 'terms' | 'privacy' | 'cookies' | 'retention' } | undefined
  Experience: undefined
  Entertainment: { tab?: 'discover' | 'watchlist' | 'rooms' | 'friends' } | undefined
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
  const [pathOnly, queryStr] = rawPath.split('?')
  let params: Record<string, unknown> | undefined =
    typeof target === 'string' ? undefined : target.params
  if (queryStr) {
    const parsedQuery: Record<string, unknown> = { ...(params ?? {}) }
    for (const pair of queryStr.split('&')) {
      const [k, v] = pair.split('=')
      if (k) {
        parsedQuery[decodeURIComponent(k)] = v !== undefined ? decodeURIComponent(v) : ''
      }
    }
    params = parsedQuery
  }
  const clean = (pathOnly || '').replace(/\/+$/, '') || '/'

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
    case '/app/dashboard':
    case '/dashboard':
    case '/':
      return { rootScreen: 'MainTabs', nestedScreen: 'Home' }
    case '/tasks':
    case '/app/tasks':
    case '/(tabs)/tasks':
      return { rootScreen: 'MainTabs', nestedScreen: 'Tasks', params }
    case '/(tabs)/money':
    case '/money':
    case '/app/money':
    case '/app/expenses':
    case '/expenses':
      return { rootScreen: 'MainTabs', nestedScreen: 'Money', params }
    case '/(tabs)/notes':
    case '/notes':
    case '/app/notes':
      return { rootScreen: 'MainTabs', nestedScreen: 'Notes', params }
    case '/more':
    case '/app/more':
    case '/(tabs)/more':
      return { rootScreen: 'MainTabs', nestedScreen: 'More' }
    case '/(tabs)/activity':
    case '/activity':
    case '/app/activity':
      return { rootScreen: 'Activity' }
    case '/(tabs)/profile':
    case '/profile':
    case '/app/profile':
      return { rootScreen: 'Profile' }
    case '/notifications':
    case '/app/notifications':
      return { rootScreen: 'Notifications' }
    case '/calendar':
    case '/app/calendar':
      return { rootScreen: 'Calendar' }
    case '/habits':
    case '/app/habits':
      return { rootScreen: 'Habits' }
    case '/academic':
    case '/app/academic':
      return { rootScreen: 'Academic', params }
    case '/app/academic/jobs':
      return { rootScreen: 'Academic', params: { initialTab: 'jobs' } }
    case '/app/academic/drive-tracking':
      return { rootScreen: 'Academic', params: { initialTab: 'drive_tracking' } }
    case '/app/academic/verification':
      return { rootScreen: 'Academic', params: { initialTab: 'verification' } }
    case '/vault':
    case '/app/vault':
      return { rootScreen: 'Vault' }
    case '/assistant':
    case '/app/assistant':
      return { rootScreen: 'Assistant' }
    case '/projects':
    case '/app/projects':
      return { rootScreen: 'Projects', params }
    case '/invitations':
    case '/app/invitations':
      return { rootScreen: 'Invitations' }
    case '/drafts':
    case '/app/drafts':
      return { rootScreen: 'Drafts' }
    case '/weekly-planning':
    case '/app/weekly-planning':
      return { rootScreen: 'Planning', params: { section: 'weekly' } }
    case '/goals':
    case '/app/goals':
      return { rootScreen: 'Planning', params: { section: 'goals' } }
    case '/daily-intelligence':
    case '/app/daily-intelligence':
      return { rootScreen: 'Planning', params: { section: 'intelligence' } }
    case '/subscriptions':
    case '/app/subscriptions':
      return { rootScreen: 'FinanceHub', params: { section: 'subscriptions' } }
    case '/savings':
    case '/app/savings':
      return { rootScreen: 'FinanceHub', params: { section: 'savings' } }
    case '/budgets':
    case '/app/budgets':
      return { rootScreen: 'FinanceHub', params: { section: 'budgets' } }
    case '/people':
    case '/app/people':
      return { rootScreen: 'FinanceHub', params: { section: 'people' } }
    case '/financial-review':
    case '/app/financial-review':
      return { rootScreen: 'FinanceHub', params: { section: 'review' } }
    case '/analytics':
    case '/app/analytics':
      return { rootScreen: 'FinanceHub', params: { section: 'analytics' } }
    case '/work-earnings':
    case '/app/work-earnings':
      return { rootScreen: 'WorkEarnings' }
    case '/security':
    case '/app/settings/security':
      return { rootScreen: 'Security' }
    case '/floating-launcher':
    case '/app/settings/floating-launcher':
      return { rootScreen: 'FloatingLauncher' }
    case '/command-center':
      return { rootScreen: 'CommandCenter' }
    case '/legal':
      return { rootScreen: 'Legal', params }
    case '/experience':
      return { rootScreen: 'Experience' }
    case '/entertainment':
    case '/entertainment/home':
    case '/entertainment/discover':
      return { rootScreen: 'Entertainment', params: { tab: 'discover' } }
    case '/entertainment/watchlist':
      return { rootScreen: 'Entertainment', params: { tab: 'watchlist' } }
    case '/entertainment/rooms':
      return { rootScreen: 'Entertainment', params: { tab: 'rooms' } }
    case '/entertainment/friends':
      return { rootScreen: 'Entertainment', params: { tab: 'friends' } }
    default:
      if (clean.startsWith('/app/projects/')) {
        return { rootScreen: 'Projects', params: { projectId: clean.replace('/app/projects/', '') } }
      }
      if (clean.startsWith('/app/focus/')) {
        return { rootScreen: 'MainTabs', nestedScreen: 'Tasks' }
      }
      return { rootScreen: 'Notifications' }
  }
}
