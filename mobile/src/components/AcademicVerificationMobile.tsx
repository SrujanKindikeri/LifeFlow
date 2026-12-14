import React, { useCallback, useEffect, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  NativeModules,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { academicApi, commandCenterApi } from '../api/domain'
import { Badge, Button, GlassCard } from './ui'
import { useAppTheme, useToast } from '../providers/AppProviders'

function SectionHeader({ title }: { title: string }) {
  const { palette } = useAppTheme()
  return (
    <Text style={{ fontSize: 13, fontWeight: '700', color: palette.textMuted, marginTop: 4 }}>
      {title}
    </Text>
  )
}

interface StagedPickedFile {
  uri: string
  name: string
  type: string
  size: number
}

interface NativeFileBridge {
  pickFilesAsync(allowMultiple: boolean): Promise<StagedPickedFile[]>
  cleanupStagedFilesAsync(): Promise<boolean>
  saveDownloadedBase64Async(
    filename: string,
    mimeType: string | null,
    base64Data: string,
  ): Promise<{ location: string; uri: string }>
}

function getFileBridge(): NativeFileBridge | null {
  return (NativeModules?.LifeFlowFile as NativeFileBridge | undefined) ?? null
}

function statusTone(status: string): 'accent' | 'success' | 'warning' | 'danger' {
  switch (status) {
    case 'verified':
    case 'approved':
      return 'success'
    case 'rejected':
    case 'invalid':
      return 'danger'
    case 'changes_requested':
    case 'correction_required':
    case 'unreadable':
    case 'missing':
      return 'warning'
    default:
      return 'accent'
  }
}

function isImageMime(mime?: string): boolean {
  return Boolean(mime && mime.toLowerCase().startsWith('image/'))
}

function SignedImageThumb({
  signedUrl,
  isAdmin,
  style,
}: {
  signedUrl?: string | null
  isAdmin: boolean
  style?: object
}) {
  const { palette } = useAppTheme()
  const [dataUri, setDataUri] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (!signedUrl) return
    setLoading(true)
    const loader = isAdmin
      ? commandCenterApi.downloadAcademicSignedDocument(signedUrl)
      : academicApi.downloadSignedDocument(signedUrl)
    loader
      .then((res: { base64: string; contentType: string; filename: string | null }) => {
        if (!cancelled && res.base64) {
          setDataUri(`data:${res.contentType || 'image/jpeg'};base64,${res.base64}`)
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [signedUrl, isAdmin])

  if (loading) {
    return (
      <View style={[styles.thumbPlaceholder, { backgroundColor: palette.surface }, style]}>
        <ActivityIndicator size="small" color={palette.accent} />
      </View>
    )
  }
  if (!dataUri) {
    return (
      <View style={[styles.thumbPlaceholder, { backgroundColor: palette.surface }, style]}>
        <Ionicons name="image-outline" size={22} color={palette.textMuted} />
      </View>
    )
  }
  return <Image source={{ uri: dataUri }} style={[styles.thumbImage, style]} resizeMode="cover" />
}

export function StudentAcademicVerificationSection({
  onChanged,
}: {
  onChanged?: () => void
}) {
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null)
  const [docs, setDocs] = useState<Array<Record<string, unknown>>>([])
  const [submissions, setSubmissions] = useState<Array<Record<string, unknown>>>([])
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [docType, setDocType] = useState<'resume' | 'marksheet' | 'certificate' | 'id_card_front' | 'other'>('resume')
  const [previewModal, setPreviewModal] = useState<{
    title: string
    dataUri: string | null
    mimeType: string
    filename: string
  } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await academicApi.getVerificationHistory()
      setOverview(res.overview ?? null)
      setDocs(res.currentDocuments ?? [])
      setSubmissions(res.submissions ?? [])
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load verification history', 'warning')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => {
    void load()
  }, [load])

  const handleUploadPhoto = async () => {
    const bridge = getFileBridge()
    if (!bridge) {
      showToast('File picker unavailable in this environment', 'warning')
      return
    }
    try {
      const files = await bridge.pickFilesAsync(false)
      if (!files || files.length === 0) return
      setUploading(true)
      await academicApi.uploadProfilePhoto(files[0])
      showToast('Profile photograph uploaded', 'success')
      await load()
      onChanged?.()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Photo upload failed', 'danger')
    } finally {
      setUploading(false)
    }
  }

  const handleUploadDoc = async (targetDocType?: string, replaceDocId?: string) => {
    const bridge = getFileBridge()
    if (!bridge) {
      showToast('File picker unavailable in this environment', 'warning')
      return
    }
    try {
      const files = await bridge.pickFilesAsync(false)
      if (!files || files.length === 0) return
      const picked = files[0]
      setUploading(true)
      const chosenType = targetDocType || docType
      await academicApi.uploadVerificationDocument({
        file: picked,
        docType: chosenType,
        label: chosenType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        replaceDocId,
      })
      showToast('Document uploaded securely', 'success')
      await load()
      onChanged?.()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Document upload failed', 'danger')
    } finally {
      setUploading(false)
    }
  }

  const handleSubmitVerification = async () => {
    setSubmitting(true)
    try {
      await academicApi.submitVerification()
      showToast('Academic verification submitted for review', 'success')
      await load()
      onChanged?.()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Submission failed', 'danger')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDownloadOrPreview = async (doc: Record<string, unknown>, mode: 'preview' | 'download') => {
    const url = String(mode === 'preview' ? doc.signedPreviewUrl ?? '' : doc.signedDownloadUrl ?? '')
    if (!url) return
    try {
      const res = await academicApi.downloadSignedDocument(url)
      const mime = String(doc.mimeType ?? res.contentType ?? 'application/octet-stream')
      const fname = String(doc.originalFilename ?? res.filename ?? 'document')
      if (mode === 'preview' && isImageMime(mime)) {
        setPreviewModal({
          title: String(doc.label ?? fname),
          dataUri: `data:${mime};base64,${res.base64}`,
          mimeType: mime,
          filename: fname,
        })
        return
      }
      const bridge = getFileBridge()
      if (bridge) {
        const saved = await bridge.saveDownloadedBase64Async(fname, mime, res.base64)
        showToast(`Saved to ${saved.location}`, 'success')
      } else {
        showToast('Downloaded securely (file saver unavailable in test mode)', 'info')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to access document', 'danger')
    }
  }

  if (loading && !overview) {
    return (
      <GlassCard>
        <ActivityIndicator color={palette.accent} />
      </GlassCard>
    )
  }

  const overallStatus = String(overview?.overallStatus ?? 'not_submitted')
  const correctionItems = Array.isArray(overview?.correctionItems)
    ? (overview?.correctionItems as Array<Record<string, unknown>>)
    : []

  return (
    <View style={{ gap: 12 }}>
      <GlassCard>
        <View style={styles.rowBetween}>
          <View>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Academic Verification</Text>
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              Submissions: {String(overview?.totalSubmissions ?? 0)} · Verified Docs:{' '}
              {String(overview?.verifiedDocuments ?? 0)}
            </Text>
          </View>
          <Badge label={overallStatus.replace(/_/g, ' ')} tone={statusTone(overallStatus)} />
        </View>

        {overview?.adminRemarks ? (
          <View style={[styles.noticeBox, { borderColor: palette.border, backgroundColor: palette.surface }]}>
            <Text style={[styles.noticeTitle, { color: palette.text }]}>Admin Remarks</Text>
            <Text style={[styles.meta, { color: palette.textMuted }]}>{String(overview.adminRemarks)}</Text>
          </View>
        ) : null}

        {overview?.correctionsRequired || correctionItems.length > 0 ? (
          <View style={[styles.noticeBox, { borderColor: palette.warning, backgroundColor: palette.surface }]}>
            <Text style={[styles.noticeTitle, { color: palette.warning }]}>Corrections Requested</Text>
            {overview?.correctionsRequired ? (
              <Text style={[styles.meta, { color: palette.text }]}>{String(overview.correctionsRequired)}</Text>
            ) : null}
            {correctionItems.map((ci, idx) => (
              <Text key={idx} style={[styles.meta, { color: palette.textMuted, marginTop: 4 }]}>
                • {String(ci.label ?? ci.field)}: {String(ci.instruction ?? ci.reason ?? '')}
              </Text>
            ))}
          </View>
        ) : null}

        {(() => {
          const isProfileLocked =
            typeof (overview?.profile as { profileLocked?: boolean } | undefined)?.profileLocked === 'boolean'
              ? Boolean((overview?.profile as { profileLocked?: boolean }).profileLocked)
              : overallStatus !== 'not_submitted'
          return !isProfileLocked
        })() ? (
          <>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <Button
                title="Upload Photo"
                variant="secondary"
                loading={uploading}
                onPress={() => void handleUploadPhoto()}
                style={{ flex: 1 }}
              />
              <Button
                title="Submit Verification"
                loading={submitting}
                onPress={() => void handleSubmitVerification()}
                style={{ flex: 1 }}
              />
            </View>

            <View style={{ marginTop: 12, gap: 8 }}>
              <Text style={[styles.meta, { color: palette.textMuted, fontWeight: '700' }]}>
                Upload Academic Document ({docType.replace(/_/g, ' ')})
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {(['resume', 'marksheet', 'certificate', 'id_card_front', 'other'] as const).map((t) => (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setDocType(t)}
                    style={[
                      styles.chip,
                      {
                        borderColor: docType === t ? palette.accent : palette.border,
                        backgroundColor: docType === t ? palette.accent : palette.surface,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: docType === t ? '#fff' : palette.text }}>
                      {t.replace(/_/g, ' ')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <Button
                title="Choose & Upload Document"
                variant="secondary"
                loading={uploading}
                onPress={() => void handleUploadDoc()}
              />
            </View>
          </>
        ) : (
          <View
            style={{
              marginTop: 12,
              padding: 10,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: palette.border,
              backgroundColor: palette.surface,
            }}
          >
            <Text style={[styles.meta, { color: palette.textMuted }]}>
              Uploads are locked after submission. Use a time-limited email invitation link sent by an administrator if updates are requested.
            </Text>
          </View>
        )}
      </GlassCard>

      <SectionHeader title={`Uploaded Documents (${docs.length})`} />
      {docs.length === 0 ? (
        <GlassCard>
          <Text style={[styles.meta, { color: palette.textMuted }]}>No verification documents uploaded yet.</Text>
        </GlassCard>
      ) : (
        docs.map((doc) => {
          const revStatus = String(doc.reviewStatus ?? 'not_reviewed')
          const needsFix = ['correction_required', 'invalid', 'unreadable', 'missing'].includes(revStatus)
          return (
            <GlassCard key={String(doc.docKey)}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {isImageMime(String(doc.mimeType ?? '')) ? (
                  <TouchableOpacity onPress={() => void handleDownloadOrPreview(doc, 'preview')}>
                    <SignedImageThumb signedUrl={String(doc.signedPreviewUrl ?? '')} isAdmin={false} />
                  </TouchableOpacity>
                ) : (
                  <View style={[styles.thumbPlaceholder, { backgroundColor: palette.surface }]}>
                    <Ionicons name="document-text-outline" size={22} color={palette.accent} />
                  </View>
                )}
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]} numberOfLines={1}>
                      {String(doc.label ?? 'Document')} (v{String(doc.version ?? 1)})
                    </Text>
                    <Badge label={revStatus.replace(/_/g, ' ')} tone={statusTone(revStatus)} />
                  </View>
                  <Text style={[styles.meta, { color: palette.textMuted }]} numberOfLines={1}>
                    {String(doc.originalFilename ?? '')}
                  </Text>
                  {doc.reviewReason ? (
                    <Text style={[styles.meta, { color: palette.warning }]}>{String(doc.reviewReason)}</Text>
                  ) : null}
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                    {isImageMime(String(doc.mimeType ?? '')) ? (
                      <TouchableOpacity
                        onPress={() => void handleDownloadOrPreview(doc, 'preview')}
                        style={[styles.smallBtn, { borderColor: palette.border }]}
                      >
                        <Text style={[styles.smallBtnText, { color: palette.text }]}>Preview</Text>
                      </TouchableOpacity>
                    ) : null}
                    <TouchableOpacity
                      onPress={() => void handleDownloadOrPreview(doc, 'download')}
                      style={[styles.smallBtn, { borderColor: palette.border }]}
                    >
                      <Text style={[styles.smallBtnText, { color: palette.text }]}>Download</Text>
                    </TouchableOpacity>
                    {needsFix ? (
                      <TouchableOpacity
                        onPress={() =>
                          void handleUploadDoc(
                            String(doc.docType ?? 'other'),
                            String(doc.vaultDocumentId ?? ''),
                          )
                        }
                        style={[styles.smallBtn, { borderColor: palette.warning, backgroundColor: palette.warning }]}
                      >
                        <Text style={[styles.smallBtnText, { color: '#fff' }]}>Replace</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                </View>
              </View>
            </GlassCard>
          )
        })
      )}

      <SectionHeader title={`Submission History (${submissions.length})`} />
      {submissions.length === 0 ? (
        <GlassCard>
          <Text style={[styles.meta, { color: palette.textMuted }]}>No submissions recorded yet.</Text>
        </GlassCard>
      ) : (
        submissions.map((sub) => (
          <GlassCard key={String(sub._id ?? sub.submissionId)}>
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                {String(sub.submissionId ?? 'Submission')} · v{String(sub.submissionVersion ?? 1)}
              </Text>
              <Badge
                label={String(sub.currentStatus ?? 'pending').replace(/_/g, ' ')}
                tone={statusTone(String(sub.currentStatus ?? 'pending'))}
              />
            </View>
            <Text style={[styles.meta, { color: palette.textMuted, marginTop: 4 }]}>
              Submitted: {sub.submittedAt ? new Date(String(sub.submittedAt)).toLocaleString() : '—'}
            </Text>
            {sub.adminRemarks ? (
              <Text style={[styles.meta, { color: palette.text, marginTop: 4 }]}>
                Remarks: {String(sub.adminRemarks)}
              </Text>
            ) : null}
          </GlassCard>
        ))
      )}

      <Modal visible={Boolean(previewModal)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: '#FFFFFF', borderColor: '#E5E7EB' }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: '#111827', flex: 1 }]} numberOfLines={1}>
                {previewModal?.title}
              </Text>
              <TouchableOpacity onPress={() => setPreviewModal(null)}>
                <Ionicons name="close" size={22} color="#2563EB" />
              </TouchableOpacity>
            </View>
            {previewModal?.dataUri ? (
              <View style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10, padding: 6 }}>
                <Image source={{ uri: previewModal.dataUri }} style={styles.fullPreviewImage} resizeMode="contain" />
              </View>
            ) : null}
            <Text style={[styles.meta, { color: '#6B7280' }]}>{previewModal?.filename}</Text>
          </View>
        </View>
      </Modal>
    </View>
  )
}

export function AdminAcademicVerificationSection() {
  const { palette } = useAppTheme()
  const { showToast } = useToast()

  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([])
  const [reviewDetail, setReviewDetail] = useState<Record<string, unknown> | null>(null)
  const [reviewLoading, setReviewLoading] = useState(false)
  const [actionReason, setActionReason] = useState('')
  const [acting, setActing] = useState(false)
  const [previewModal, setPreviewModal] = useState<{
    title: string
    dataUri: string | null
    filename: string
  } | null>(null)

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const res = await commandCenterApi.listAcademicVerifications({
        status: statusFilter,
        q: search.trim() || undefined,
        limit: 30,
      })
      setCounts((res.counts as Record<string, number>) ?? {})
      setRows((res.profiles as Array<Record<string, unknown>>) ?? [])
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load verifications', 'danger')
    } finally {
      setLoading(false)
    }
  }, [statusFilter, search, showToast])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const openReview = async (id: string) => {
    setReviewLoading(true)
    try {
      const detail = await commandCenterApi.getAcademicVerificationReview(id)
      setReviewDetail(detail)
      setActionReason('')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load student review', 'danger')
    } finally {
      setReviewLoading(false)
    }
  }

  const runAdminAction = async (
    action: 'mark_under_review' | 'approve' | 'reject' | 'revoke' | 'revoke_document',
    extra?: Record<string, unknown>,
  ) => {
    const student = reviewDetail?.student as Record<string, unknown> | undefined
    if (!student?._id) return
    setActing(true)
    try {
      await commandCenterApi.patchAcademicVerification({
        profileId: String(student._id),
        action,
        reason: actionReason.trim() || undefined,
        bypassChecklistForLegacy: action === 'approve' ? true : undefined,
        ...extra,
      })
      showToast('Verification updated', 'success')
      await openReview(String(student._id))
      await loadList()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'danger')
    } finally {
      setActing(false)
    }
  }

  const handleAdminDocAccess = async (doc: Record<string, unknown>, mode: 'preview' | 'download') => {
    const url = String(mode === 'preview' ? doc.signedPreviewUrl ?? '' : doc.signedDownloadUrl ?? '')
    if (!url) return
    try {
      const res = await commandCenterApi.downloadAcademicSignedDocument(url)
      const mime = String(doc.mimeType ?? res.contentType ?? 'application/octet-stream')
      const fname = String(doc.originalFilename ?? res.filename ?? 'document')
      if (mode === 'preview' && isImageMime(mime)) {
        setPreviewModal({
          title: String(doc.label ?? fname),
          dataUri: `data:${mime};base64,${res.base64}`,
          filename: fname,
        })
        return
      }
      const bridge = getFileBridge()
      if (bridge) {
        const saved = await bridge.saveDownloadedBase64Async(fname, mime, res.base64)
        showToast(`Saved to ${saved.location}`, 'success')
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to access document', 'danger')
    }
  }

  const detailStudent = reviewDetail?.student as Record<string, unknown> | undefined
  const detailDocs = Array.isArray(reviewDetail?.documents)
    ? (reviewDetail?.documents as Array<Record<string, unknown>>)
    : []
  const detailSubs = Array.isArray(reviewDetail?.submissions)
    ? (reviewDetail?.submissions as Array<Record<string, unknown>>)
    : []

  return (
    <View style={{ gap: 10 }}>
      <GlassCard>
        <View style={styles.rowBetween}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>
            Academic Verification ({counts.totalSubmitted ?? 0})
          </Text>
          <TouchableOpacity onPress={() => void loadList()}>
            <Ionicons name="refresh" size={18} color={palette.accent} />
          </TouchableOpacity>
        </View>
        <Text style={[styles.meta, { color: palette.textMuted, marginTop: 4 }]}>
          Pending: {counts.pendingCount ?? 0} · Under Review: {counts.underReviewCount ?? 0} · Verified:{' '}
          {counts.verifiedCount ?? 0} · Rejected: {counts.rejectedCount ?? 0}
        </Text>
        <TextInput
          placeholder="Search by name, email, or LifeFlow ID..."
          placeholderTextColor={palette.textMuted}
          value={search}
          onChangeText={setSearch}
          onSubmitEditing={() => void loadList()}
          style={[styles.searchInput, { color: palette.text, borderColor: palette.border, marginTop: 10 }]}
        />
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 6, marginTop: 8 }}
        >
          {['all', 'pending', 'under_review', 'changes_requested', 'resubmitted', 'verified', 'rejected'].map(
            (st) => (
              <TouchableOpacity
                key={st}
                onPress={() => setStatusFilter(st)}
                style={[
                  styles.chip,
                  {
                    borderColor: statusFilter === st ? palette.accent : palette.border,
                    backgroundColor: statusFilter === st ? palette.accent : palette.surface,
                  },
                ]}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: statusFilter === st ? '#fff' : palette.text }}>
                  {st.replace(/_/g, ' ')}
                </Text>
              </TouchableOpacity>
            ),
          )}
        </ScrollView>
      </GlassCard>

      {loading ? (
        <ActivityIndicator color={palette.accent} />
      ) : rows.length === 0 ? (
        <GlassCard>
          <Text style={[styles.meta, { color: palette.textMuted }]}>
            No submitted academic verifications match this filter.
          </Text>
        </GlassCard>
      ) : (
        rows.map((row) => {
          const docs = Array.isArray(row.documents) ? row.documents : []
          const st = String(row.verificationStatus ?? 'pending')
          return (
            <GlassCard key={String(row._id)}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.cardTitle, { color: palette.text }]}>
                    {String(row.fullName ?? 'Student')}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    {String(row.lifeFlowId ?? '')} · {String(row.email ?? '')}
                  </Text>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    Docs: {docs.length} · Version: v{String(row.submissionVersion ?? 0)}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  <Badge label={st.replace(/_/g, ' ')} tone={statusTone(st)} />
                  <TouchableOpacity
                    onPress={() => void openReview(String(row._id))}
                    style={[styles.smallBtn, { borderColor: palette.accent, backgroundColor: palette.accent }]}
                  >
                    <Text style={[styles.smallBtnText, { color: '#fff' }]}>Review</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </GlassCard>
          )
        })
      )}

      <Modal visible={Boolean(reviewDetail) || reviewLoading} animationType="slide">
        <View style={[styles.reviewModalRoot, { backgroundColor: palette.background }]}>
          <View style={[styles.reviewHeader, { borderBottomColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
              {detailStudent ? String(detailStudent.fullName ?? 'Student Review') : 'Loading Review...'}
            </Text>
            <TouchableOpacity onPress={() => setReviewDetail(null)}>
              <Ionicons name="close" size={24} color={palette.text} />
            </TouchableOpacity>
          </View>
          {reviewLoading ? (
            <ActivityIndicator color={palette.accent} style={{ marginTop: 40 }} />
          ) : detailStudent ? (
            <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
              <GlassCard>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: palette.text }]}>
                    {String(detailStudent.lifeFlowId ?? '')}
                  </Text>
                  <Badge
                    label={String(detailStudent.verificationStatus ?? '').replace(/_/g, ' ')}
                    tone={statusTone(String(detailStudent.verificationStatus ?? ''))}
                  />
                </View>
                <Text style={[styles.meta, { color: palette.textMuted, marginTop: 4 }]}>
                  {String(detailStudent.email ?? '')} · {String(detailStudent.universityName ?? '')}
                </Text>
                <Text style={[styles.meta, { color: palette.textMuted }]}>
                  {String(detailStudent.degree ?? '')} · Sem {String(detailStudent.currentSemester ?? '')} · v
                  {String(detailStudent.submissionVersion ?? 0)}
                </Text>
              </GlassCard>

              <SectionHeader title={`Uploaded Documents (${detailDocs.length})`} />
              {detailDocs.length === 0 ? (
                <GlassCard>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    {detailStudent.verificationStatus === 'verified'
                      ? 'No archived documents were attached to this legacy verified record.'
                      : 'No documents uploaded.'}
                  </Text>
                </GlassCard>
              ) : (
                detailDocs.map((doc) => (
                  <GlassCard key={String(doc.docKey)}>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      {isImageMime(String(doc.mimeType ?? '')) ? (
                        <TouchableOpacity onPress={() => void handleAdminDocAccess(doc, 'preview')}>
                          <SignedImageThumb signedUrl={String(doc.signedPreviewUrl ?? '')} isAdmin />
                        </TouchableOpacity>
                      ) : (
                        <View style={[styles.thumbPlaceholder, { backgroundColor: palette.surface }]}>
                          <Ionicons name="document-text-outline" size={22} color={palette.accent} />
                        </View>
                      )}
                      <View style={{ flex: 1, gap: 4 }}>
                        <View style={styles.rowBetween}>
                          <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]} numberOfLines={1}>
                            {String(doc.label ?? 'Document')} (v{String(doc.version ?? 1)})
                          </Text>
                          <Badge
                            label={String(doc.reviewStatus ?? 'not_reviewed').replace(/_/g, ' ')}
                            tone={statusTone(String(doc.reviewStatus ?? 'not_reviewed'))}
                          />
                        </View>
                        <Text style={[styles.meta, { color: palette.textMuted }]} numberOfLines={1}>
                          {String(doc.originalFilename ?? '')}
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {isImageMime(String(doc.mimeType ?? '')) ? (
                            <TouchableOpacity
                              onPress={() => void handleAdminDocAccess(doc, 'preview')}
                              style={[styles.smallBtn, { borderColor: palette.border }]}
                            >
                              <Text style={[styles.smallBtnText, { color: palette.text }]}>Preview</Text>
                            </TouchableOpacity>
                          ) : null}
                          <TouchableOpacity
                            onPress={() => void handleAdminDocAccess(doc, 'download')}
                            style={[styles.smallBtn, { borderColor: palette.border }]}
                          >
                            <Text style={[styles.smallBtnText, { color: palette.text }]}>Download</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => {
                              Alert.alert(
                                'Revoke Document',
                                `Revoke "${String(doc.label)}" and notify student to upload a replacement?`,
                                [
                                  { text: 'Cancel', style: 'cancel' },
                                  {
                                    text: 'Revoke',
                                    style: 'destructive',
                                    onPress: () =>
                                      void runAdminAction('revoke_document', {
                                        confirmRevoke: true,
                                        docKey: doc.docKey,
                                        docType: doc.docType,
                                        label: doc.label,
                                        vaultDocumentId: doc.vaultDocumentId,
                                        reason:
                                          actionReason.trim() ||
                                          `Document "${String(doc.label)}" requires replacement.`,
                                      }),
                                  },
                                ],
                              )
                            }}
                            style={[styles.smallBtn, { borderColor: palette.danger }]}
                          >
                            <Text style={[styles.smallBtnText, { color: palette.danger }]}>Revoke</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  </GlassCard>
                ))
              )}

              <SectionHeader title={`Submission History (${detailSubs.length})`} />
              {detailSubs.map((sub) => (
                <GlassCard key={String(sub._id ?? sub.submissionId)}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: palette.text }]}>
                      {String(sub.submissionId ?? '')} · v{String(sub.submissionVersion ?? 1)}
                    </Text>
                    <Badge
                      label={String(sub.currentStatus ?? '').replace(/_/g, ' ')}
                      tone={statusTone(String(sub.currentStatus ?? ''))}
                    />
                  </View>
                  <Text style={[styles.meta, { color: palette.textMuted }]}>
                    {sub.submittedAt ? new Date(String(sub.submittedAt)).toLocaleString() : '—'}
                  </Text>
                </GlassCard>
              ))}

              <GlassCard>
                <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 6 }]}>Admin Decision</Text>
                <TextInput
                  placeholder="Remarks or mandatory reason for rejection/revocation..."
                  placeholderTextColor={palette.textMuted}
                  value={actionReason}
                  onChangeText={setActionReason}
                  style={[styles.searchInput, { color: palette.text, borderColor: palette.border, marginBottom: 10 }]}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Button
                    title="Under Review"
                    variant="secondary"
                    loading={acting}
                    onPress={() => void runAdminAction('mark_under_review')}
                  />
                  <Button
                    title="Verify Student"
                    loading={acting}
                    onPress={() => void runAdminAction('approve')}
                  />
                  <Button
                    title="Reject"
                    variant="danger"
                    loading={acting}
                    onPress={() => void runAdminAction('reject')}
                  />
                </View>
              </GlassCard>
            </ScrollView>
          ) : null}
        </View>
      </Modal>

      <Modal visible={Boolean(previewModal)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: '#FFFFFF', borderColor: '#E5E7EB' }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.cardTitle, { color: '#111827', flex: 1 }]} numberOfLines={1}>
                {previewModal?.title}
              </Text>
              <TouchableOpacity onPress={() => setPreviewModal(null)}>
                <Ionicons name="close" size={22} color="#2563EB" />
              </TouchableOpacity>
            </View>
            {previewModal?.dataUri ? (
              <View style={{ backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10, padding: 6 }}>
                <Image source={{ uri: previewModal.dataUri }} style={styles.fullPreviewImage} resizeMode="contain" />
              </View>
            ) : null}
            <Text style={[styles.meta, { color: '#6B7280' }]}>{previewModal?.filename}</Text>
          </View>
        </View>
      </Modal>
    </View>
  )
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12 },
  noticeBox: { marginTop: 10, padding: 10, borderRadius: 10, borderWidth: 1 },
  noticeTitle: { fontSize: 12, fontWeight: '700', marginBottom: 2 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  thumbPlaceholder: {
    width: 64,
    height: 64,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: 64, height: 64, borderRadius: 10 },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1 },
  smallBtnText: { fontSize: 11, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: { width: '100%', borderRadius: 16, borderWidth: 1, padding: 14, gap: 10 },
  fullPreviewImage: { width: '100%', height: 340, borderRadius: 10 },
  searchInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, fontSize: 13 },
  reviewModalRoot: { flex: 1, paddingTop: 16 },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
})
