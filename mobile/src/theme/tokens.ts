import type { ExpenseCategory } from '../types'

export interface ThemePalette {
  mode: 'light' | 'dark'
  background: string
  surface: string
  surfaceElevated: string
  surfaceMuted: string
  border: string
  text: string
  textSecondary: string
  textMuted: string
  accent: string
  accentSoft: string
  success: string
  successSoft: string
  warning: string
  warningSoft: string
  danger: string
  dangerSoft: string
  tabBar: string
}

export const LIGHT_PALETTE: ThemePalette = {
  mode: 'light',
  background: '#F4F5FA',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#ECEFF6',
  border: '#E2E6F0',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  accent: '#2563EB',
  accentSoft: '#EBF2FE',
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
  surface: '#131926',
  surfaceElevated: '#1A2233',
  surfaceMuted: '#1E273B',
  border: '#263147',
  text: '#F1F5F9',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  accent: '#3B82F6',
  accentSoft: 'rgba(59, 130, 246, 0.16)',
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
