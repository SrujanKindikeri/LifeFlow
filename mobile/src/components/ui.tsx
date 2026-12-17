import React, { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons'
import { useAppTheme } from '../providers/AppProviders'
import type { SyncState } from '../types'

export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0)
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setHeight(e.endCoordinates?.height ?? 0)
    })
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setHeight(0)
    })
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [])
  return height
}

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
  const keyboardHeight = useKeyboardHeight()

  const inner = scroll ? (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        Platform.OS === 'android' && keyboardHeight > 0 ? { paddingBottom: keyboardHeight + 24 } : undefined,
        contentStyle,
      ]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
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
  variant = 'regular',
}: {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  variant?: 'subtle' | 'regular' | 'elevated' | 'floating'
}) {
  const { palette, isDark } = useAppTheme()
  const bg =
    variant === 'subtle'
      ? palette.glassSubtleBg
      : variant === 'elevated'
        ? palette.glassElevatedBg
        : variant === 'floating'
          ? palette.glassFloatingBg
          : palette.glassRegularBg
  const borderColor =
    variant === 'subtle'
      ? palette.glassSubtleBorder
      : variant === 'elevated'
        ? palette.glassElevatedBorder
        : variant === 'floating'
          ? palette.glassFloatingBorder
          : palette.glassRegularBorder

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: bg,
          borderColor,
          shadowOpacity: isDark ? 0.25 : variant === 'elevated' || variant === 'floating' ? 0.09 : 0.05,
          elevation: Platform.OS === 'android' ? (variant === 'elevated' || variant === 'floating' ? 2 : 0) : 2,
        },
        style,
      ]}
    >
      {children}
    </View>
  )
}

export function PageHeader({
  title,
  subtitle,
  onBack,
  right,
}: {
  title: string
  subtitle?: string
  onBack?: () => void
  right?: React.ReactNode
}) {
  const { palette } = useAppTheme()
  return (
    <View style={styles.pageHeader}>
      <View style={styles.pageHeaderLeft}>
        {onBack ? (
          <TouchableOpacity
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={[styles.backBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Ionicons name="chevron-back" size={20} color={palette.text} />
          </TouchableOpacity>
        ) : null}
        <View style={{ flex: 1 }}>
          <Text style={[styles.pageTitle, { color: palette.text }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.pageSubtitle, { color: palette.textMuted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
      {right ? <View style={styles.pageHeaderRight}>{right}</View> : null}
    </View>
  )
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string
  onRetry?: () => void
}) {
  const { palette } = useAppTheme()
  return (
    <View style={[styles.errorBanner, { backgroundColor: palette.dangerSoft, borderColor: palette.danger }]}>
      <Ionicons name="alert-circle-outline" size={18} color={palette.danger} />
      <Text style={[styles.errorBannerText, { color: palette.danger }]}>{message}</Text>
      {onRetry ? (
        <TouchableOpacity onPress={onRetry} style={[styles.retryChip, { backgroundColor: palette.surface }]}>
          <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '700' }}>Retry</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

export function SkeletonCard({ lines = 3 }: { lines?: number }) {
  const { palette } = useAppTheme()
  return (
    <GlassCard variant="subtle" style={{ marginBottom: 12 }}>
      <View style={[styles.skelLine, { width: '55%', height: 14, backgroundColor: palette.surfaceMuted }]} />
      {Array.from({ length: Math.max(1, lines - 1) }).map((_, i) => (
        <View
          key={i}
          style={[
            styles.skelLine,
            {
              width: i % 2 === 0 ? '85%' : '70%',
              height: 11,
              marginTop: 8,
              backgroundColor: palette.surfaceMuted,
            },
          ]}
        />
      ))}
    </GlassCard>
  )
}

export function BottomSheetModal({
  visible,
  onClose,
  title,
  children,
}: {
  visible: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
}) {
  const { palette } = useAppTheme()
  const insets = useSafeAreaInsets()
  const keyboardHeight = useKeyboardHeight()
  const windowHeight = Dimensions.get('window').height
  const availableMaxHeight = Math.max(240, windowHeight - keyboardHeight - insets.top - 24)

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        style={[
          styles.sheetBackdrop,
          Platform.OS === 'android' && keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : undefined,
        ]}
        onPress={onClose}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ width: '100%' }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.sheetContainer,
              {
                backgroundColor: palette.glassFloatingBg,
                borderColor: palette.glassFloatingBorder,
                maxHeight: availableMaxHeight,
                paddingBottom: Math.max(20, insets.bottom + 12),
              },
            ]}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: palette.text }]}>{title}</Text>
              <TouchableOpacity onPress={onClose} style={styles.sheetCloseBtn}>
                <Ionicons name="close" size={20} color={palette.textMuted} />
              </TouchableOpacity>
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 12 }}
              style={{ maxHeight: availableMaxHeight - 72 }}
            >
              {children}
            </ScrollView>
          </Pressable>
        </KeyboardAvoidingView>
      </Pressable>
    </Modal>
  )
}

export function KeyboardAwareModal({
  visible,
  onClose,
  animationType = 'slide',
  centered = false,
  children,
}: {
  visible: boolean
  onClose: () => void
  animationType?: 'slide' | 'fade' | 'none'
  centered?: boolean
  children: React.ReactNode
}) {
  const keyboardHeight = useKeyboardHeight()
  const insets = useSafeAreaInsets()
  const windowHeight = Dimensions.get('window').height
  const availableMaxHeight = Math.max(240, windowHeight - keyboardHeight - insets.top - 24)

  return (
    <Modal visible={visible} transparent animationType={animationType} onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={[
          centered ? styles.modalBackdropCenter : styles.sheetBackdrop,
          Platform.OS === 'android' && keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : undefined,
        ]}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={centered ? { width: '100%', alignItems: 'center' } : { width: '100%' }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[{ maxHeight: availableMaxHeight, width: '100%' }, centered ? { alignItems: 'center' } : undefined]}
          >
            {children}
          </Pressable>
        </KeyboardAvoidingView>
      </Pressable>
    </Modal>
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
  icon?: IoniconsIconName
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
  tone?: 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger'
}) {
  const { palette } = useAppTheme()
  const isAccent = tone === 'accent' || tone === 'info'
  const bg =
    isAccent
      ? palette.accentSoft
      : tone === 'success'
        ? palette.successSoft
        : tone === 'warning'
          ? palette.warningSoft
          : tone === 'danger'
            ? palette.dangerSoft
            : palette.surfaceMuted
  const fg =
    isAccent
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
  onSyncPress?: () => void
}) {
  const { palette } = useAppTheme()

  if (syncState.isOnline && syncState.phase !== 'syncing' && syncState.pendingCount === 0 && syncState.conflictCount === 0 && !syncState.lastError) {
    return null
  }

  let bg = palette.accentSoft
  let fg = palette.accent
  let icon: IoniconsIconName = 'cloud-done-outline'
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

export const SyncStatusPill = SyncBanner

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string
  actionLabel?: string
  onAction?: () => void
}) {
  const { palette } = useAppTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
      <Text style={{ color: palette.text, fontSize: 15.5, fontWeight: '700' }}>{title}</Text>
      {actionLabel && onAction ? (
        <TouchableOpacity onPress={onAction}>
          <Text style={{ color: palette.accent, fontSize: 13, fontWeight: '600' }}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

export function EmptyState({
  icon,
  title,
  subtitle,
  actionLabel,
  onAction,
  action,
}: {
  icon: IoniconsIconName
  title: string
  subtitle: string
  actionLabel?: string
  onAction?: () => void
  action?: React.ReactNode
}) {
  const { palette } = useAppTheme()
  return (
    <GlassCard style={styles.emptyCard}>
      <View style={[styles.emptyIconWrap, { backgroundColor: palette.accentSoft }]}>
        <Ionicons name={icon} size={26} color={palette.accent} />
      </View>
      <Text style={[styles.emptyTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[styles.emptySubtitle, { color: palette.textMuted }]}>{subtitle}</Text>
      {action ? <View style={{ marginTop: 14, width: '100%' }}>{action}</View> : null}
      {!action && actionLabel && onAction ? (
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
    overflow: 'hidden',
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
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 10,
  },
  pageHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  pageHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  pageSubtitle: {
    fontSize: 12.5,
    marginTop: 2,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  retryChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  skelLine: {
    borderRadius: 6,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  modalBackdropCenter: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  sheetContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 10,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 17.5,
    fontWeight: '700',
  },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
