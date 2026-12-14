import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  NativeModules,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import {
  aiLearningApi,
  type MobileLearningModeId,
  type MobileLearningSession,
  type MobileWordLimitOption,
} from '../api/domain'
import { Badge, Button, GlassCard, InputField } from './ui'
import { AiMarkdownMessage } from './AiMarkdownMessage'
import { useAppTheme, useToast } from '../providers/AppProviders'

interface StagedPickedFile {
  uri: string
  name: string
  mimeType: string
  size: number
}

interface NativeFileBridge {
  pickFilesAsync(allowMultiple: boolean): Promise<StagedPickedFile[]>
}

const MODES: Array<{
  id: MobileLearningModeId
  shortLabel: string
  label: string
  needsDifficulty: boolean
  needsGoal: boolean
  needsHours: boolean
  needsExamDate: boolean
}> = [
  { id: 'learn_from_scratch', shortLabel: 'From Scratch', label: 'Learn Any Topic from Scratch', needsDifficulty: true, needsGoal: true, needsHours: false, needsExamDate: false },
  { id: 'study_notes', shortLabel: 'Study Notes', label: 'Create Study Notes', needsDifficulty: true, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'explain_concepts', shortLabel: 'Explain', label: 'Explain Difficult Concepts', needsDifficulty: true, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'study_timetable', shortLabel: 'Timetable', label: 'Create Study Timetables', needsDifficulty: false, needsGoal: true, needsHours: true, needsExamDate: true },
  { id: 'memory_techniques', shortLabel: 'Memory', label: 'Memory Techniques', needsDifficulty: false, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'practice_questions', shortLabel: 'Practice Qs', label: 'Generate Practice Questions', needsDifficulty: true, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'exam_prep', shortLabel: 'Exam Prep', label: 'Exam Preparation', needsDifficulty: false, needsGoal: true, needsHours: true, needsExamDate: true },
  { id: 'find_weak_areas', shortLabel: 'Weak Areas', label: 'Find Weak Areas', needsDifficulty: true, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'active_recall', shortLabel: 'Active Recall', label: 'Active Recall', needsDifficulty: true, needsGoal: false, needsHours: false, needsExamDate: false },
  { id: 'quick_revision', shortLabel: 'Quick Revision', label: 'Quick Revision', needsDifficulty: false, needsGoal: false, needsHours: false, needsExamDate: true },
]

const WORD_LIMITS: MobileWordLimitOption[] = [300, 500, 1000, 2000, 'unlimited']

export function LearningAssistantMobile() {
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [wordLimit, setWordLimit] = useState<MobileWordLimitOption>(1000)
  const [sessions, setSessions] = useState<MobileLearningSession[]>([])
  const [activeSession, setActiveSession] = useState<MobileLearningSession | null>(null)
  const [accuracyPct, setAccuracyPct] = useState<number | null>(null)
  const [weakTopics, setWeakTopics] = useState<Array<{ topic: string; misses: number }>>([])

  const [mode, setMode] = useState<MobileLearningModeId>('learn_from_scratch')
  const [topic, setTopic] = useState('')
  const [subject, setSubject] = useState('')
  const [difficulty, setDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate')
  const [studyGoal, setStudyGoal] = useState('')
  const [availableHours, setAvailableHours] = useState('')
  const [examDate, setExamDate] = useState('')
  const [prompt, setPrompt] = useState('')
  const [quizAnswer, setQuizAnswer] = useState('')
  const [pastedMaterial, setPastedMaterial] = useState('')
  const [showMaterial, setShowMaterial] = useState(false)
  const [pickedFile, setPickedFile] = useState<StagedPickedFile | null>(null)

  const [pendingAction, setPendingAction] = useState<{
    action: 'save_note' | 'create_task' | 'create_habit' | 'schedule_revision' | 'create_reminder'
    title: string
    content: string
  } | null>(null)

  const activeMode = MODES.find((m) => m.id === (activeSession?.mode ?? mode)) ?? MODES[0]

  const loadState = useCallback(
    async (sessionId?: string) => {
      try {
        const res = await aiLearningApi.getOverview(sessionId)
        setWordLimit(res.wordLimitPreference)
        setSessions(res.sessions ?? [])
        setAccuracyPct(res.progress?.accuracyPct ?? null)
        setWeakTopics(res.progress?.weakTopics ?? [])
        if (res.activeSession) setActiveSession(res.activeSession)
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to load learning assistant', 'warning')
      } finally {
        setLoading(false)
      }
    },
    [showToast],
  )

  useEffect(() => {
    void loadState()
  }, [loadState])

  async function handleWordLimitChange(next: MobileWordLimitOption) {
    setWordLimit(next)
    try {
      await aiLearningApi.postJson({
        action: 'update_settings',
        wordLimit: next,
        sessionId: activeSession?._id,
      })
      showToast(next === 'unlimited' ? 'Word limit: Unlimited' : `Word limit: ${next} words`, 'success')
    } catch {
      showToast('Failed to update word limit', 'warning')
    }
  }

  async function pickStudyFile() {
    const bridge = (NativeModules?.LifeFlowFile as NativeFileBridge | undefined) ?? null
    if (!bridge?.pickFilesAsync) {
      showToast('File picker unavailable on this build. Paste notes below.', 'info')
      setShowMaterial(true)
      return
    }
    try {
      const files = await bridge.pickFilesAsync(false)
      if (files && files.length > 0) {
        setPickedFile(files[0])
      }
    } catch {
      showToast('Cancelled file selection.', 'info')
    }
  }

  async function handleStartOrAsk(actionType: 'start' | 'ask' | 'continue' = 'ask') {
    if (!activeSession && !topic.trim() && !prompt.trim() && !pickedFile && !pastedMaterial.trim()) {
      showToast('Enter a topic, question, or attach study material.', 'warning')
      return
    }
    setSubmitting(true)
    try {
      const form = new FormData()
      form.append('action', actionType)
      if (activeSession?._id) form.append('sessionId', activeSession._id)
      form.append('mode', activeSession?.mode ?? mode)
      form.append('topic', topic.trim() || activeSession?.topic || '')
      form.append('subject', subject.trim() || activeSession?.subject || '')
      form.append('difficulty', difficulty)
      form.append('studyGoal', studyGoal.trim())
      if (availableHours.trim()) form.append('availableHoursPerDay', availableHours.trim())
      if (examDate.trim()) form.append('examDate', examDate.trim())
      form.append('wordLimit', String(wordLimit))
      if (prompt.trim()) form.append('prompt', prompt.trim())
      if (pastedMaterial.trim()) form.append('sourceText', pastedMaterial.trim())
      if (pickedFile) {
        form.append('file', {
          uri: pickedFile.uri,
          name: pickedFile.name,
          type: pickedFile.mimeType || 'application/pdf',
        } as unknown as Blob)
      }

      const res = await aiLearningApi.postForm(form)
      setActiveSession(res.session)
      setPrompt('')
      setPickedFile(null)
      setPastedMaterial('')
      void loadState(res.session._id)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate response', 'danger')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleQuizAnswer() {
    if (!activeSession?._id || !quizAnswer.trim()) return
    setSubmitting(true)
    try {
      const res = await aiLearningApi.postJson({
        action: 'answer_quiz',
        sessionId: activeSession._id,
        answer: quizAnswer.trim(),
        wordLimit,
      })
      if (res.session) setActiveSession(res.session)
      setQuizAnswer('')
      if (res.evaluation?.isCorrect) {
        showToast(`Correct! (${res.evaluation.topicTag})`, 'success')
      }
      if (res.session?._id) void loadState(res.session._id)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to evaluate answer', 'danger')
    } finally {
      setSubmitting(false)
    }
  }

  async function confirmIntegration() {
    if (!pendingAction) return
    try {
      const res = await aiLearningApi.integrate({
        action: pendingAction.action,
        confirmed: true,
        title: pendingAction.title,
        content: pendingAction.content,
        topic: activeSession?.topic || topic,
        subject: activeSession?.subject || subject,
        dueDate: activeSession?.examDate || undefined,
      })
      showToast(res.message || 'Saved to LifeFlow', 'success')
      setPendingAction(null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save item', 'danger')
    }
  }

  const latestAssistant = [...(activeSession?.messages ?? [])]
    .reverse()
    .find((m) => m.role === 'assistant')

  return (
    <View style={{ gap: 12, marginTop: 12 }}>
      {/* Progress & Word Limit Card */}
      <GlassCard>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>Learning Progress &amp; Length</Text>
          <Badge
            label={accuracyPct !== null ? `${accuracyPct}% Quiz` : `${sessions.length} Sessions`}
            tone="accent"
          />
        </View>

        {weakTopics.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 8 }}>
            {weakTopics.slice(0, 5).map((w) => (
              <TouchableOpacity
                key={w.topic}
                onPress={() => {
                  setActiveSession(null)
                  setMode('find_weak_areas')
                  setTopic(w.topic)
                }}
                style={[styles.chip, { borderColor: palette.warning, backgroundColor: `${palette.warning}1A` }]}
              >
                <Text style={{ color: palette.warning, fontSize: 11.5, fontWeight: '600' }}>
                  Weak: {w.topic} ({w.misses})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        ) : null}

        <Text style={[styles.label, { color: palette.textMuted, marginTop: 10 }]}>Max Response Length</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 6 }}>
          {WORD_LIMITS.map((opt) => {
            const active = wordLimit === opt
            return (
              <TouchableOpacity
                key={String(opt)}
                onPress={() => void handleWordLimitChange(opt)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? palette.accent : palette.border,
                    backgroundColor: active ? palette.accent : palette.surface,
                  },
                ]}
              >
                <Text style={{ color: active ? '#FFFFFF' : palette.text, fontSize: 12, fontWeight: '600' }}>
                  {opt === 'unlimited' ? 'Unlimited' : `${opt}w`}
                </Text>
              </TouchableOpacity>
            )
          })}
        </ScrollView>
      </GlassCard>

      {/* Saved Sessions */}
      {sessions.length > 0 ? (
        <GlassCard>
          <View style={styles.rowBetween}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Saved Sessions</Text>
            <TouchableOpacity onPress={() => setActiveSession(null)}>
              <Text style={{ color: palette.accent, fontSize: 12.5, fontWeight: '600' }}>+ New Session</Text>
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 8 }}>
            {sessions.map((s) => {
              const selected = activeSession?._id === s._id
              return (
                <TouchableOpacity
                  key={s._id}
                  onPress={() => void loadState(s._id)}
                  style={[
                    styles.sessionChip,
                    {
                      borderColor: selected ? palette.accent : palette.border,
                      backgroundColor: selected ? `${palette.accent}18` : palette.surface,
                    },
                  ]}
                >
                  <Text numberOfLines={1} style={{ color: palette.text, fontSize: 12, fontWeight: '600', maxWidth: 160 }}>
                    {s.title}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
        </GlassCard>
      ) : null}

      {/* Mode Selection & Contextual Form */}
      {!activeSession ? (
        <GlassCard>
          <Text style={[styles.cardTitle, { color: palette.text }]}>10 Learning Modes</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 10 }}>
            {MODES.map((m) => {
              const selected = mode === m.id
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setMode(m.id)}
                  style={[
                    styles.chip,
                    {
                      borderColor: selected ? palette.accent : palette.border,
                      backgroundColor: selected ? palette.accent : palette.surface,
                    },
                  ]}
                >
                  <Text style={{ color: selected ? '#FFFFFF' : palette.text, fontSize: 12, fontWeight: '600' }}>
                    {m.shortLabel}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </ScrollView>
          <Text style={{ color: palette.textSecondary, fontSize: 12.5, marginTop: 8 }}>{activeMode.label}</Text>

          <View style={{ gap: 10, marginTop: 10 }}>
            <InputField value={topic} onChangeText={setTopic} placeholder="Topic (e.g. Recursion, Macroeconomics)" />
            <InputField value={subject} onChangeText={setSubject} placeholder="Subject (optional)" />

            {activeMode.needsDifficulty ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['beginner', 'intermediate', 'advanced'] as const).map((d) => (
                  <TouchableOpacity
                    key={d}
                    onPress={() => setDifficulty(d)}
                    style={[
                      styles.chip,
                      {
                        flex: 1,
                        alignItems: 'center',
                        borderColor: difficulty === d ? palette.accent : palette.border,
                        backgroundColor: difficulty === d ? `${palette.accent}1A` : palette.surface,
                      },
                    ]}
                  >
                    <Text style={{ color: difficulty === d ? palette.accent : palette.text, fontSize: 11.5, fontWeight: '600', textTransform: 'capitalize' }}>
                      {d}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {activeMode.needsGoal ? (
              <InputField value={studyGoal} onChangeText={setStudyGoal} placeholder="Study goal (optional)" />
            ) : null}
            {activeMode.needsHours ? (
              <InputField value={availableHours} onChangeText={setAvailableHours} placeholder="Hours/day (e.g. 2.5)" keyboardType="numeric" />
            ) : null}
            {activeMode.needsExamDate ? (
              <InputField value={examDate} onChangeText={setExamDate} placeholder="Exam date YYYY-MM-DD (optional)" />
            ) : null}
          </View>
        </GlassCard>
      ) : (
        <GlassCard>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.accent, fontSize: 11, fontWeight: '700' }}>{activeMode.label}</Text>
              <Text style={[styles.cardTitle, { color: palette.text }]}>{activeSession.title}</Text>
            </View>
            <TouchableOpacity onPress={() => setActiveSession(null)}>
              <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '600' }}>Switch</Text>
            </TouchableOpacity>
          </View>
        </GlassCard>
      )}

      {/* Upload / Paste Material + Prompt */}
      <GlassCard>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          <TouchableOpacity
            onPress={() => void pickStudyFile()}
            style={[styles.chip, { borderColor: palette.border, backgroundColor: palette.surface, flexDirection: 'row', alignItems: 'center', gap: 6 }]}
          >
            <Ionicons name="attach" size={14} color={palette.accent} />
            <Text style={{ color: palette.text, fontSize: 12, fontWeight: '600' }}>
              {pickedFile ? pickedFile.name : 'Upload PDF / Notes'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowMaterial((v) => !v)} style={{ justifyContent: 'center' }}>
            <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '600', textDecorationLine: 'underline' }}>
              {showMaterial ? 'Hide text box' : 'Paste syllabus/notes'}
            </Text>
          </TouchableOpacity>
        </View>

        {showMaterial ? (
          <InputField
            value={pastedMaterial}
            onChangeText={setPastedMaterial}
            placeholder="Paste notes or syllabus text here..."
            multiline
          />
        ) : null}

        <InputField
          value={prompt}
          onChangeText={setPrompt}
          placeholder={activeSession ? 'Ask a follow-up question...' : 'Optional study instruction...'}
          multiline
        />

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          {latestAssistant?.truncated ? (
            <Button
              title="Continue"
              variant="secondary"
              loading={submitting}
              onPress={() => void handleStartOrAsk('continue')}
              style={{ flex: 1 }}
            />
          ) : null}
          <Button
            title={activeSession ? 'Send' : 'Start Learning'}
            loading={submitting}
            onPress={() => void handleStartOrAsk(activeSession ? 'ask' : 'start')}
            style={{ flex: 1 }}
          />
        </View>
      </GlassCard>

      {/* Active Quiz Question */}
      {activeSession?.quizState?.activeQuestion ? (
        <GlassCard style={{ borderColor: palette.accent }}>
          <Text style={{ color: palette.accent, fontSize: 11.5, fontWeight: '700' }}>
            Question · {activeSession.quizState.activeQuestion.topicTag} ({activeSession.quizState.correctCount}/
            {activeSession.quizState.questionsAsked})
          </Text>
          <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600', marginVertical: 8 }}>
            {activeSession.quizState.activeQuestion.question}
          </Text>
          <InputField
            value={quizAnswer}
            onChangeText={setQuizAnswer}
            placeholder="Type your answer..."
            multiline
          />
          <Button
            title="Check Answer"
            loading={submitting}
            disabled={!quizAnswer.trim()}
            onPress={() => void handleQuizAnswer()}
            style={{ marginTop: 8 }}
          />
        </GlassCard>
      ) : null}

      {/* Conversation History */}
      {loading ? (
        <ActivityIndicator color={palette.accent} style={{ marginVertical: 16 }} />
      ) : (
        activeSession?.messages?.map((m, idx) => (
          <GlassCard key={idx}>
            <View style={styles.rowBetween}>
              <Text style={{ color: palette.textMuted, fontSize: 11, fontWeight: '700' }}>
                {m.role === 'user' ? 'You' : 'LifeFlow AI'}
              </Text>
              <Text style={{ color: palette.textMuted, fontSize: 10.5 }}>
                {m.groundedInUpload ? 'Material + AI · ' : ''}
                {m.wordCount}w
              </Text>
            </View>
            <View style={{ marginTop: 6 }}>
              <AiMarkdownMessage content={m.content} />
            </View>
          </GlassCard>
        ))
      )}

      {/* User-Confirmed Integration Buttons */}
      {latestAssistant ? (
        <GlassCard>
          <Text style={{ color: palette.textMuted, fontSize: 11.5, fontWeight: '600', marginBottom: 8 }}>
            Save or schedule in LifeFlow (requires confirmation):
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(
              [
                { action: 'save_note', label: 'Save Note' },
                { action: 'create_task', label: 'Add Task' },
                { action: 'create_habit', label: 'Add Habit' },
                { action: 'schedule_revision', label: 'Schedule Revision' },
                { action: 'create_reminder', label: 'Set Reminder' },
              ] as const
            ).map((btn) => (
              <TouchableOpacity
                key={btn.action}
                onPress={() =>
                  setPendingAction({
                    action: btn.action,
                    title: `${activeSession?.topic || 'Study'}: ${activeMode.shortLabel}`,
                    content: latestAssistant.content.slice(0, 4000),
                  })
                }
                style={[styles.chip, { borderColor: palette.border, backgroundColor: palette.surface }]}
              >
                <Text style={{ color: palette.accent, fontSize: 12, fontWeight: '600' }}>{btn.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          {pendingAction ? (
            <View style={{ marginTop: 12, gap: 8 }}>
              <Text style={{ color: palette.text, fontSize: 12.5, fontWeight: '700' }}>
                Confirm {pendingAction.action.replace('_', ' ')}
              </Text>
              <InputField
                value={pendingAction.title}
                onChangeText={(t) => setPendingAction((prev) => (prev ? { ...prev, title: t } : null))}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button title="Cancel" variant="secondary" onPress={() => setPendingAction(null)} style={{ flex: 1 }} />
                <Button title="Confirm" onPress={() => void confirmIntegration()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : null}
        </GlassCard>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  label: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  chip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  sessionChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
})
