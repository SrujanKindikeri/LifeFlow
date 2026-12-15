import type { ExpenseCategory } from '../types'

export interface ThemePalette {
  mode: 'light' | 'dark'
  background: string
  backgroundSecondary: string
  surface: string
  surfaceElevated: string
  surfaceMuted: string
  glassSubtleBg: string
  glassSubtleBorder: string
  glassRegularBg: string
  glassRegularBorder: string
  glassElevatedBg: string
  glassElevatedBorder: string
  glassFloatingBg: string
  glassFloatingBorder: string
  border: string
  text: string
  textSecondary: string
  textMuted: string
  accent: string
  accentSoft: string
  indigo: string
  indigoSoft: string
  success: string
  successSoft: string
  warning: string
  warningSoft: string
  danger: string
  dangerSoft: string
  tabBar: string
}

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const

export const RADIUS = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 22,
  pill: 999,
} as const

export const TYPOGRAPHY = {
  display: { fontSize: 26, fontWeight: '800' as const, letterSpacing: -0.5 },
  h1: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
  h2: { fontSize: 18, fontWeight: '700' as const, letterSpacing: -0.2 },
  h3: { fontSize: 15.5, fontWeight: '600' as const },
  body: { fontSize: 14, fontWeight: '400' as const, lineHeight: 20 },
  caption: { fontSize: 12.5, fontWeight: '500' as const },
  micro: { fontSize: 11, fontWeight: '600' as const },
} as const

export const LIGHT_PALETTE: ThemePalette = {
  mode: 'light',
  background: '#F4F5FA',
  backgroundSecondary: '#ECEEF6',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#ECEFF6',
  glassSubtleBg: 'rgba(255, 255, 255, 0.62)',
  glassSubtleBorder: 'rgba(15, 23, 42, 0.06)',
  glassRegularBg: 'rgba(255, 255, 255, 0.82)',
  glassRegularBorder: 'rgba(15, 23, 42, 0.08)',
  glassElevatedBg: 'rgba(255, 255, 255, 0.92)',
  glassElevatedBorder: 'rgba(15, 23, 42, 0.09)',
  glassFloatingBg: '#FFFFFF',
  glassFloatingBorder: 'rgba(15, 23, 42, 0.10)',
  border: '#E2E6F0',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  accent: '#2563EB',
  accentSoft: '#EBF2FE',
  indigo: '#4F46E5',
  indigoSoft: '#EEF2FF',
  success: '#059669',
  successSoft: '#ECFDF5',
  warning: '#D97706',
  warningSoft: '#FFFBEB',
  danger: '#DC2626',
  dangerSoft: '#FEF2F2',
  tabBar: 'rgba(255, 255, 255, 0.96)',
}

export const DARK_PALETTE: ThemePalette = {
  mode: 'dark',
  background: '#0B0F19',
  backgroundSecondary: '#111827',
  surface: '#131926',
  surfaceElevated: '#1A2233',
  surfaceMuted: '#1E273B',
  glassSubtleBg: 'rgba(19, 25, 38, 0.68)',
  glassSubtleBorder: 'rgba(255, 255, 255, 0.07)',
  glassRegularBg: 'rgba(19, 25, 38, 0.85)',
  glassRegularBorder: 'rgba(255, 255, 255, 0.09)',
  glassElevatedBg: 'rgba(26, 34, 51, 0.94)',
  glassElevatedBorder: 'rgba(255, 255, 255, 0.12)',
  glassFloatingBg: '#1A2233',
  glassFloatingBorder: 'rgba(255, 255, 255, 0.14)',
  border: '#263147',
  text: '#F1F5F9',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  accent: '#3B82F6',
  accentSoft: 'rgba(59, 130, 246, 0.16)',
  indigo: '#818CF8',
  indigoSoft: 'rgba(129, 140, 248, 0.16)',
  success: '#10B981',
  successSoft: 'rgba(16, 185, 129, 0.15)',
  warning: '#F59E0B',
  warningSoft: 'rgba(245, 158, 11, 0.15)',
  danger: '#F87171',
  dangerSoft: 'rgba(248, 113, 113, 0.15)',
  tabBar: 'rgba(19, 25, 38, 0.96)',
}

export const EXPENSE_CATEGORY_META: Array<{
  value: ExpenseCategory
  label: string
  icon: string
  forType: 'expense' | 'income' | 'both'
}> = [
  { value: 'food', label: 'Food', icon: 'restaurant-outline', forType: 'expense' },
  { value: 'transport', label: 'Transport', icon: 'car-outline', forType: 'expense' },
  { value: 'shopping', label: 'Shopping', icon: 'bag-outline', forType: 'expense' },
  { value: 'bills', label: 'Bills', icon: 'receipt-outline', forType: 'expense' },
  { value: 'entertainment', label: 'Entertainment', icon: 'film-outline', forType: 'expense' },
  { value: 'education', label: 'Education', icon: 'school-outline', forType: 'expense' },
  { value: 'health', label: 'Health', icon: 'heart-outline', forType: 'expense' },
  { value: 'subscriptions', label: 'Subscriptions', icon: 'repeat-outline', forType: 'expense' },
  { value: 'salary', label: 'Salary', icon: 'briefcase-outline', forType: 'income' },
  { value: 'freelance', label: 'Freelance', icon: 'laptop-outline', forType: 'income' },
  { value: 'investment', label: 'Investment', icon: 'trending-up-outline', forType: 'income' },
  { value: 'gift', label: 'Gift', icon: 'gift-outline', forType: 'income' },
  { value: 'other', label: 'Other', icon: 'ellipsis-horizontal-circle-outline', forType: 'both' },
]

export function formatMoney(amount: number, currency = 'INR'): string {
  const safe = Number.isFinite(amount) ? amount : 0
  const sym = currency === 'USD' ? '$' : currency === 'EUR' ? '€' : currency === 'GBP' ? '£' : '₹'
  return `${sym}${safe.toLocaleString('en-IN', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`
}
