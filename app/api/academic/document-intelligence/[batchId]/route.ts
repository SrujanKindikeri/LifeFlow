import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import { decryptVaultBuffer, unwrapDocumentDek } from '@/lib/vault/crypto'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'
import { extractAcademicDocument, extractAcademicTextOnly } from '@/lib/academic/document-intelligence/extractor'
import { validateExtractedBatchFields } from '@/lib/academic/document-intelligence/validator'
import AcademicImportBatch, { type AcademicDocumentCategory } from '@/models/AcademicImportBatch'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubject from '@/models/AcademicSubject'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ batchId: string }> },
) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { batchId } = await params
    if (!isValidObjectId(batchId)) return NextResponse.json({ error: 'Invalid batch ID' }, { status: 400 })
    await connectDB()
    const batch = await AcademicImportBatch.findOne({ _id: batchId, userId: auth.userId }).lean()
    if (!batch) return NextResponse.json({ error: 'Batch not found' }, { status: 404 })
    return NextResponse.json({ batch: serializeDoc(batch) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ batchId: string }> },
) {
  try {
    const auth = await requireAuth()
    const { batchId } = await params
    if (!isValidObjectId(batchId)) return NextResponse.json({ error: 'Invalid batch ID' }, { status: 400 })
    const body = await req.json()
    const action = String(body?.action ?? '')

    await connectDB()
    const batch = await AcademicImportBatch.findOne({ _id: batchId, userId: auth.userId })
    if (!batch) return NextResponse.json({ error: 'Batch not found' }, { status: 404 })

    const [profile, institution, existingSubjects] = await Promise.all([
      AcademicProfile.findOne({ userId: auth.userId }).lean(),
      AcademicInstitution.findOne({ userId: auth.userId, isCurrent: true }).lean(),
      batch.semesterId
        ? AcademicSubject.find({ userId: auth.userId, semesterId: batch.semesterId }).select('code').lean()
        : Promise.resolve([]),
    ])
    const validationCtx = {
      existingSubjectCodes: new Set(existingSubjects.map((s) => s.code.toUpperCase())),
      maxGpaScale: profile?.maxGpaScale ?? institution?.maxGpaScale ?? 10,
      minAttendanceTarget: profile?.attendanceTargetPercent ?? institution?.attendanceTargetPercent ?? 75,
    }

    if (action === 'edit_field') {
      const fieldId = String(body.fieldId ?? '')
      const field = batch.fields.find((f) => f.fieldId === fieldId)
      if (!field) return NextResponse.json({ error: 'Field not found' }, { status: 404 })
      field.editedValue = body.editedValue
      field.approvalStatus = 'edited'
      batch.auditTrail.push({
        at: new Date(),
        action: 'field_edited',
        actorUserId: auth.userId,
        summary: `Edited ${field.fieldName} in ${field.sourceFilename}`,
      })
    } else if (action === 'set_field_status') {
      const fieldId = String(body.fieldId ?? '')
      const status = body.approvalStatus as 'approved' | 'rejected' | 'pending'
      const field = batch.fields.find((f) => f.fieldId === fieldId)
      if (!field) return NextResponse.json({ error: 'Field not found' }, { status: 404 })
      field.approvalStatus = status
      batch.auditTrail.push({
        at: new Date(),
        action: status === 'rejected' ? 'field_rejected' : 'field_approved',
        actorUserId: auth.userId,
        summary: `Marked ${field.fieldName} as ${status}`,
      })
    } else if (action === 'reclassify_document') {
      const docId = String(body.documentId ?? '')
      const doc = batch.documents.find((d) => d.documentId === docId)
      if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      const classifications = Array.isArray(body.classifications)
        ? (body.classifications as AcademicDocumentCategory[])
        : ['unknown' as AcademicDocumentCategory]
      doc.classifications = classifications
      batch.auditTrail.push({
        at: new Date(),
        action: 'reclassified',
        actorUserId: auth.userId,
        summary: `Reclassified ${doc.filename} to ${classifications.join(', ')}`,
      })
    } else if (action === 'remove_document') {
      const docId = String(body.documentId ?? '')
      const doc = batch.documents.find((d) => d.documentId === docId)
      if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      doc.status = 'removed'
      for (const f of batch.fields) {
        if (f.documentId === docId) f.approvalStatus = 'rejected'
      }
    } else if (action === 'retry_document') {
      const docId = String(body.documentId ?? '')
      const doc = batch.documents.find((d) => d.documentId === docId)
      if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })

      const vaultDoc = await VaultDocument.findOne({
        _id: docId,
        userId: auth.userId,
        deleted: false,
      }).select('+wrappedDek')
      if (!vaultDoc || !vaultDoc.wrappedDek) {
        return NextResponse.json({ error: 'Original Vault document unavailable' }, { status: 404 })
      }

      const dek = unwrapDocumentDek(vaultDoc.wrappedDek)
      const enc = await readEncryptedVaultBlob({
        userId: auth.userId,
        storageKey: vaultDoc.storageKey,
        provider: vaultDoc.storageProvider,
      })
      const plain = decryptVaultBuffer(enc, dek)

      try {
        const extracted = await extractAcademicDocument({
          documentId: docId,
          userId: auth.userId,
          filename: doc.filename,
          mimeType: doc.mimeType,
          buffer: plain,
          institutionHint: profile?.universityName || institution?.name || 'University',
        })
        doc.status = 'classified'
        doc.errorMessage = undefined
        doc.classifications = extracted.classifications
        doc.classificationConfidence = extracted.classificationConfidence
        doc.pageCount = extracted.pageCount
        doc.ocrEngine = extracted.ocrEngine
        doc.ocrConfidenceAvg = extracted.ocrConfidenceAvg
        doc.ocrRegionsCount = extracted.ocrRegionsCount
        doc.warnings = extracted.warnings
        doc.providerUsed = extracted.providerUsed
        doc.modelUsed = extracted.modelUsed
        doc.extractedText = extracted.extractedText
        doc.usedVisionFallback = extracted.usedVisionFallback

        batch.fields = batch.fields.filter((f) => f.documentId !== docId)
        for (let i = 0; i < extracted.fields.length; i++) {
          const rf = extracted.fields[i]
          batch.fields.push({
            fieldId: `fld_${docId.slice(-6)}_${i}_${Date.now()}`,
            documentId: docId,
            sourceFilename: doc.filename,
            pageNumber: rf.pageNumber ?? 1,
            sourceText: rf.sourceText,
            targetModule: rf.targetModule,
            recordGroupKey: rf.recordGroupKey,
            fieldName: rf.fieldName,
            originalValue: rf.originalValue,
            confidence: rf.confidence,
            validationStatus: 'requires_review',
            approvalStatus: 'pending',
          })
        }
        batch.auditTrail.push({
          at: new Date(),
          action: 'retry_requested',
          actorUserId: auth.userId,
          summary: `Retried extraction for ${doc.filename}: ${extracted.fields.length} field(s) extracted.`,
        })
      } catch (retryErr) {
        doc.status = 'failed'
        doc.errorMessage = retryErr instanceof Error ? retryErr.message : 'Retry failed'
      }
    } else if (action === 'reanalyze_text') {
      const docId = String(body.documentId ?? '')
      const editedText = typeof body.editedText === 'string' ? body.editedText.trim() : ''
      const doc = batch.documents.find((d) => d.documentId === docId)
      if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 })
      if (editedText.length < 10 || editedText.length > 24000) {
        return NextResponse.json({ error: 'Edited text must be between 10 and 24,000 characters.' }, { status: 400 })
      }

      const extracted = await extractAcademicTextOnly({
        userId: auth.userId,
        filename: doc.filename,
        text: editedText,
        institutionHint: profile?.universityName || institution?.name || 'University',
        pageCount: doc.pageCount || 1,
        ocrEngine: 'manual-text',
      })

      doc.status = 'classified'
      doc.errorMessage = undefined
      doc.classifications = extracted.classifications
      doc.classificationConfidence = extracted.classificationConfidence
      doc.warnings = extracted.warnings
      doc.providerUsed = extracted.providerUsed
      doc.modelUsed = extracted.modelUsed
      doc.extractedText = extracted.extractedText
      doc.usedVisionFallback = false

      batch.fields = batch.fields.filter((f) => f.documentId !== docId)
      for (let i = 0; i < extracted.fields.length; i++) {
        const rf = extracted.fields[i]
        batch.fields.push({
          fieldId: `fld_${docId.slice(-6)}_${i}_${Date.now()}`,
          documentId: docId,
          sourceFilename: doc.filename,
          pageNumber: rf.pageNumber ?? 1,
          sourceText: rf.sourceText,
          targetModule: rf.targetModule,
          recordGroupKey: rf.recordGroupKey,
          fieldName: rf.fieldName,
          originalValue: rf.originalValue,
          confidence: rf.confidence,
          validationStatus: 'requires_review',
          approvalStatus: 'pending',
        })
      }
      batch.auditTrail.push({
        at: new Date(),
        action: 'text_reanalyzed',
        actorUserId: auth.userId,
        summary: `Re-analyzed edited text for ${doc.filename}: ${extracted.fields.length} field(s) extracted.`,
      })
    } else if (action === 'cancel_batch') {
      batch.cancelled = true
      batch.status = 'cancelled'
      batch.auditTrail.push({
        at: new Date(),
        action: 'batch_cancelled',
        actorUserId: auth.userId,
        summary: 'Batch processing cancelled by student; Vault files preserved.',
      })
    } else {
      return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
    }

    const revalidated = validateExtractedBatchFields(batch.fields, validationCtx)
    batch.fields = revalidated.fields
    batch.conflicts = revalidated.conflicts
    await batch.save()

    return NextResponse.json({ batch: serializeDoc(batch) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
