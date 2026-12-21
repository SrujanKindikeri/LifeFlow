import type { LucideIcon } from 'lucide-react'
import {
  LayoutDashboard,
  StickyNote,
  CheckSquare,
  Flame,
  Wallet,
  BarChart3,
  User,
  FolderOpen,
  CreditCard,
  PiggyBank,
  Users,
  Calendar,
  TrendingUp,
  Activity,
  BarChart2,
  BookOpen,
  Mail,
  ShieldCheck,
  GraduationCap,
  Sparkles,
  Briefcase,
  Download,
} from 'lucide-react'
import { getFeatureByHref } from '@/lib/features/catalog'

export interface NavItem {
  href: string
  icon: LucideIcon
  label: string
}

export interface NavGroup {
  id: string
  label: string | null
  items: NavItem[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'main',
    label: 'Main',
    items: [
      { href: '/app/dashboard', icon: LayoutDashboard, label: 'Home' },
      { href: '/app/vault', icon: ShieldCheck, label: 'Doc Vault' },
    ],
  },
  {
    id: 'personal',
    label: 'Personal',
    items: [
      { href: '/app/notes', icon: StickyNote, label: 'Notes' },
      { href: '/app/tasks', icon: CheckSquare, label: 'Tasks' },
      { href: '/app/habits', icon: Flame, label: 'Habits' },
      { href: '/app/projects', icon: FolderOpen, label: 'Projects' },
      { href: '/app/invitations', icon: Mail, label: 'Invitations' },
      { href: '/app/drafts', icon: BookOpen, label: 'Drafts' },
      { href: '/app/calendar', icon: Calendar, label: 'Calendar' },
      { href: '/app/activity', icon: Activity, label: 'Activity' },
      { href: '/app/weekly-planning', icon: Calendar, label: 'Weekly Planning' },
    ],
  },
  {
    id: 'money',
    label: 'Money',
    items: [
      { href: '/app/expenses', icon: Wallet, label: 'Expenses' },
      { href: '/app/work-earnings', icon: Briefcase, label: 'Work & Earnings' },
      { href: '/app/subscriptions', icon: CreditCard, label: 'Subscriptions' },
      { href: '/app/savings', icon: PiggyBank, label: 'Savings Goals' },
      { href: '/app/budgets', icon: BarChart2, label: 'Budgets' },
      { href: '/app/people', icon: Users, label: 'People' },
      { href: '/app/financial-review', icon: TrendingUp, label: 'Financial Review' },
      { href: '/app/analytics', icon: BarChart3, label: 'Analytics' },
    ],
  },
  {
    id: 'academic',
    label: 'Academic',
    items: [
      { href: '/app/academic', icon: GraduationCap, label: 'Academic Hub' },
      { href: '/app/assistant', icon: Sparkles, label: 'LifeFlow AI' },
    ],
  },
]

export const BOTTOM_ITEMS: NavItem[] = [
  { href: '/app/updates', icon: Download, label: 'Updates' },
  { href: '/app/settings/desktop-intelligence', icon: Activity, label: 'Desktop Intelligence' },
  { href: '/app/profile', icon: User, label: 'Profile' },
]

export const MOBILE_PRIMARY_NAV: NavItem[] = [
  { href: '/app/dashboard', icon: LayoutDashboard, label: 'Home' },
  { href: '/app/tasks', icon: CheckSquare, label: 'Tasks' },
  { href: '/app/habits', icon: Flame, label: 'Habits' },
  { href: '/app/expenses', icon: Wallet, label: 'Expenses' },
]

export function isNavHrefEnabled(
  href: string,
  enabledFeatures: Set<string> | null,
  desktopIntelligenceEnabled: boolean,
  isDesktopRuntime = false,
): boolean {
  if (href === '/app/updates' && !isDesktopRuntime) {
    return false
  }
  if (href === '/app/settings/desktop-intelligence' && !desktopIntelligenceEnabled) {
    return false
  }
  if (!enabledFeatures) return true
  const feat = getFeatureByHref(href)
  return !feat || enabledFeatures.has(feat.key)
}
