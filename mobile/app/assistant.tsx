import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { useFocusEffect } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { useAppRouter } from '../src/navigation/navigationRef'
import { ApiHttpError } from '../src/api/client'
import { aiAssistantApi } from '../src/api/domain'
import { AiMarkdownMessage } from '../src/components/AiMarkdownMessage'
import { Button } from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'
import { secureStorage } from '../src/security/secureStorage'
import type {
  AiChatMessageItem,
  AiConversationSummary,
  AiPendingActionItem,
  AiProviderStatus,
  AssistantPeriod,
  VaultPermissionRequestItem,
} from '../src/types'

const EXAMPLE_PROMPTS = [
  'Help me understand a difficult academic topic.',
  'Summarize my upcoming assignments and deadlines.',
  'Analyze my tasks and habits.',
  'Help me organize my study schedule.',
  'Summarize my recent notes.',
]

function groupConversationsByDate(convs: AiConversationSummary[]): Array<{
  label: string
  items: AiConversationSummary[]
}> {
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86_400_000
  const sevenDaysAgo = startOfToday - 7 * 86_400_000

  const today: AiConversationSummary[] = []
  const yesterday: AiConversationSummary[] = []
  const week: AiConversationSummary[] = []
  const older: AiConversationSummary[] = []

  for (const c of convs) {
    const t = new Date(c.createdAt).getTime()
    if (t >= startOfToday) today.push(c)
    else if (t >= startOfYesterday) yesterday.push(c)
    else if (t >= sevenDaysAgo) week.push(c)
    else older.push(c)
  }

  return [
    { label: 'Today', items: today },
    { label: 'Yesterday', items: yesterday },
    { label: 'Previous 7 Days', items: week },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0)
}

export default function AssistantScreen() {
  const router = useAppRouter()
  const insets = useSafeAreaInsets()
  const { palette, isDark } = useAppTheme()
  const { userId } = useAuthSync()
  const { showToast } = useToast()

  const period: AssistantPeriod = 'monthly'
  const [conversations, setConversations] = useState<AiConversationSummary[]>([])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null)
  const [messages, setMessages] = useState<AiChatMessageItem[]>([])
  const [providerStatus, setProviderStatus] = useState<AiProviderStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [inputValue, setInputValue] = useState('')
  const [pendingAction, setPendingAction] = useState<AiPendingActionItem | null>(null)
  const [vaultPermission, setVaultPermission] = useState<VaultPermissionRequestItem | null>(null)
  const [lastVaultQ, setLastVaultQ] = useState('')

  const [historyOpen, setHistoryOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [renamingConvId, setRenamingConvId] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const activeOwnerRef = useRef<string | null>(null)
  const activeConvIdRef = useRef<string | null>(null)
  const explicitNewChatRef = useRef(false)
  const [lastFailedSend, setLastFailedSend] = useState<{ question: string; regenerate: boolean } | null>(null)

  useEffect(() => {
    if (activeOwnerRef.current !== userId) {
      activeOwnerRef.current = userId
      activeConvIdRef.current = null
      explicitNewChatRef.current = false
      setConversations([])
      setActiveConversationId(null)
      setMessages([])
      setErrorMsg(null)
      setLastFailedSend(null)
      setInputValue('')
      setPendingAction(null)
      setVaultPermission(null)
    }
  }, [userId])

  const setActiveConvAndPersist = useCallback(
    (nextId: string | null) => {
      activeConvIdRef.current = nextId
      setActiveConversationId(nextId)
      if (userId) {
        void secureStorage.setActiveAiConversationId(userId, nextId)
      }
    },
    [userId],
  )

  const loadConversation = useCallback(
    async (opts?: { conversationId?: string | null; newChat?: boolean }) => {
      setLoading(true)
      setErrorMsg(null)
      try {
        const res = await aiAssistantApi.getContext({
          period,
          conversationId: opts?.conversationId ?? undefined,
          newChat: opts?.newChat,
        })
        if (activeOwnerRef.current !== userId) return
        setProviderStatus(res.providerStatus)
        if (Array.isArray(res.conversations)) {
          setConversations(res.conversations)
        }
        const resolvedId = opts?.newChat ? null : (res.activeConversationId ?? null)
        setActiveConvAndPersist(resolvedId)
        setMessages(Array.isArray(res.messages) ? res.messages : [])
        setPendingAction(res.pendingActions?.[0] ?? null)
      } catch (err) {
        if (opts?.conversationId && err instanceof ApiHttpError && err.status === 404) {
          setActiveConvAndPersist(null)
          try {
            const fallback = await aiAssistantApi.getContext({ period })
            if (activeOwnerRef.current !== userId) return
            setProviderStatus(fallback.providerStatus)
            if (Array.isArray(fallback.conversations)) setConversations(fallback.conversations)
            setActiveConvAndPersist(fallback.activeConversationId ?? null)
            setMessages(Array.isArray(fallback.messages) ? fallback.messages : [])
            setPendingAction(fallback.pendingActions?.[0] ?? null)
            return
          } catch {
            // fall through to error display
          }
        }
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load LifeFlow AI.')
      } finally {
        setLoading(false)
      }
    },
    [period, userId, setActiveConvAndPersist],
  )

  useFocusEffect(
    useCallback(() => {
      let cancelled = false
      const syncOnFocus = async () => {
        if (explicitNewChatRef.current) {
          setLoading(false)
          return
        }
        let targetId = activeConvIdRef.current
        if (!targetId && userId) {
          targetId = await secureStorage.getActiveAiConversationId(userId)
        }
        if (cancelled) return
        await loadConversation(targetId ? { conversationId: targetId } : undefined)
      }
      void syncOnFocus()
      return () => {
        cancelled = true
      }
    }, [loadConversation, userId]),
  )

  useEffect(() => {
    if (messages.length > 0) {
      const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100)
      return () => clearTimeout(t)
    }
    return undefined
  }, [messages.length, sending])

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return conversations
    return conversations.filter((c) => c.title.toLowerCase().includes(q))
  }, [conversations, searchQuery])

  const groupedConversations = useMemo(
    () => groupConversationsByDate(filteredConversations),
    [filteredConversations],
  )

  const handleNewChat = async () => {
    setHistoryOpen(false)
    explicitNewChatRef.current = true
    setActiveConvAndPersist(null)
    setMessages([])
    setPendingAction(null)
    setVaultPermission(null)
    setErrorMsg(null)
    setLastFailedSend(null)
    await loadConversation({ newChat: true })
  }

  const handleSelectConversation = async (convId: string) => {
    setHistoryOpen(false)
    explicitNewChatRef.current = false
    setLastFailedSend(null)
    setActiveConvAndPersist(convId)
    await loadConversation({ conversationId: convId })
  }

  const handleSend = async (promptText?: string, opts?: { regenerate?: boolean }) => {
    const q = (promptText ?? inputValue).trim()
    if (!q || sending) return

    if (!promptText && !opts?.regenerate) {
      setInputValue('')
    }
    setSending(true)
    setErrorMsg(null)
    setLastFailedSend(null)
    setLastVaultQ(q)

    try {
      const res = await aiAssistantApi.ask({
        question: q,
        period,
        conversationId: activeConvIdRef.current ?? activeConversationId,
        regenerate: opts?.regenerate === true,
      })
      if (activeOwnerRef.current !== userId) return
      explicitNewChatRef.current = false
      setProviderStatus(res.providerStatus)
      if (Array.isArray(res.conversations)) {
        setConversations(res.conversations)
      }
      const nextConvId = res.activeConversationId ?? res.conversationId ?? activeConvIdRef.current
      if (nextConvId) {
        setActiveConvAndPersist(nextConvId)
      }
      if (Array.isArray(res.messages)) {
        setMessages(res.messages)
      }
      setPendingAction(res.pendingAction ?? null)
      setVaultPermission(res.vaultPermissionRequest ?? null)
    } catch (err) {
      if (!promptText && !opts?.regenerate) {
        setInputValue(q)
      }
      setLastFailedSend({ question: q, regenerate: opts?.regenerate === true })
      setErrorMsg(err instanceof Error ? err.message : 'Assistant request failed.')
    } finally {
      setSending(false)
    }
  }

  const handleRegenerate = () => {
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')
    if (!lastUserMsg) return
    void handleSend(lastUserMsg.content, { regenerate: true })
  }

  const handleCopyMessage = async (content: string) => {
    try {
      await Share.share({ message: content })
    } catch {
      showToast('Unable to share or copy response', 'warning')
    }
  }

  const handleConfirmPending = async (decision: 'confirm' | 'cancel') => {
    if (!pendingAction || sending) return
    setSending(true)
    setErrorMsg(null)
    try {
      const res = await aiAssistantApi.confirmPendingAction({
        confirmPendingActionId: pendingAction.id,
        decision,
        period,
        conversationId: activeConversationId,
      })
      if (Array.isArray(res.messages)) setMessages(res.messages)
      setPendingAction(res.pendingAction ?? null)
      showToast(decision === 'confirm' ? 'Action executed' : 'Action cancelled', 'info')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action confirmation failed.')
    } finally {
      setSending(false)
    }
  }

  const handleVaultDecision = async (decision: 'allow' | 'deny') => {
    if (!vaultPermission || sending) return
    setSending(true)
    setErrorMsg(null)
    try {
      const res = await aiAssistantApi.respondVaultPermission({
        decision,
        documentIds: vaultPermission.documents.map((d) => d.id),
        operation: vaultPermission.operation,
        purpose: vaultPermission.purpose,
        scope: 'request',
        originalQuestion: decision === 'allow' ? lastVaultQ : undefined,
        period,
        conversationId: activeConversationId,
      })
      if (Array.isArray(res.messages)) setMessages(res.messages)
      setVaultPermission(res.vaultPermissionRequest ?? null)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Vault permission failed.')
    } finally {
      setSending(false)
    }
  }

  const handleRenameSubmit = async (convId: string) => {
    const trimmed = renameText.trim()
    setRenamingConvId(null)
    if (!trimmed) return
    try {
      const res = await aiAssistantApi.renameConversation({
        conversationId: convId,
        title: trimmed,
      })
      if (Array.isArray(res.conversations)) {
        setConversations(res.conversations)
      }
      showToast('Conversation renamed', 'success')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rename failed', 'danger')
    }
  }

  const handleDeleteConversation = (conv: AiConversationSummary) => {
    Alert.alert(
      'Delete conversation?',
      `Delete "${conv.title}"? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await aiAssistantApi.clearHistory(conv._id)
              const nextConvs = Array.isArray(res.conversations) ? res.conversations : []
              setConversations(nextConvs)
              if (activeConvIdRef.current === conv._id) {
                setActiveConvAndPersist(null)
                setMessages([])
              }
              showToast('Conversation deleted', 'info')
            } catch {
              showToast('Failed to delete conversation', 'danger')
            }
          },
        },
      ],
    )
  }

  const workspaceBg = isDark ? palette.background : '#F7F8FC'
  const controlBg = isDark ? palette.surface : '#FFFFFF'
  const borderCol = isDark ? palette.border : '#E9EBF0'
  const accentBlue = '#3478F6'

  const lastAssistantIdx = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === 'assistant') return i
    }
    return -1
  }, [messages])

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: workspaceBg }]} edges={['top', 'bottom']}>
      {/* Minimal Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.iconBtn} accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={24} color={palette.text} />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setHistoryOpen(true)}
          style={styles.iconBtn}
          accessibilityLabel="Open conversation history"
        >
          <Ionicons name="menu-outline" size={22} color={palette.text} />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Ionicons name="sparkles" size={16} color={accentBlue} />
          <Text style={[styles.headerTitle, { color: palette.text }]}>LifeFlow AI</Text>
        </View>
        <TouchableOpacity
          onPress={() => void handleNewChat()}
          style={[styles.newChatPill, { backgroundColor: controlBg, borderColor: borderCol }]}
          accessibilityLabel="New chat"
        >
          <Ionicons name="create-outline" size={17} color={accentBlue} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 12}
      >
        {/* Main Conversation Workspace */}
        <ScrollView
          ref={scrollRef}
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            messages.length === 0 && !loading && styles.emptyScrollContent,
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {providerStatus && !providerStatus.configured ? (
            <View style={[styles.noticeBanner, { backgroundColor: controlBg, borderColor: borderCol }]}>
              <Ionicons name="information-circle-outline" size={16} color={palette.warning} />
              <Text style={[styles.noticeText, { color: palette.textSecondary }]}>
                {providerStatus.configurationMessage}
              </Text>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centerLoader}>
              <ActivityIndicator color={accentBlue} />
              <Text style={[styles.loaderText, { color: palette.textMuted }]}>Loading conversation...</Text>
            </View>
          ) : messages.length === 0 ? (
            <View style={styles.welcomeWrap}>
              <View style={[styles.welcomeIconWrap, { backgroundColor: 'rgba(52, 120, 246, 0.12)' }]}>
                <Ionicons name="sparkles" size={24} color={accentBlue} />
              </View>
              <Text style={[styles.welcomeTitle, { color: palette.text }]}>How can I help you today?</Text>
              <Text style={[styles.welcomeSub, { color: palette.textMuted }]}>
                Ask about your tasks, habits, notes, academic schedule, or finances.
              </Text>

              <View style={styles.promptsWrap}>
                {EXAMPLE_PROMPTS.map((prompt) => (
                  <TouchableOpacity
                    key={prompt}
                    onPress={() => void handleSend(prompt)}
                    style={[styles.promptPill, { backgroundColor: controlBg, borderColor: borderCol }]}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.promptText, { color: palette.textSecondary }]}>{prompt}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : (
            <View style={styles.messagesList}>
              {messages.map((m, idx) => {
                const isUser = m.role === 'user'
                if (isUser) {
                  return (
                    <View key={m._id || idx} style={styles.userRow}>
                      <View style={[styles.userBubble, { backgroundColor: accentBlue }]}>
                        <Text style={styles.userText}>{m.content}</Text>
                      </View>
                    </View>
                  )
                }

                const isLastAssistant = idx === lastAssistantIdx
                return (
                  <View key={m._id || idx} style={styles.assistantRow}>
                    <AiMarkdownMessage content={m.content} />
                    <View style={styles.msgActions}>
                      <TouchableOpacity
                        onPress={() => void handleCopyMessage(m.content)}
                        style={styles.msgActionBtn}
                      >
                        <Ionicons name="copy-outline" size={14} color={palette.textMuted} />
                        <Text style={[styles.msgActionText, { color: palette.textMuted }]}>Share / Copy</Text>
                      </TouchableOpacity>
                      {isLastAssistant ? (
                        <TouchableOpacity
                          onPress={handleRegenerate}
                          disabled={sending}
                          style={styles.msgActionBtn}
                        >
                          <Ionicons name="refresh-outline" size={14} color={palette.textMuted} />
                          <Text style={[styles.msgActionText, { color: palette.textMuted }]}>Regenerate</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  </View>
                )
              })}

              {sending ? (
                <View style={styles.thinkingRow}>
                  <ActivityIndicator size="small" color={accentBlue} />
                  <Text style={[styles.thinkingText, { color: palette.textMuted }]}>Thinking...</Text>
                </View>
              ) : null}
            </View>
          )}

          {pendingAction ? (
            <View style={[styles.inlineActionBox, { backgroundColor: controlBg, borderColor: accentBlue }]}>
              <Text style={[styles.inlineActionTitle, { color: palette.text }]}>
                Confirm: {pendingAction.toolName}
              </Text>
              <Text style={[styles.inlineActionSub, { color: palette.textSecondary }]}>
                {pendingAction.summary}
              </Text>
              <View style={styles.inlineActionBtns}>
                <Button
                  title="Cancel"
                  variant="secondary"
                  onPress={() => void handleConfirmPending('cancel')}
                  style={styles.flex}
                />
                <Button
                  title="Confirm"
                  onPress={() => void handleConfirmPending('confirm')}
                  loading={sending}
                  style={styles.flex}
                />
              </View>
            </View>
          ) : null}

          {vaultPermission ? (
            <View style={[styles.inlineActionBox, { backgroundColor: controlBg, borderColor: palette.warning }]}>
              <Text style={[styles.inlineActionTitle, { color: palette.text }]}>Vault Access Request</Text>
              <Text style={[styles.inlineActionSub, { color: palette.textSecondary }]}>
                {vaultPermission.purpose}
              </Text>
              <View style={styles.inlineActionBtns}>
                <Button
                  title="Deny"
                  variant="secondary"
                  onPress={() => void handleVaultDecision('deny')}
                  style={styles.flex}
                />
                <Button
                  title="Allow Once"
                  onPress={() => void handleVaultDecision('allow')}
                  loading={sending}
                  style={styles.flex}
                />
              </View>
            </View>
          ) : null}

          {errorMsg ? (
            <View style={[styles.errorBanner, { backgroundColor: controlBg, borderColor: palette.danger }]}>
              <Ionicons name="alert-circle-outline" size={16} color={palette.danger} />
              <Text style={[styles.errorText, { color: palette.danger }]}>{errorMsg}</Text>
              {lastFailedSend ? (
                <TouchableOpacity
                  onPress={() =>
                    void handleSend(lastFailedSend.question, {
                      regenerate: lastFailedSend.regenerate,
                    })
                  }
                  disabled={sending}
                >
                  <Text style={{ color: accentBlue, fontSize: 13, fontWeight: '700' }}>Retry</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}
        </ScrollView>

        {/* Bottom-Anchored Multiline Composer (no word/char limits) */}
        <View style={[styles.composerWrap, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <View style={[styles.composerBox, { backgroundColor: controlBg, borderColor: borderCol }]}>
            <TextInput
              value={inputValue}
              onChangeText={setInputValue}
              placeholder="Message LifeFlow AI..."
              placeholderTextColor={palette.textMuted}
              multiline
              style={[styles.composerInput, { color: palette.text }]}
              editable={!sending}
            />
            <TouchableOpacity
              onPress={() => void handleSend()}
              disabled={!inputValue.trim() || sending}
              style={[
                styles.sendBtn,
                {
                  backgroundColor:
                    inputValue.trim() && !sending ? accentBlue : isDark ? palette.surfaceMuted : '#E9EBF0',
                },
              ]}
              accessibilityLabel="Send message"
            >
              {sending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons
                  name="arrow-up"
                  size={18}
                  color={inputValue.trim() ? '#FFFFFF' : palette.textMuted}
                />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Conversation History Modal Drawer */}
      <Modal
        visible={historyOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setHistoryOpen(false)}
      >
        <View style={styles.drawerBackdrop}>
          <SafeAreaView
            style={[styles.drawerPanel, { backgroundColor: workspaceBg }]}
            edges={['top', 'bottom']}
          >
            <View style={styles.drawerHeader}>
              <Text style={[styles.drawerTitle, { color: palette.text }]}>Recent Conversations</Text>
              <TouchableOpacity onPress={() => setHistoryOpen(false)} style={styles.iconBtn}>
                <Ionicons name="close" size={22} color={palette.text} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => void handleNewChat()}
              style={[styles.newChatBtn, { backgroundColor: accentBlue }]}
            >
              <Ionicons name="add" size={18} color="#FFFFFF" />
              <Text style={styles.newChatBtnText}>New Chat</Text>
            </TouchableOpacity>

            <View style={[styles.searchBox, { backgroundColor: controlBg, borderColor: borderCol }]}>
              <Ionicons name="search-outline" size={16} color={palette.textMuted} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search conversations..."
                placeholderTextColor={palette.textMuted}
                style={[styles.searchInput, { color: palette.text }]}
              />
              {searchQuery ? (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <Ionicons name="close-circle" size={16} color={palette.textMuted} />
                </TouchableOpacity>
              ) : null}
            </View>

            <ScrollView style={styles.flex} contentContainerStyle={styles.drawerList}>
              {groupedConversations.length === 0 ? (
                <Text style={[styles.emptyHistoryText, { color: palette.textMuted }]}>
                  {searchQuery ? 'No matching conversations.' : 'No recent conversations yet.'}
                </Text>
              ) : (
                groupedConversations.map((group) => (
                  <View key={group.label} style={styles.groupBlock}>
                    <Text style={[styles.groupLabel, { color: palette.textMuted }]}>{group.label}</Text>
                    {group.items.map((conv) => {
                      const isActive = conv._id === activeConversationId
                      return (
                        <View
                          key={conv._id}
                          style={[
                            styles.convItem,
                            isActive && { backgroundColor: 'rgba(52, 120, 246, 0.12)' },
                          ]}
                        >
                          {renamingConvId === conv._id ? (
                            <View style={styles.renameRow}>
                              <TextInput
                                autoFocus
                                value={renameText}
                                onChangeText={setRenameText}
                                onSubmitEditing={() => void handleRenameSubmit(conv._id)}
                                style={[
                                  styles.renameInput,
                                  { color: palette.text, borderColor: accentBlue, backgroundColor: controlBg },
                                ]}
                              />
                              <TouchableOpacity onPress={() => void handleRenameSubmit(conv._id)}>
                                <Ionicons name="checkmark" size={18} color={accentBlue} />
                              </TouchableOpacity>
                              <TouchableOpacity onPress={() => setRenamingConvId(null)}>
                                <Ionicons name="close" size={18} color={palette.textMuted} />
                              </TouchableOpacity>
                            </View>
                          ) : (
                            <>
                              <TouchableOpacity
                                style={styles.convTitleBtn}
                                onPress={() => void handleSelectConversation(conv._id)}
                              >
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.convTitle,
                                    { color: isActive ? accentBlue : palette.text },
                                  ]}
                                >
                                  {conv.title}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => {
                                  setRenamingConvId(conv._id)
                                  setRenameText(conv.title)
                                }}
                                style={styles.convActionIcon}
                              >
                                <Ionicons name="pencil-outline" size={15} color={palette.textMuted} />
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => handleDeleteConversation(conv)}
                                style={styles.convActionIcon}
                              >
                                <Ionicons name="trash-outline" size={15} color={palette.danger} />
                              </TouchableOpacity>
                            </>
                          )}
                        </View>
                      )
                    })}
                  </View>
                ))
              )}
            </ScrollView>

            <View style={styles.retentionFooter}>
              <Ionicons name="time-outline" size={14} color={palette.textMuted} />
              <Text style={[styles.retentionText, { color: palette.textMuted }]}>
                Conversations are automatically deleted 30 days after creation.
              </Text>
            </View>
          </SafeAreaView>
          <TouchableOpacity
            style={styles.drawerOverlayTap}
            onPress={() => setHistoryOpen(false)}
            activeOpacity={1}
          />
        </View>
      </Modal>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  iconBtn: { padding: 6 },
  headerCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  headerTitle: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  newChatPill: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 20,
  },
  emptyScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  noticeText: { flex: 1, fontSize: 12.5, lineHeight: 18 },
  centerLoader: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40, gap: 10 },
  loaderText: { fontSize: 13 },
  welcomeWrap: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  welcomeIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  welcomeTitle: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  welcomeSub: {
    fontSize: 13.5,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 20,
    lineHeight: 19,
    paddingHorizontal: 12,
  },
  promptsWrap: {
    width: '100%',
    gap: 8,
  },
  promptPill: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: 1,
  },
  promptText: { fontSize: 13.5, lineHeight: 19 },
  messagesList: { gap: 18 },
  userRow: { alignItems: 'flex-end' },
  userBubble: {
    maxWidth: '85%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderBottomRightRadius: 4,
  },
  userText: { color: '#FFFFFF', fontSize: 14.5, lineHeight: 20.5 },
  assistantRow: { gap: 6 },
  msgActions: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 2 },
  msgActionBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  msgActionText: { fontSize: 12, fontWeight: '500' },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  thinkingText: { fontSize: 13 },
  inlineActionBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  inlineActionTitle: { fontSize: 14, fontWeight: '700' },
  inlineActionSub: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  inlineActionBtns: { flexDirection: 'row', gap: 10, marginTop: 10 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  errorText: { flex: 1, fontSize: 13 },
  composerWrap: {
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  composerBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderRadius: 22,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    gap: 8,
  },
  composerInput: {
    flex: 1,
    fontSize: 14.5,
    lineHeight: 20,
    maxHeight: 130,
    paddingTop: 6,
    paddingBottom: 6,
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  drawerBackdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.32)',
  },
  drawerPanel: {
    width: '82%',
    maxWidth: 320,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  drawerOverlayTap: { flex: 1 },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  drawerTitle: { fontSize: 17, fontWeight: '700' },
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    marginBottom: 10,
  },
  newChatBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  drawerList: { paddingBottom: 16 },
  emptyHistoryText: { fontSize: 13, textAlign: 'center', marginTop: 24 },
  groupBlock: { marginBottom: 14 },
  groupLabel: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  convItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 6,
  },
  convTitleBtn: { flex: 1 },
  convTitle: { fontSize: 13.5, fontWeight: '500' },
  convActionIcon: { padding: 4 },
  renameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  renameInput: {
    flex: 1,
    fontSize: 13,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  retentionFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 10,
    paddingBottom: 4,
  },
  retentionText: { flex: 1, fontSize: 11.5, lineHeight: 16 },
})
