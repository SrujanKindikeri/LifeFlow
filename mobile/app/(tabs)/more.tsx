import React, { useMemo, useState } from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons'
import {
  Badge,
  GlassCard,
  InputField,
  PageHeader,
  Screen,
  SectionHeader,
} from '../../src/components/ui'
import { router } from '../../src/navigation/navigationRef'
import { useAppTheme, useAuthSync } from '../../src/providers/AppProviders'

interface ModuleItem {
  label: string
  subtitle: string
  icon: IoniconsIconName
  route: string
  params?: Record<string, string>
  featureKey?: string
  color: string
}

const MODULE_GROUPS: Array<{ title: string; items: ModuleItem[] }> = [
  {
    title: 'Core & Intelligence',
    items: [
      { label: 'Document Vault', subtitle: 'PIN-locked encrypted files', icon: 'shield-checkmark-outline', route: '/vault', featureKey: 'vault', color: '#2563EB' },
      { label: 'LifeFlow AI', subtitle: 'Assistant & 10 learning modes', icon: 'sparkles-outline', route: '/assistant', featureKey: 'ai', color: '#4F46E5' },
      { label: 'Daily Intelligence', subtitle: 'Morning & evening briefings', icon: 'sunny-outline', route: '/app/daily-intelligence', color: '#D97706' },
      { label: 'Notifications', subtitle: 'Alerts & delivery history', icon: 'notifications-outline', route: '/notifications', color: '#2563EB' },
      { label: 'Floating Quick Launcher', subtitle: 'Bubble over apps for quick capture', icon: 'apps-outline', route: '/floating-launcher', color: '#0EA5E9' },
    ],
  },
  {
    title: 'Personal Productivity',
    items: [
      { label: 'Habits & Routines', subtitle: 'Streaks, completions & insights', icon: 'flame-outline', route: '/habits', featureKey: 'habits', color: '#EA580C' },
      { label: 'Projects', subtitle: 'Tasks, teams & messages', icon: 'folder-open-outline', route: '/app/projects', featureKey: 'projects', color: '#0284C7' },
      { label: 'Invitations', subtitle: 'Project & workspace invites', icon: 'mail-open-outline', route: '/app/invitations', color: '#7C3AED' },
      { label: 'Drafts', subtitle: 'Saved & pending drafts', icon: 'document-outline', route: '/app/drafts', color: '#64748B' },
      { label: 'Calendar', subtitle: 'Unified schedule & deadlines', icon: 'calendar-outline', route: '/calendar', featureKey: 'calendar', color: '#059669' },
      { label: 'Weekly Planning', subtitle: 'Weekly goals & day plans', icon: 'today-outline', route: '/app/weekly-planning', color: '#2563EB' },
      { label: 'Goals', subtitle: 'Long-term milestones', icon: 'flag-outline', route: '/app/goals', color: '#16A34A' },
      { label: 'Activity', subtitle: 'Timeline & check-ins', icon: 'pulse-outline', route: '/activity', featureKey: 'activity', color: '#0D9488' },
    ],
  },
  {
    title: 'Money & Finance',
    items: [
      { label: 'Subscriptions', subtitle: 'Recurring bills & renewals', icon: 'repeat-outline', route: '/app/subscriptions', color: '#7C3AED' },
      { label: 'Savings Goals', subtitle: 'Targets & contributions', icon: 'wallet-outline', route: '/app/savings', color: '#059669' },
      { label: 'Budgets', subtitle: 'Monthly category limits', icon: 'pie-chart-outline', route: '/app/budgets', color: '#2563EB' },
      { label: 'People & Lending', subtitle: 'Money records & group bills', icon: 'people-outline', route: '/app/people', featureKey: 'money_records', color: '#0284C7' },
      { label: 'Work & Earnings', subtitle: 'Jobs, daily logs & payments', icon: 'cash-outline', route: '/app/work-earnings', color: '#16A34A' },
      { label: 'Financial Review', subtitle: 'Monthly spending breakdown', icon: 'trending-up-outline', route: '/app/financial-review', color: '#4F46E5' },
      { label: 'Analytics', subtitle: 'Trends & insights', icon: 'bar-chart-outline', route: '/app/analytics', featureKey: 'analytics', color: '#D97706' },
    ],
  },
  {
    title: 'Academic Hub',
    items: [
      { label: 'Academic Overview', subtitle: 'Profile, manager, attendance, GPA', icon: 'school-outline', route: '/academic', featureKey: 'academic', color: '#2563EB' },
      { label: 'Academic Verification', subtitle: 'Submit & track documents', icon: 'ribbon-outline', route: '/app/academic/verification', featureKey: 'academic', color: '#059669' },
      { label: 'Campus Jobs', subtitle: 'Placements & internships', icon: 'briefcase-outline', route: '/app/academic/jobs', featureKey: 'academic', color: '#4F46E5' },
      { label: 'Drive Tracking', subtitle: 'Application progress tracker', icon: 'compass-outline', route: '/app/academic/drive-tracking', featureKey: 'academic', color: '#0284C7' },
    ],
  },
  {
    title: 'Account & Security',
    items: [
      { label: 'Profile & Preferences', subtitle: 'Account, theme & notifications', icon: 'person-circle-outline', route: '/profile', color: '#2563EB' },
      { label: 'Security & Sessions', subtitle: '2FA, active devices & sign out all', icon: 'lock-closed-outline', route: '/app/settings/security', color: '#DC2626' },
      { label: 'Legal & Privacy', subtitle: 'Terms, privacy & data policy', icon: 'document-text-outline', route: '/legal', color: '#64748B' },
    ],
  },
]

export default function MoreMenuScreen() {
  const { palette } = useAppTheme()
  const { user, adminUser } = useAuthSync()
  const [query, setQuery] = useState('')

  const enabledSet = useMemo(
    () => (Array.isArray(user?.enabledFeatures) ? new Set(user.enabledFeatures) : null),
    [user?.enabledFeatures],
  )

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    return MODULE_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((item) => {
        if (item.featureKey && enabledSet && !enabledSet.has(item.featureKey)) return false
        if (q && !item.label.toLowerCase().includes(q) && !item.subtitle.toLowerCase().includes(q)) return false
        return true
      }),
    })).filter((g) => g.items.length > 0)
  }, [enabledSet, query])

  return (
    <Screen>
      <PageHeader title="All Features" subtitle="Complete LifeFlow workspace" />

      <TouchableOpacity onPress={() => router.push('/profile')} activeOpacity={0.85}>
        <GlassCard variant="elevated" style={styles.profileCard}>
          <View style={[styles.avatar, { backgroundColor: palette.accentSoft }]}>
            <Text style={[styles.avatarText, { color: palette.accent }]}>
              {(user?.name || adminUser?.name || 'L').slice(0, 2).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.userName, { color: palette.text }]}>{user?.name || adminUser?.name || 'LifeFlow User'}</Text>
            <Text style={[styles.userMeta, { color: palette.textMuted }]}>
              {user?.publicId ? `${user.publicId} · ` : ''}{user?.email || adminUser?.email || ''}
            </Text>
          </View>
          <Badge label="Profile" tone="info" />
        </GlassCard>
      </TouchableOpacity>

      {adminUser ? (
        <TouchableOpacity onPress={() => router.push('/command-center')} activeOpacity={0.85} style={{ marginBottom: 12 }}>
          <GlassCard style={{ borderColor: palette.accent }}>
            <View style={styles.row}>
              <Ionicons name="shield-half-outline" size={20} color={palette.accent} />
              <Text style={[styles.itemLabel, { color: palette.accent, flex: 1, marginLeft: 10 }]}>
                Open Admin Command Center
              </Text>
              <Ionicons name="chevron-forward" size={18} color={palette.accent} />
            </View>
          </GlassCard>
        </TouchableOpacity>
      ) : null}

      <InputField
        value={query}
        onChangeText={setQuery}
        placeholder="Search any LifeFlow feature..."
        autoCapitalize="none"
      />

      {filteredGroups.map((group) => (
        <View key={group.title} style={{ marginBottom: 16 }}>
          <SectionHeader title={group.title} />
          <GlassCard style={{ paddingVertical: 4, paddingHorizontal: 12 }}>
            {group.items.map((item, idx) => (
              <TouchableOpacity
                key={item.label}
                onPress={() => router.push(item.route)}
                style={[
                  styles.menuRow,
                  idx < group.items.length - 1 ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border } : null,
                ]}
              >
                <View style={[styles.iconBox, { backgroundColor: `${item.color}18` }]}>
                  <Ionicons name={item.icon} size={19} color={item.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.itemLabel, { color: palette.text }]}>{item.label}</Text>
                  <Text style={[styles.itemSub, { color: palette.textMuted }]}>{item.subtitle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={17} color={palette.textMuted} />
              </TouchableOpacity>
            ))}
          </GlassCard>
        </View>
      ))}
    </Screen>
  )
}

const styles = StyleSheet.create({
  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  avatar: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800' },
  userName: { fontSize: 16, fontWeight: '700' },
  userMeta: { fontSize: 12.5, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center' },
  menuRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  iconBox: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  itemLabel: { fontSize: 14.5, fontWeight: '700' },
  itemSub: { fontSize: 12, marginTop: 1 },
})
