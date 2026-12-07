import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import Ionicons from '@react-native-vector-icons/ionicons'
import { aiAssistantApi, vaultApi } from '../api/domain'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import { Badge } from './ui'
import { useAppTheme, useAuthSync, useToast } from '../providers/AppProviders'
import type {
  AiChatMessageItem,
  AiPendingActionItem,
  AiProviderStatus,
  AssistantPeriod,
  PersonalAiContext,
} from '../types'

const SUGGESTED_QUESTIONS = [
  'Summarize my spending this month',
  'Which budget categories are closest to their limit?',
  'What overdue tasks or active habits need attention?',
  'Summarize my recent notes and accessible vault documents',
]

export function FloatingAssistant() {
  const insets = useSafeAreaInsets()
  const { palette, isDark } = useAppTheme()
  const { status, user, userId, biometricLocked, assistantOpen, setAssistantOpen } = useAuthSync()
  const { showToast } = useToast()

  const [keyboardVisible, setKeyboardVisible] = useState(false)
  const [period, setPeriod] = useState<AssistantPeriod>('monthly')
  const [context, setContext] = useState<PersonalAiContext | null>(null)
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [messages, setMessages] = useState<AiChatMessageItem[]>([])
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [pendingAction, setPendingAction] = useState<AiPendingActionItem | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [vaultDocs, setVaultDocs] = useState<Array<{ _id: string; title: string; extension?: string }>>([])
  const [vaultPermissions, setVaultPermissions] = useState<Array<{ _id: string; documentIds: string[]; scope: string }>>([])
  const [vaultPickerOpen, setVaultPickerOpen] = useState(false)
  const [vaultBusy, setVaultBusy] = useState(false)

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const activeOwnerRef = useRef<string | null>(null)

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true))
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false))
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [])

  // Isolate client memory strictly per authenticated userId
  useEffect(() => {
    if (activeOwnerRef.current !== userId) {
      activeOwnerRef.current = userId
      setContext(null)
      setMessages([])
      setErrorMsg(null)
      setInputValue('')
      setPendingAction(null)
      setVaultDocs([])
      setVaultPermissions([])
      setVaultPickerOpen(false)
    }
  }, [userId])

  const loadVaultPermissions = useCallback(async () => {
    try {
      const vp = await vaultApi.listAiPermissions()
      setVaultDocs(vp.vaultDocuments ?? [])
      setVaultPermissions(vp.activePermissions ?? [])
    } catch {
      // Keep default denied state if offline
    }
  }, [])

  const loadConversation = useCallback(
    async (targetPeriod: AssistantPeriod) => {
      if (!userId || status !== 'authenticated') return
      setLoading(true)
      setErrorMsg(null)
      try {
        const [res] = await Promise.all([
          aiAssistantApi.getContext(targetPeriod),
          loadVaultPermissions(),
        ])
        if (activeOwnerRef.current !== userId) return
        setContext(res.context)
        setProviderStatus(res.providerStatus)
        if (Array.isArray(res.messages)) {
          setMessages(res.messages)
        }
        setPendingAction(res.pendingActions?.[0] ?? null)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to reach LifeFlow AI.')
      } finally {
        setLoading(false)
      }
    },
    [status, userId, loadVaultPermissions],
  )

  useEffect(() => {
    if (assistantOpen && status === 'authenticated') {
      void loadConversation(period)
    }
  }, [assistantOpen, status, period, loadConversation])

  useEffect(() => {
    if (assistantOpen && messages.length > 0) {
      const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120)
      return () => clearTimeout(t)
    }
    return undefined
  }, [assistantOpen, messages.length, sending])

  if (status !== 'authenticated' || biometricLocked) {
    return null
  }

  const sendMessage = async (opts: {
    question?: string
    summaryOnly?: boolean
    targetPeriod?: AssistantPeriod
  }) => {
    const targetPeriod = opts.targetPeriod ?? period
    const text = opts.summaryOnly
      ? `Generate my ${targetPeriod} LifeFlow summary`
      : (opts.question ?? inputValue).trim()
    if (!text || sending) return

    setSending(true)
    setErrorMsg(null)
    if (!opts.summaryOnly && !opts.question) {
      setInputValue('')
    }

    try {
      const res = await aiAssistantApi.ask({
        question: text,
        period: targetPeriod,
        summaryOnly: opts.summaryOnly === true,
      })
      if (activeOwnerRef.current !== userId) return
      setContext(res.context)
      setProviderStatus(res.providerStatus)
      if (Array.isArray(res.messages)) {
        setMessages(res.messages)
      }
      setPendingAction(res.pendingAction ?? null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Assistant request blocked or failed.'
      setErrorMsg(msg)
    } finally {
      setSending(false)
    }
  }

  const handleConfirmPending = async (decision: 'confirm' | 'cancel') => {
    if (!pendingAction || confirmBusy) return
    setConfirmBusy(true)
    setErrorMsg(null)
    try {
      const res = await aiAssistantApi.confirmPendingAction({
        confirmPendingActionId: pendingAction.id,
        decision,
        period,
      })
      if (Array.isArray(res.messages)) {
        setMessages(res.messages)
      }
      setPendingAction(null)
      showToast(decision === 'confirm' ? 'Action executed' : 'Action cancelled', 'info')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to confirm action.')
    } finally {
      setConfirmBusy(false)
    }
  }

  const handleGrantVaultDoc = async (docId: string) => {
    if (vaultBusy) return
    setVaultBusy(true)
    try {
      await vaultApi.grantAiPermission({ documentIds: [docId], scope: 'conversation' })
      await loadVaultPermissions()
      setVaultPickerOpen(false)
      showToast('Vault document shared with AI for this session', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to grant Vault access', 'danger')
    } finally {
      setVaultBusy(false)
    }
  }

  const handleRevokeVaultAccess = async () => {
    if (vaultBusy) return
    setVaultBusy(true)
    try {
      await vaultApi.revokeAiPermission()
      await loadVaultPermissions()
      showToast('Vault AI access revoked', 'info')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to revoke Vault access', 'danger')
    } finally {
      setVaultBusy(false)
    }
  }

  const handleSummaryShortcut = async (targetPeriod: AssistantPeriod) => {
    setPeriod(targetPeriod)
    await sendMessage({ summaryOnly: true, targetPeriod })
  }

  const handleClear = async () => {
    try {
      await aiAssistantApi.clearHistory()
      setMessages([])
      setErrorMsg(null)
      showToast('Conversation cleared', 'info')
    } catch {
      showToast('Unable to clear conversation right now', 'warning')
    }
  }

  const firstName =
    context?.userFirstName ||
    user?.name?.trim().split(/\s+/)[0] ||
    'there'

  return (
    <View pointerEvents="box-none" collapsable={false} style={styles.fabOverlay}>
      {!assistantOpen && !keyboardVisible ? (
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={() => setAssistantOpen(true)}
          accessibilityLabel="Open LifeFlow AI Assistant"
          style={[
            styles.fab,
            {
              bottom: 68 + Math.max(insets.bottom, 8),
              right: 16,
              backgroundColor: palette.surface,
              borderColor: palette.border,
              shadowOpacity: isDark ? 0.38 : 0.2,
            },
          ]}
        >
          <View style={[styles.fabIconWrap, { backgroundColor: palette.accent }]}>
            <Ionicons name="sparkles" size={18} color="#FFFFFF" />
          </View>
        </TouchableOpacity>
      ) : null}

      <Modal
        visible={assistantOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setAssistantOpen(false)}
      >
        <SafeAreaView style={[styles.sheetRoot, { backgroundColor: palette.background }]} edges={['top', 'bottom', 'left', 'right']}>
          <KeyboardAvoidingView
            style={styles.sheetRoot}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            {/* Header */}
            <View style={[styles.header, { borderBottomColor: palette.border, backgroundColor: palette.surface }]}>
              <View style={[styles.headerBadgeIcon, { backgroundColor: palette.accentSoft }]}>
                <Ionicons name="sparkles" size={18} color={palette.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.headerTitleRow}>
                  <Text style={[styles.headerTitle, { color: palette.text }]}>LifeFlow AI</Text>
                  <Badge label="Central Agent" tone="accent" />
                </View>
                <Text style={[styles.headerSub, { color: palette.textMuted }]}>
                  Personal AI Agent · All Modules
                </Text>
              </View>
              {messages.length > 0 ? (
                <TouchableOpacity
                  onPress={() => void handleClear()}
                  style={styles.iconBtn}
                  accessibilityLabel="Clear conversation"
                >
                  <Ionicons name="trash-outline" size={19} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={() => setAssistantOpen(false)}
                style={styles.iconBtn}
                accessibilityLabel="Close LifeFlow AI"
              >
                <Ionicons name="close" size={22} color={palette.text} />
              </TouchableOpacity>
            </View>

            {/* Greeting + Summary Shortcuts */}
            <View style={[styles.topSection, { borderBottomColor: palette.border }]}>
              <Text style={[styles.greetingText, { color: palette.textSecondary }]}>
                Hi <Text style={{ color: palette.text, fontWeight: '700' }}>{firstName}</Text> — ask questions or perform actions across expenses, tasks, habits, academic, calendar, and placements.
              </Text>

              <View style={styles.shortcutRow}>
                {(['daily', 'weekly', 'monthly'] as const).map((p) => {
                  const active = period === p
                  return (
                    <TouchableOpacity
                      key={p}
                      disabled={sending}
                      onPress={() => void handleSummaryShortcut(p)}
                      style={[
                        styles.shortcutBtn,
                        {
                          backgroundColor: active ? palette.accentSoft : palette.surface,
                          borderColor: active ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          color: active ? palette.accent : palette.textSecondary,
                          fontSize: 12,
                          fontWeight: '700',
                          textTransform: 'capitalize',
                        }}
                      >
                        {p} Summary
                      </Text>
                    </TouchableOpacity>
                  )
                })}
              </View>

              {/* Document Vault Privacy Boundary */}
              <View style={[styles.vaultBar, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Ionicons
                  name={vaultPermissions.length > 0 ? 'lock-open-outline' : 'lock-closed-outline'}
                  size={14}
                  color={vaultPermissions.length > 0 ? palette.accent : palette.textMuted}
                />
                <Text style={{ flex: 1, fontSize: 11.5, color: palette.textSecondary }}>
                  {vaultPermissions.length > 0
                    ? `Vault AI Access: ${vaultPermissions.reduce((acc, p) => acc + p.documentIds.length, 0)} doc(s) shared`
                    : 'Document Vault: Private (AI Denied)'}
                </Text>
                {vaultPermissions.length > 0 ? (
                  <TouchableOpacity
                    disabled={vaultBusy}
                    onPress={() => void handleRevokeVaultAccess()}
                    style={[styles.vaultBtn, { borderColor: palette.danger }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: palette.danger }}>Revoke</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    disabled={vaultBusy || vaultDocs.length === 0}
                    onPress={() => setVaultPickerOpen((v) => !v)}
                    style={[styles.vaultBtn, { borderColor: palette.accent, opacity: vaultDocs.length === 0 ? 0.5 : 1 }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: palette.accent }}>
                      {vaultPickerOpen ? 'Close' : 'Grant Access'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {vaultPickerOpen && vaultDocs.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {vaultDocs.map((doc) => (
                    <TouchableOpacity
                      key={doc._id}
                      disabled={vaultBusy}
                      onPress={() => void handleGrantVaultDoc(doc._id)}
                      style={[styles.quickChip, { backgroundColor: palette.accentSoft, borderColor: palette.accent }]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '600', color: palette.accent }}>
                        + {doc.title}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}

              {providerStatus && !providerStatus.configured ? (
                <View style={[styles.noticePill, { backgroundColor: palette.warningSoft }]}>
                  <Ionicons name="information-circle-outline" size={15} color={palette.warning} />
                  <Text style={{ color: palette.warning, fontSize: 11.5, flex: 1 }}>
                    Summary shortcuts are live. Configure NVIDIA_API_KEY on server for open Q&A.
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Conversation Stream */}
            <ScrollView
              ref={scrollRef}
              style={{ flex: 1 }}
              contentContainerStyle={styles.chatContent}
              keyboardShouldPersistTaps="handled"
            >
              {loading && messages.length === 0 ? (
                <View style={styles.centerBox}>
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text style={{ color: palette.textMuted, fontSize: 12.5, marginTop: 8 }}>
                    Loading your LifeFlow context...
                  </Text>
                </View>
              ) : messages.length === 0 ? (
                <View style={styles.emptyWrap}>
                  <View style={[styles.emptyCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                    <Ionicons name="sparkles-outline" size={24} color={palette.accent} />
                    <Text style={[styles.emptyTitle, { color: palette.text }]}>
                      Ask about your LifeFlow data
                    </Text>
                    <Text style={[styles.emptySub, { color: palette.textMuted }]}>
                      Tap a summary shortcut above or pick a prompt below.
                    </Text>
                  </View>

                  {SUGGESTED_QUESTIONS.map((q) => (
                    <TouchableOpacity
                      key={q}
                      disabled={sending}
                      onPress={() => void sendMessage({ question: q })}
                      style={[styles.promptCard, { backgroundColor: palette.surface, borderColor: palette.border }]}
                    >
                      <Text style={{ color: palette.textSecondary, fontSize: 13 }}>{q}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user'
                  return (
                    <View
                      key={msg._id}
                      style={[
                        styles.bubbleWrap,
                        isUser ? styles.bubbleRight : styles.bubbleLeft,
                      ]}
                    >
                      <View
                        style={[
                          styles.bubble,
                          {
                            backgroundColor: isUser ? palette.accent : palette.surface,
                            borderColor: isUser ? palette.accent : palette.border,
                            borderWidth: isUser ? 0 : 1,
                          },
                        ]}
                      >
                        {!isUser && msg.mode ? (
                          <Text style={{ color: palette.accent, fontSize: 10.5, fontWeight: '700', marginBottom: 3 }}>
                            {msg.mode === 'summary'
                              ? `${msg.period.toUpperCase()} SUMMARY`
                              : msg.mode === 'ai_provider'
                                ? 'LIFEFLOW AI'
                                : msg.mode === 'scoped_refusal'
                                  ? 'SCOPE NOTICE'
                                  : 'NOTICE'}
                          </Text>
                        ) : null}
                        {isUser ? (
                          <Text style={{ color: '#FFFFFF', fontSize: 13.5, lineHeight: 19 }}>
                            {msg.content}
                          </Text>
                        ) : (
                          <AiMarkdownMessage content={msg.content} compact />
                        )}
                      </View>
                    </View>
                  )
                })
              )}

              {pendingAction ? (
                <View style={[styles.pendingCard, { backgroundColor: palette.warningSoft, borderColor: palette.warning }]}>
                  <Text style={{ color: palette.text, fontSize: 13, fontWeight: '700' }}>
                    Confirmation Required
                  </Text>
                  <Text style={{ color: palette.textSecondary, fontSize: 12.5, marginTop: 3 }}>
                    {pendingAction.summary}
                  </Text>
                  {pendingAction.affectedPreview ? (
                    <Text style={{ color: palette.textMuted, fontSize: 11.5, marginTop: 3 }}>
                      {pendingAction.affectedPreview}
                    </Text>
                  ) : null}
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                    <TouchableOpacity
                      disabled={confirmBusy}
                      onPress={() => void handleConfirmPending('confirm')}
                      style={[styles.confirmBtn, { backgroundColor: palette.accent }]}
                    >
                      <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '700' }}>
                        {confirmBusy ? 'Working...' : 'Confirm & Execute'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={confirmBusy}
                      onPress={() => void handleConfirmPending('cancel')}
                      style={[styles.confirmBtn, { backgroundColor: palette.surface, borderWidth: 1, borderColor: palette.border }]}
                    >
                      <Text style={{ color: palette.textSecondary, fontSize: 12, fontWeight: '700' }}>
                        Cancel
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : null}

              {sending ? (
                <View style={[styles.bubbleWrap, styles.bubbleLeft]}>
                  <View style={[styles.bubble, { backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 }]}>
                    <Text style={{ color: palette.textMuted, fontSize: 12.5 }}>Analyzing your LifeFlow records...</Text>
                  </View>
                </View>
              ) : null}

              {errorMsg ? (
                <View style={[styles.errorCard, { backgroundColor: palette.dangerSoft }]}>
                  <Text style={{ color: palette.danger, fontSize: 12.5 }}>{errorMsg}</Text>
                </View>
              ) : null}
            </ScrollView>

            {/* Quick Prompt Strip */}
            {messages.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[styles.quickStrip, { borderTopColor: palette.border }]}
                contentContainerStyle={{ paddingHorizontal: 14, gap: 8, alignItems: 'center' }}
              >
                {SUGGESTED_QUESTIONS.map((q) => (
                  <TouchableOpacity
                    key={q}
                    disabled={sending}
                    onPress={() => void sendMessage({ question: q })}
                    style={[styles.quickChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
                  >
                    <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {/* Message Input */}
            <View style={[styles.composer, { borderTopColor: palette.border, backgroundColor: palette.surface }]}>
              <TextInput
                value={inputValue}
                onChangeText={setInputValue}
                placeholder="Ask about your finances, tasks, or docs..."
                placeholderTextColor={palette.textMuted}
                multiline
                style={[
                  styles.input,
                  { backgroundColor: palette.surfaceMuted, color: palette.text, borderColor: palette.border },
                ]}
              />
              <TouchableOpacity
                disabled={sending || !inputValue.trim()}
                onPress={() => void sendMessage({})}
                accessibilityLabel="Send message"
                style={[
                  styles.sendBtn,
                  { backgroundColor: palette.accent, opacity: sending || !inputValue.trim() ? 0.45 : 1 },
                ]}
              >
                <Ionicons name="send" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  fabOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 24,
  },
  fab: {
    position: 'absolute',
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 24,
    zIndex: 9999,
  },
  fabIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetRoot: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerBadgeIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitle: { fontSize: 16.5, fontWeight: '700' },
  headerSub: { fontSize: 11.5 },
  iconBtn: { padding: 6 },
  topSection: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, gap: 8 },
  greetingText: { fontSize: 12.5, lineHeight: 18 },
  shortcutRow: { flexDirection: 'row', gap: 8 },
  shortcutBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  noticePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  chatContent: { padding: 14, gap: 10 },
  centerBox: { paddingVertical: 32, alignItems: 'center' },
  emptyWrap: { gap: 8, paddingTop: 10 },
  emptyCard: { padding: 16, borderRadius: 16, borderWidth: 1, alignItems: 'center', gap: 5 },
  emptyTitle: { fontSize: 14.5, fontWeight: '700' },
  emptySub: { fontSize: 12, textAlign: 'center' },
  promptCard: { paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1 },
  bubbleWrap: { flexDirection: 'row' },
  bubbleRight: { justifyContent: 'flex-end' },
  bubbleLeft: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '86%', borderRadius: 16, paddingHorizontal: 13, paddingVertical: 9 },
  errorCard: { padding: 10, borderRadius: 10 },
  vaultBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  vaultBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  pendingCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  confirmBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 9,
  },
  quickStrip: { maxHeight: 44, borderTopWidth: 1 },
  quickChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
