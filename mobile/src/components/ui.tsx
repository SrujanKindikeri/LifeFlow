import React, { useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useAppTheme } from '../providers/AppProviders'
import type { SyncState } from '../types'

export function Screen({
  children,
  scroll = true,
  refreshing = false,
  onRefresh,
  contentStyle,
  edges = ['top', 'left', 'right'],
}: {
  children: React.ReactNode
  scroll?: boolean
  refreshing?: boolean
  onRefresh?: () => void
  contentStyle?: StyleProp<ViewStyle>
  edges?: Array<'top' | 'bottom' | 'left' | 'right'>
}) {
  const { palette } = useAppTheme()

  const inner = scroll ? (
    <ScrollView
      contentContainerStyle={[styles.scrollContent, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.flexOne, contentStyle]}>{children}</View>
  )

  return (
    <SafeAreaView style={[styles.flexOne, { backgroundColor: palette.background }]} edges={edges}>
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {inner}
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

export function GlassCard({
  children,
  style,
}: {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const { palette, isDark } = useAppTheme()
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          shadowOpacity: isDark ? 0.25 : 0.06,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  icon,
  style,
}: {
  title: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  loading?: boolean
  disabled?: boolean
  icon?: keyof typeof Ionicons.glyphMap
  style?: StyleProp<ViewStyle>
}) {
  const { palette } = useAppTheme()
  const bg =
    variant === 'primary'
      ? palette.accent
      : variant === 'danger'
        ? palette.danger
        : variant === 'secondary'
          ? palette.surfaceMuted
          : 'transparent'

  const textColor =
    variant === 'primary' || variant === 'danger'
      ? '#FFFFFF'
      : variant === 'secondary'
        ? palette.text
        : palette.accent

  return (
    <TouchableOpacity
      activeOpacity={0.82}
      disabled={disabled || loading}
      onPress={onPress}
      style={[
        styles.button,
        {
          backgroundColor: bg,
          opacity: disabled ? 0.52 : 1,
          borderColor: variant === 'ghost' ? 'transparent' : palette.border,
          borderWidth: variant === 'secondary' ? 1 : 0,
        },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <View style={styles.buttonInner}>
          {icon ? <Ionicons name={icon} size={18} color={textColor} style={{ marginRight: 7 }} /> : null}
          <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
        </View>
      )}
    </TouchableOpacity>
  )
}

export function InputField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType = 'default',
  autoCapitalize = 'sentences',
  multiline = false,
  error,
  editable = true,
}: {
  label?: string
  value: string
  onChangeText: (text: string) => void
  placeholder?: string
  secureTextEntry?: boolean
  keyboardType?: KeyboardTypeOptions
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters'
  multiline?: boolean
  error?: string | null
  editable?: boolean
}) {
  const { palette } = useAppTheme()
  const [hidden, setHidden] = useState(secureTextEntry)

  return (
    <View style={styles.fieldGroup}>
      {label ? <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{label}</Text> : null}
      <View
        style={[
          styles.inputWrap,
          {
            backgroundColor: palette.surfaceMuted,
            borderColor: error ? palette.danger : palette.border,
            minHeight: multiline ? 96 : 48,
            alignItems: multiline ? 'flex-start' : 'center',
          },
        ]}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={palette.textMuted}
          secureTextEntry={hidden}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          multiline={multiline}
          editable={editable}
          style={[
            styles.input,
            {
              color: palette.text,
              paddingTop: multiline ? 12 : 0,
              textAlignVertical: multiline ? 'top' : 'center',
            },
          ]}
        />
        {secureTextEntry ? (
          <TouchableOpacity onPress={() => setHidden((prev) => !prev)} style={styles.eyeBtn}>
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={palette.textMuted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {error ? <Text style={[styles.fieldError, { color: palette.danger }]}>{error}</Text> : null}
    </View>
  )
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ label: string; value: T }>
  value: T
  onChange: (next: T) => void
}) {
  const { palette } = useAppTheme()
  return (
    <View style={[styles.segmentedWrap, { backgroundColor: palette.surfaceMuted, borderColor: palette.border }]}>
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <TouchableOpacity
            key={opt.value}
            activeOpacity={0.85}
            onPress={() => onChange(opt.value)}
            style={[
              styles.segmentedBtn,
              active ? { backgroundColor: palette.surface, shadowOpacity: 0.08 } : undefined,
            ]}
          >
            <Text
              style={[
                styles.segmentedText,
                { color: active ? palette.text : palette.textMuted, fontWeight: active ? '600' : '500' },
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        )
      })}
    </View>
  )
}

export function Badge({
  label,
  tone = 'neutral',
}: {
  label: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
}) {
  const { palette } = useAppTheme()
  const bg =
    tone === 'accent'
      ? palette.accentSoft
      : tone === 'success'
        ? palette.successSoft
        : tone === 'warning'
          ? palette.warningSoft
          : tone === 'danger'
            ? palette.dangerSoft
            : palette.surfaceMuted
  const fg =
    tone === 'accent'
      ? palette.accent
      : tone === 'success'
        ? palette.success
        : tone === 'warning'
          ? palette.warning
          : tone === 'danger'
            ? palette.danger
            : palette.textSecondary

  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.badgeText, { color: fg }]}>{label}</Text>
    </View>
  )
}

export function SyncBanner({
  syncState,
  onSyncPress,
}: {
  syncState: SyncState
  onSyncPress: () => void
}) {
  const { palette } = useAppTheme()

  if (syncState.isOnline && syncState.phase !== 'syncing' && syncState.pendingCount === 0 && syncState.conflictCount === 0 && !syncState.lastError) {
    return null
  }

  let bg = palette.accentSoft
  let fg = palette.accent
  let icon: keyof typeof Ionicons.glyphMap = 'cloud-done-outline'
  let label = 'All changes synced'

  if (!syncState.isOnline) {
    bg = palette.warningSoft
    fg = palette.warning
    icon = 'cloud-offline-outline'
    label =
      syncState.pendingCount > 0
        ? `Offline — ${syncState.pendingCount} change${syncState.pendingCount > 1 ? 's' : ''} queued`
        : 'Offline mode — showing saved workspace'
  } else if (syncState.phase === 'syncing') {
    bg = palette.accentSoft
    fg = palette.accent
    icon = 'sync-outline'
    label = 'Syncing changes with LifeFlow cloud...'
  } else if (syncState.conflictCount > 0) {
    bg = palette.dangerSoft
    fg = palette.danger
    icon = 'alert-circle-outline'
    label = `${syncState.conflictCount} sync conflict(s) detected — tap to retry`
  } else if (syncState.pendingCount > 0) {
    bg = palette.accentSoft
    fg = palette.accent
    icon = 'cloud-upload-outline'
    label = `${syncState.pendingCount} pending upload(s) — tap to sync`
  } else if (syncState.lastError) {
    bg = palette.dangerSoft
    fg = palette.danger
    icon = 'warning-outline'
    label = syncState.lastError
  }

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onSyncPress}
      style={[styles.syncBanner, { backgroundColor: bg }]}
    >
      <Ionicons name={icon} size={16} color={fg} />
      <Text style={[styles.syncText, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  )
}

export function EmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap
  title: string
  subtitle: string
  actionLabel?: string
  onAction?: () => void
}) {
  const { palette } = useAppTheme()
  return (
    <GlassCard style={styles.emptyCard}>
      <View style={[styles.emptyIconWrap, { backgroundColor: palette.accentSoft }]}>
        <Ionicons name={icon} size={26} color={palette.accent} />
      </View>
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptySubtitle, { color: palette.textMuted }]}>{subtitle}</Text>
      {actionLabel && onAction ? (
        <Button title={actionLabel} onPress={onAction} style={{ marginTop: 14, width: '100%' }} />
      ) : null}
    </GlassCard>
  )
}

const styles = StyleSheet.create({
  flexOne: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 32,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 2,
  },
  button: {
    height: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 18,
  },
  buttonInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
  },
  fieldGroup: {
    marginBottom: 14,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  inputWrap: {
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    paddingHorizontal: 14,
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 11,
  },
  eyeBtn: {
    paddingLeft: 8,
    paddingVertical: 10,
  },
  fieldError: {
    fontSize: 12,
    marginTop: 5,
    fontWeight: '500',
  },
  segmentedWrap: {
    flexDirection: 'row',
    borderRadius: 14,
    borderWidth: 1,
    padding: 3,
  },
  segmentedBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3,
  },
  segmentedText: {
    fontSize: 13.5,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  badgeText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  syncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 12,
    gap: 8,
  },
  syncText: {
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 28,
    paddingHorizontal: 22,
  },
  emptyIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 5,
  },
  emptySubtitle: {
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
  },
})
